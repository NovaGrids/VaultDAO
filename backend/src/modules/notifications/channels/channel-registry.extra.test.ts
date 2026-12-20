import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import {
  EncryptedChannelRegistry,
  LocalKmsKeyProvider,
  createChannelRegistryRouter,
} from "./index.js";

const VAULT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const TG_TOKEN = "123456789:test-only-telegram-token";
const DISCORD_URL = "https://discord.com/api/webhooks/111/test-only-discord-token";
const API_KEY = "test-only-email-api-key";

function makeRegistry(maxConsecutiveFailures?: number) {
  const kms = new LocalKmsKeyProvider({ "kms-v1": "bb".repeat(32) }, "kms-v1");
  return new EncryptedChannelRegistry({ kms, maxConsecutiveFailures });
}

function makeApp(registry = makeRegistry()) {
  const app = express();
  app.use(express.json());
  app.use("/n", createChannelRegistryRouter(registry));
  return { app, registry };
}

const tgBody = (userId: string) => ({
  userId,
  vaultId: VAULT,
  type: "telegram",
  label: "tg",
  secrets: { type: "telegram", botToken: TG_TOKEN, chatId: "-1" },
});

describe("EncryptedChannelRegistry (extra)", () => {
  it("never stores plaintext secrets and never exposes them in public views", async () => {
    const registry = makeRegistry();
    const view = await registry.registerChannel({
      userId: "u1",
      vaultId: VAULT,
      type: "email",
      label: "mail",
      secrets: { type: "email", to: "a@example.com", apiKey: API_KEY },
    });
    const stored = JSON.stringify(registry.getStoredRecord(view.id));
    assert.equal(stored.includes(API_KEY), false);
    assert.equal(stored.includes("a@example.com"), false);
    const pub = JSON.stringify([view, ...registry.listChannels()]);
    assert.equal(pub.includes(API_KEY), false);
    assert.equal(pub.includes("sealedConfig"), false);
    assert.equal(pub.includes("ciphertext"), false);
    const secrets = await registry.unsealChannelSecrets(view.id);
    assert.deepEqual(secrets, { type: "email", to: "a@example.com", apiKey: API_KEY });
  });

  it("rejects a channel type that does not match its secrets", async () => {
    const registry = makeRegistry();
    await assert.rejects(
      registry.registerChannel({
        userId: "u1",
        vaultId: VAULT,
        type: "discord",
        label: "x",
        secrets: { type: "telegram", botToken: TG_TOKEN, chatId: "1" },
      }),
      /does not match/,
    );
  });

  it("scopes listings by user and vault", async () => {
    const registry = makeRegistry();
    for (const userId of ["u1", "u2"]) {
      await registry.registerChannel({
        userId,
        vaultId: VAULT,
        type: "discord",
        label: userId,
        secrets: { type: "discord", webhookUrl: DISCORD_URL },
      });
    }
    assert.deepEqual(registry.listChannels({ userId: "u1" }).map((c) => c.label), ["u1"]);
    assert.equal(registry.listChannels({ vaultId: "other" }).length, 0);
    assert.equal(registry.listChannels().length, 2);
  });

  it("rotate: rejects unknown channel and type change, and re-enables a bounced channel", async () => {
    const registry = makeRegistry();
    const v = await registry.registerChannel({
      userId: "u1",
      vaultId: VAULT,
      type: "telegram",
      label: "tg",
      secrets: { type: "telegram", botToken: TG_TOKEN, chatId: "1" },
    });
    await assert.rejects(
      registry.rotateChannelSecrets("missing", { type: "discord", webhookUrl: DISCORD_URL }),
      /Channel not found/,
    );
    await assert.rejects(
      registry.rotateChannelSecrets(v.id, { type: "discord", webhookUrl: DISCORD_URL }),
      /Cannot change channel type/,
    );
    registry.recordDeliveryFailure(v.id, { permanentBounce: true, errorCode: "X" });
    assert.equal(registry.getStoredRecord(v.id)?.bounced, true);
    const rotated = await registry.rotateChannelSecrets(v.id, {
      type: "telegram",
      botToken: "987654321:another-test-token",
      chatId: "2",
    });
    assert.equal(rotated.bounced, false);
    assert.equal(rotated.enabled, true);
    assert.equal(rotated.consecutiveFailures, 0);
  });

  it("disables a channel after maxConsecutiveFailures transient failures", async () => {
    const registry = makeRegistry(2);
    const v = await registry.registerChannel({
      userId: "u1",
      vaultId: VAULT,
      type: "discord",
      label: "d",
      secrets: { type: "discord", webhookUrl: DISCORD_URL },
    });
    assert.equal(registry.recordDeliveryFailure(v.id, { permanentBounce: false, errorCode: "E" }).bounced, false);
    assert.equal(registry.recordDeliveryFailure(v.id, { permanentBounce: false, errorCode: "E" }).bounced, true);
    assert.equal(registry.getStoredRecord(v.id)?.enabled, false);
  });

  it("deleteChannel returns false for unknown ids and unseal then throws", async () => {
    const registry = makeRegistry();
    assert.equal(registry.deleteChannel("missing"), false);
    await assert.rejects(registry.unsealChannelSecrets("missing"), /Channel not found/);
  });
});

describe("channel registry routes (extra)", () => {
  it("returns 400 for malformed channel configs", async () => {
    const { app, registry } = makeApp();
    const bad: unknown[] = [
      {},
      { ...tgBody("u1"), userId: "" },
      { ...tgBody("u1"), label: "" },
      { ...tgBody("u1"), type: "sms" },
      { ...tgBody("u1"), secrets: { type: "telegram", botToken: "short", chatId: "1" } },
      { ...tgBody("u1"), secrets: { type: "telegram", botToken: TG_TOKEN } },
      { ...tgBody("u1"), type: "discord", secrets: { type: "discord", webhookUrl: "not a url" } },
      { ...tgBody("u1"), type: "email", secrets: { type: "email", to: "not-an-email" } },
    ];
    for (const body of bad) {
      const res = await request(app).post("/n/channels").send(body as object);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(registry.listChannels().length, 0);
  });

  it("returns 400 when type and secrets.type disagree", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/n/channels")
      .send({ ...tgBody("u1"), type: "discord" });
    assert.equal(res.status, 400);
  });

  it("lists only the requesting owner's channels and never returns secrets", async () => {
    const { app } = makeApp();
    await request(app).post("/n/channels").send(tgBody("u1"));
    await request(app).post("/n/channels").send(tgBody("u2"));
    const res = await request(app).get("/n/channels").query({ userId: "u1", vaultId: VAULT });
    assert.equal(res.status, 200);
    assert.equal(res.body.channels.length, 1);
    assert.equal(res.body.channels[0].userId, "u1");
    assert.equal(JSON.stringify(res.body).includes(TG_TOKEN), false);
  });

  it("delete returns 404 for an unknown channel and removes a known one", async () => {
    const { app } = makeApp();
    assert.equal((await request(app).delete("/n/channels/missing")).status, 404);
    const created = await request(app).post("/n/channels").send(tgBody("u1"));
    const id = created.body.channel.id as string;
    assert.equal((await request(app).delete(`/n/channels/${id}`)).status, 200);
    assert.equal((await request(app).delete(`/n/channels/${id}`)).status, 404);
  });

  it("validates preferences: unknown event type, bad channel and missing query params", async () => {
    const { app } = makeApp();
    const badEvent = await request(app)
      .put("/n/preferences")
      .send({ userId: "u1", vaultId: VAULT, preferences: { not_an_event: { enabled: true, channels: ["email"] } } });
    assert.equal(badEvent.status, 400);
    const badChannel = await request(app)
      .put("/n/preferences")
      .send({ userId: "u1", vaultId: VAULT, preferences: { proposal_created: { enabled: true, channels: ["sms"] } } });
    assert.equal(badChannel.status, 400);
    assert.equal((await request(app).get("/n/preferences")).status, 400);
    assert.equal((await request(app).get("/n/preferences").query({ userId: "u1" })).status, 400);
  });

  it("returns empty preferences for a user with none saved", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/n/preferences").query({ userId: "u1", vaultId: VAULT });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.preferences, {});
  });
});
