import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { validate } from "../../shared/validate.middleware.js";
import {
  AuditService,
  AuditTrailTooLargeError,
  generateMerkleProof,
  generateMerkleRoot,
  archiveEntries,
} from "./audit.service.js";
import {
  getAuditController,
  exportAuditCsvController,
  verifyAuditController,
} from "./audit.controller.js";
import { success, error } from "../../shared/http/response.js";
import { ErrorCode } from "../../shared/http/errorCodes.js";
import { createLogger } from "../../shared/logging/logger.js";
import { requestIdStorage } from "../../shared/http/requestId.js";

const logger = createLogger("audit-routes");

// Issue #1165: Zod query schemas, co-located with the routes that use them.

const contractIdQuerySchema = z.object({
  contractId: z.string().min(1, "contractId query parameter is required"),
});

const merkleProofParamsSchema = z.object({
  index: z.coerce.number().int().min(0, "index must be a non-negative integer"),
});

const archiveQuerySchema = z.object({
  contractId: z.string().min(1, "contractId query parameter is required"),
  beforeEntry: z.coerce.number().int().min(0).optional(),
});

/**
 * Logs the full failure server-side and sends a response that carries no
 * upstream detail (RPC URLs, stack fragments, RPC error text).
 */
function handleRouteError(req: Request, res: Response, err: unknown): void {
  if (err instanceof AuditTrailTooLargeError) {
    error(res, { message: err.message, status: 409, code: ErrorCode.CONFLICT });
    return;
  }
  logger.error("Audit request failed", {
    requestId: (req as Request & { requestId?: string }).requestId ?? requestIdStorage.getStore(),
    route: req.path,
    error: err instanceof Error ? (err.stack ?? err.message) : String(err),
  });
  error(res, { message: "Internal server error", status: 500, code: ErrorCode.INTERNAL_ERROR });
}

export function createAuditRouter(
  rpcUrl: string,
  adminAuthMiddleware?: (req: any, res: any, next: any) => void,
  service: AuditService = new AuditService(rpcUrl),
): Router {
  const router = Router();

  router.get("/", getAuditController(service));
  router.get("/export", exportAuditCsvController(service));

  if (adminAuthMiddleware) {
    router.get("/verify", adminAuthMiddleware, verifyAuditController(service));
  } else {
    router.get("/verify", verifyAuditController(service));
  }

  router.get("/merkle-root", validate(contractIdQuerySchema, "query"), async (req: Request, res: Response) => {
    const contractId = req.query["contractId"] as string;
    try {
      const entries = await service.getFullAuditTrail(contractId);
      const root = generateMerkleRoot(entries);
      success(res, { merkleRoot: root, entryCount: entries.length });
    } catch (err) {
      handleRouteError(req, res, err);
    }
  });

  router.get(
    "/merkle-proof/:index",
    validate(contractIdQuerySchema, "query"),
    validate(merkleProofParamsSchema, "params"),
    async (req: Request, res: Response) => {
      const contractId = req.query["contractId"] as string;
      const index = Number(req.params["index"]);
      try {
        const entries = await service.getFullAuditTrail(contractId);
        if (index >= entries.length) {
          error(res, {
            message: `index ${index} is out of range: the audit trail has ${entries.length} entries`,
            status: 404,
            code: ErrorCode.NOT_FOUND,
          });
          return;
        }
        const proof = generateMerkleProof(entries, index);
        success(res, proof);
      } catch (err) {
        handleRouteError(req, res, err);
      }
    },
  );

  const archiveHandler = async (req: Request, res: Response) => {
    const contractId = req.query["contractId"] as string;
    const beforeEntryRaw = req.query["beforeEntry"];
    const beforeEntry = beforeEntryRaw !== undefined ? Number(beforeEntryRaw) : 0;
    try {
      const entries = await service.getFullAuditTrail(contractId);
      const toArchive = beforeEntry > 0 ? entries.slice(0, beforeEntry) : entries;
      if (toArchive.length === 0) {
        error(res, { message: "No entries to archive", status: 400, code: ErrorCode.BAD_REQUEST });
        return;
      }
      const result = archiveEntries(toArchive);
      success(res, result);
    } catch (err) {
      handleRouteError(req, res, err);
    }
  };

  if (adminAuthMiddleware) {
    router.post("/archive", adminAuthMiddleware, validate(archiveQuerySchema, "query"), archiveHandler);
  } else {
    router.post("/archive", validate(archiveQuerySchema, "query"), archiveHandler);
  }

  return router;
}
