import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { rpc } from "@stellar/stellar-sdk";

/**
 * Guards against credential leaks through redirects in the HTTP stack the SDK
 * relies on (`@stellar/stellar-sdk` → axios → follow-redirects). A redirect to
 * another origin must not carry the caller's `Authorization` header with it.
 */

interface TestServer {
  url: string;
  requests: IncomingHttpHeaders[];
}

const servers: Server[] = [];

async function startServer(
  handler: (path: string, res: ServerResponse) => void,
): Promise<TestServer> {
  const requests: IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => {
    requests.push(req.headers);
    handler(req.url ?? "/", res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests };
}

function okJson(res: ServerResponse): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true }));
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

describe("HTTP client redirect handling", () => {
  it("does not forward Authorization on a cross-origin redirect", async () => {
    const target = await startServer((_path, res) => okJson(res));
    const origin = await startServer((_path, res) => {
      res.writeHead(302, { Location: `${target.url}/landing` });
      res.end();
    });

    const response = await rpc.AxiosClient.get(`${origin.url}/start`, {
      headers: { Authorization: "Bearer secret-token" },
    });

    expect(response.status).toBe(200);
    expect(origin.requests).toHaveLength(1);
    expect(origin.requests[0]?.authorization).toBe("Bearer secret-token");
    expect(target.requests).toHaveLength(1);
    expect(target.requests[0]?.authorization).toBeUndefined();
  });

  it("keeps Authorization on a same-origin redirect", async () => {
    const server = await startServer((path, res) => {
      if (path === "/start") {
        res.writeHead(302, { Location: "/landing" });
        res.end();
        return;
      }
      okJson(res);
    });

    const response = await rpc.AxiosClient.get(`${server.url}/start`, {
      headers: { Authorization: "Bearer secret-token" },
    });

    expect(response.status).toBe(200);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]?.authorization).toBe("Bearer secret-token");
  });
});
