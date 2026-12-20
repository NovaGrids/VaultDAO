import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { createWebhookRouter } from "./webhook.routes.js";
import { WebhookDeliveryService, verifyWebhookSignature } from "./webhook.service.js";

const SECRET = "test-only-webhook-secret-do-not-use";

function makeApp() {
  const service = new WebhookDeliveryService();
  const app = express();
  app.use(express.json());
  app.use("/api/v1/webhooks", createWebhookRouter(service));
  return { app, service };
}

function sign(secret: string, body: string, ts: number): string {
  return `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
}

describe("webhook routes: registration validation", () => {
  it("rejects missing url, non-HTTPS url and invalid url with 400", async () => {
    const { app } = makeApp();
    for (const url of [undefined, "http://example.com/hook", "not-a-url"]) {
      const res = await request(app).post("/api/v1/webhooks").send({ url, secret: SECRET });
      assert.equal(res.status, 400, `url=${String(url)}`);
      assert.equal(res.body.success, false);
    }
  });

  it("rejects loopback, private, link-local and .internal hosts", async () => {
    const { app, service } = makeApp();
    const urls = [
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://10.1.2.3/hook",
      "https://192.168.1.10/hook",
      "https://172.16.0.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/hook",
      "https://db.internal/hook",
    ];
    for (const url of urls) {
      const res = await request(app).post("/api/v1/webhooks").send({ url, secret: SECRET });
      assert.equal(res.status, 400, url);
    }
    assert.equal(service.list().length, 0);
  });

  it("rejects urls with embedded credentials and missing secret", async () => {
    const { app } = makeApp();
    const cred = await request(app)
      .post("/api/v1/webhooks")
      .send({ url: "https://user:pw@example.com/hook", secret: SECRET });
    assert.equal(cred.status, 400);
    const noSecret = await request(app)
      .post("/api/v1/webhooks")
      .send({ url: "https://example.com/hook" });
    assert.equal(noSecret.status, 400);
  });
});

describe("webhook routes: secrets are never echoed", () => {
  it("does not return the secret or its hash on create, delete or read endpoints", async () => {
    const { app, service } = makeApp();
    const created = await request(app)
      .post("/api/v1/webhooks")
      .send({ url: "https://example.com/hook", secret: SECRET, topics: ["proposal.created"] });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.url, "https://example.com/hook");
    assert.deepEqual(created.body.data.topics, ["proposal.created"]);
    const id = created.body.data.id as string;

    const bodies = [
      JSON.stringify(created.body),
      JSON.stringify((await request(app).get(`/api/v1/webhooks/${id}/deliveries`)).body),
      JSON.stringify((await request(app).get(`/api/v1/webhooks/${id}/dlq`)).body),
      JSON.stringify(service.list()),
    ];
    for (const b of bodies) {
      assert.equal(b.includes(SECRET), false);
      assert.equal(b.includes("secretHash"), false);
      assert.equal(b.includes("secretRaw"), false);
    }

    const del = await request(app).delete(`/api/v1/webhooks/${id}`);
    assert.equal(del.status, 200);
    assert.equal(JSON.stringify(del.body).includes(SECRET), false);
  });

  it("returns 404 for unknown webhook on delete, dlq and replay", async () => {
    const { app } = makeApp();
    assert.equal((await request(app).delete("/api/v1/webhooks/nope")).status, 404);
    assert.equal((await request(app).get("/api/v1/webhooks/nope/dlq")).status, 404);
    assert.equal((await request(app).post("/api/v1/webhooks/nope/replay")).status, 404);
  });
});

describe("webhook HMAC signature verification (X-VaultDAO-Signature format)", () => {
  const body = JSON.stringify({ id: "evt-1", topic: "proposal.created" });

  it("accepts a sha256=<hex> signature over `${timestamp}.${body}`", () => {
    const ts = Date.now();
    assert.equal(verifyWebhookSignature(SECRET, body, sign(SECRET, body, ts), ts), true);
  });

  it("rejects a wrong secret, tampered body and malformed signature", () => {
    const ts = Date.now();
    const sig = sign(SECRET, body, ts);
    assert.equal(verifyWebhookSignature("other-secret", body, sig, ts), false);
    assert.equal(verifyWebhookSignature(SECRET, body + " ", sig, ts), false);
    assert.equal(verifyWebhookSignature(SECRET, body, "sha256=abc", ts), false);
    assert.equal(verifyWebhookSignature(SECRET, body, "", ts), false);
  });

  it("rejects a stale (or far-future) timestamp even when the signature is correct", () => {
    const stale = Date.now() - 10 * 60_000;
    assert.equal(verifyWebhookSignature(SECRET, body, sign(SECRET, body, stale), stale), false);
    const future = Date.now() + 10 * 60_000;
    assert.equal(verifyWebhookSignature(SECRET, body, sign(SECRET, body, future), future), false);
  });

  it("honours a custom maxAgeMs window", () => {
    const ts = Date.now() - 60_000;
    const sig = sign(SECRET, body, ts);
    assert.equal(verifyWebhookSignature(SECRET, body, sig, ts, 120_000), true);
    assert.equal(verifyWebhookSignature(SECRET, body, sig, ts, 30_000), false);
  });

  it("rejects a signature bound to a different timestamp", () => {
    const ts = Date.now();
    assert.equal(verifyWebhookSignature(SECRET, body, sign(SECRET, body, ts - 1), ts), false);
  });
});
