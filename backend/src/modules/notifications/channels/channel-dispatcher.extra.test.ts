import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EncryptedChannelRegistry,
  LocalKmsKeyProvider,
  NotificationChannelDispatcher,
  createDefaultTransports,
  type ChannelSecrets,
  type ChannelTransport,
  type ChannelTransportResult,
  type NotificationEventPayload,
  type NotificationLogger,
  type RenderedChannelMessage,
} from "./index.js";

const VAULT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const USER = "user-1";
const TG_TOKEN = "123456789:test-only-telegram-token";
const DISCORD_URL = "https://discord.com/api/webhooks/111/test-only-discord-token";

const silentLogger: NotificationLogger = {
  log() {},
};

function makeEvent(eventType: NotificationEventPayload["eventType"] = "proposal_created"): NotificationEventPayload {
  return {
    eventId: `evt-${eventType}`,
    eventType,
    vaultId: VAULT,
    timestamp: "2026-11-23T18:00:00.000Z",
    proposalId: "1",
  };
}

function makeRegistry(maxConsecutiveFailures?: number) {
  const kms = new LocalKmsKeyProvider({ "kms-v1": "aa".repeat(32) }, "kms-v1");
  return new EncryptedChannelRegistry({ kms, maxConsecutiveFailures });
}

async function addChannels(registry: EncryptedChannelRegistry) {
  const telegram = await registry.registerChannel({
    userId: USER,
    vaultId: VAULT,
    type: "telegram",
    label: "tg",
    secrets: { type: "telegram", botToken: TG_TOKEN, chatId: "-1" },
  });
  const discord = await registry.registerChannel({
    userId: USER,
    vaultId: VAULT,
    type: "discord",
    label: "dc",
    secrets: { type: "discord", webhookUrl: DISCORD_URL },
  });
  return { telegram, discord };
}

type Script = Array<ChannelTransportResult | Error>;

function scriptedTransport(script: Script) {
  const calls: RenderedChannelMessage[] = [];
  const transport: ChannelTransport<any> = {
    async send(_secrets: ChannelSecrets, message: RenderedChannelMessage) {
      calls.push(message);
      const next = script[Math.min(calls.length - 1, script.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { transport, calls };
}

const OK: ChannelTransportResult = { ok: true, statusCode: 200 };
const TRANSIENT: ChannelTransportResult = { ok: false, statusCode: 500, errorCode: "HTTP_500" };
const PERMANENT: ChannelTransportResult = { ok: false, statusCode: 404, permanent: true, errorCode: "HTTP_404" };

function makeDispatcher(
  registry: EncryptedChannelRegistry,
  transports: ConstructorParameters<typeof NotificationChannelDispatcher>[0]["transports"],
  sleeps: number[],
  maxAttempts = 3,
) {
  return new NotificationChannelDispatcher({
    registry,
    transports,
    logger: silentLogger,
    maxAttempts,
    baseBackoffMs: 10,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
}

describe("NotificationChannelDispatcher per-event preferences", () => {
  it("only dispatches to channel types opted in for that event type", async () => {
    const registry = makeRegistry();
    await addChannels(registry);
    registry.setPreferences(USER, VAULT, {
      proposal_created: { enabled: true, channels: ["telegram"] },
    });
    const tg = scriptedTransport([OK]);
    const dc = scriptedTransport([OK]);
    const d = makeDispatcher(registry, { telegram: tg.transport, discord: dc.transport }, []);

    const summary = await d.dispatch(USER, makeEvent("proposal_created"));
    assert.equal(summary.outcomes.length, 1);
    assert.equal(summary.outcomes[0].channelType, "telegram");
    assert.equal(tg.calls.length, 1);
    assert.equal(dc.calls.length, 0);
  });

  it("sends nothing for event types without a rule or with a disabled rule", async () => {
    const registry = makeRegistry();
    await addChannels(registry);
    registry.setPreferences(USER, VAULT, {
      proposal_created: { enabled: false, channels: ["telegram", "discord"] },
    });
    const tg = scriptedTransport([OK]);
    const dc = scriptedTransport([OK]);
    const d = makeDispatcher(registry, { telegram: tg.transport, discord: dc.transport }, []);

    assert.deepEqual((await d.dispatch(USER, makeEvent("proposal_created"))).outcomes, []);
    assert.deepEqual((await d.dispatch(USER, makeEvent("execution_failed"))).outcomes, []);
    assert.equal(tg.calls.length + dc.calls.length, 0);
  });

  it("does not dispatch for another user or a disabled channel", async () => {
    const registry = makeRegistry();
    const { telegram } = await addChannels(registry);
    registry.setPreferences(USER, VAULT, {
      proposal_created: { enabled: true, channels: ["telegram", "discord"] },
    });
    registry.setChannelEnabled(telegram.id, false);
    const tg = scriptedTransport([OK]);
    const dc = scriptedTransport([OK]);
    const d = makeDispatcher(registry, { telegram: tg.transport, discord: dc.transport }, []);

    assert.deepEqual((await d.dispatch("someone-else", makeEvent())).outcomes, []);
    const summary = await d.dispatch(USER, makeEvent());
    assert.deepEqual(summary.outcomes.map((o) => o.channelType), ["discord"]);
    assert.equal(tg.calls.length, 0);
  });
});

describe("NotificationChannelDispatcher retries and isolation", () => {
  async function setup(tgScript: Script, dcScript: Script, maxAttempts = 3, maxFailures?: number) {
    const registry = makeRegistry(maxFailures);
    const channels = await addChannels(registry);
    registry.setPreferences(USER, VAULT, {
      proposal_created: { enabled: true, channels: ["telegram", "discord"] },
    });
    const tg = scriptedTransport(tgScript);
    const dc = scriptedTransport(dcScript);
    const sleeps: number[] = [];
    const d = makeDispatcher(registry, { telegram: tg.transport, discord: dc.transport }, sleeps, maxAttempts);
    return { registry, channels, tg, dc, sleeps, d };
  }

  it("retries transient failures with exponential backoff until success", async () => {
    const { d, tg, sleeps } = await setup([TRANSIENT, TRANSIENT, OK], [OK]);
    const summary = await d.dispatch(USER, makeEvent());
    const out = summary.outcomes.find((o) => o.channelType === "telegram");
    assert.equal(out?.delivered, true);
    assert.equal(out?.attempts, 3);
    assert.equal(tg.calls.length, 3);
    assert.deepEqual(sleeps, [10, 20]);
  });

  it("gives up after maxAttempts without bouncing on transient errors", async () => {
    const { d, tg, sleeps, registry, channels } = await setup([TRANSIENT], [OK]);
    const out = (await d.dispatch(USER, makeEvent())).outcomes.find((o) => o.channelType === "telegram");
    assert.equal(out?.delivered, false);
    assert.equal(out?.attempts, 3);
    assert.equal(out?.bounced, false);
    assert.equal(out?.errorCode, "HTTP_500");
    assert.equal(tg.calls.length, 3);
    assert.deepEqual(sleeps, [10, 20]);
    assert.equal(registry.getStoredRecord(channels.telegram.id)?.consecutiveFailures, 1);
  });

  it("treats thrown transport errors as transient and retries", async () => {
    const { d, tg } = await setup([new Error("socket hang up"), OK], [OK]);
    const out = (await d.dispatch(USER, makeEvent())).outcomes.find((o) => o.channelType === "telegram");
    assert.equal(out?.delivered, true);
    assert.equal(out?.attempts, 2);
    assert.equal(tg.calls.length, 2);
  });

  it("does not retry permanent failures and bounces the channel", async () => {
    const { d, tg, sleeps, registry, channels } = await setup([PERMANENT], [OK]);
    const out = (await d.dispatch(USER, makeEvent())).outcomes.find((o) => o.channelType === "telegram");
    assert.equal(out?.delivered, false);
    assert.equal(out?.attempts, 1);
    assert.equal(out?.bounced, true);
    assert.equal(tg.calls.length, 1);
    assert.deepEqual(sleeps, []);
    const rec = registry.getStoredRecord(channels.telegram.id);
    assert.equal(rec?.enabled, false);
    assert.equal(rec?.bounced, true);
    // a bounced channel is skipped on the next event
    const again = await d.dispatch(USER, makeEvent());
    assert.deepEqual(again.outcomes.map((o) => o.channelType), ["discord"]);
  });

  it("one failing channel does not block the others", async () => {
    const { d, dc } = await setup([PERMANENT], [OK]);
    const summary = await d.dispatch(USER, makeEvent());
    assert.equal(summary.outcomes.length, 2);
    assert.equal(summary.outcomes.find((o) => o.channelType === "discord")?.delivered, true);
    assert.equal(summary.outcomes.find((o) => o.channelType === "telegram")?.delivered, false);
    assert.equal(dc.calls.length, 1);
  });

  it("isolates an unexpected error (e.g. unseal failure) as UNEXPECTED_DISPATCH_ERROR", async () => {
    class BrokenRegistry extends EncryptedChannelRegistry {
      brokenId = "";
      override async unsealChannelSecrets(id: string) {
        if (id === this.brokenId) throw new Error("kms unavailable");
        return super.unsealChannelSecrets(id);
      }
    }
    const kms = new LocalKmsKeyProvider({ "kms-v1": "aa".repeat(32) }, "kms-v1");
    const registry = new BrokenRegistry({ kms });
    const { telegram } = await addChannels(registry);
    registry.brokenId = telegram.id;
    registry.setPreferences(USER, VAULT, {
      proposal_created: { enabled: true, channels: ["telegram", "discord"] },
    });
    const dc = scriptedTransport([OK]);
    const tg = scriptedTransport([OK]);
    const d = makeDispatcher(registry, { telegram: tg.transport, discord: dc.transport }, []);
    const summary = await d.dispatch(USER, makeEvent());
    const broken = summary.outcomes.find((o) => o.channelType === "telegram");
    assert.equal(broken?.delivered, false);
    assert.equal(broken?.errorCode, "UNEXPECTED_DISPATCH_ERROR");
    assert.equal(tg.calls.length, 0);
    assert.equal(summary.outcomes.find((o) => o.channelType === "discord")?.delivered, true);
  });

  it("clamps maxAttempts to at least one attempt", async () => {
    const { d, tg } = await setup([TRANSIENT], [OK], 0);
    const out = (await d.dispatch(USER, makeEvent())).outcomes.find((o) => o.channelType === "telegram");
    assert.equal(out?.attempts, 1);
    assert.equal(tg.calls.length, 1);
  });
});

describe("createDefaultTransports (mocked fetch, no network)", () => {
  type Call = { url: string; init: any };
  function fakeFetch(status: number) {
    const calls: Call[] = [];
    const impl = (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return { ok: status >= 200 && status < 300, status } as Response;
    }) as unknown as typeof fetch;
    return { impl, calls };
  }
  const msg: RenderedChannelMessage = {
    channelType: "telegram",
    subject: "subj",
    text: "body text",
    discordEmbed: { title: "t", description: "d", color: 1, timestamp: "now", fields: [] },
  };

  it("telegram posts chat_id and text to the bot API; 404 is permanent, 500 is not", async () => {
    const ok = fakeFetch(200);
    const r = await createDefaultTransports(ok.impl).telegram.send(
      { type: "telegram", botToken: TG_TOKEN, chatId: "-42" },
      msg,
    );
    assert.equal(r.ok, true);
    assert.equal(ok.calls[0].url, `https://api.telegram.org/bot${TG_TOKEN}/sendMessage`);
    assert.deepEqual(JSON.parse(ok.calls[0].init.body), { chat_id: "-42", text: "body text" });

    const nf = await createDefaultTransports(fakeFetch(404).impl).telegram.send(
      { type: "telegram", botToken: TG_TOKEN, chatId: "-42" },
      msg,
    );
    assert.deepEqual([nf.ok, nf.permanent, nf.errorCode], [false, true, "TELEGRAM_HTTP_404"]);

    const err = await createDefaultTransports(fakeFetch(500).impl).telegram.send(
      { type: "telegram", botToken: TG_TOKEN, chatId: "-42" },
      msg,
    );
    assert.deepEqual([err.ok, err.permanent, err.errorCode], [false, false, "TELEGRAM_HTTP_500"]);
  });

  it("discord posts subject and embed to the webhook url", async () => {
    const f = fakeFetch(204);
    const r = await createDefaultTransports(f.impl).discord.send(
      { type: "discord", webhookUrl: DISCORD_URL },
      msg,
    );
    assert.equal(r.ok, true);
    assert.equal(f.calls[0].url, DISCORD_URL);
    const body = JSON.parse(f.calls[0].init.body);
    assert.equal(body.content, "subj");
    assert.equal(body.embeds.length, 1);

    const gone = await createDefaultTransports(fakeFetch(410).impl).discord.send(
      { type: "discord", webhookUrl: DISCORD_URL },
      msg,
    );
    assert.deepEqual([gone.permanent, gone.errorCode], [true, "DISCORD_HTTP_410"]);
  });

  it("email is a permanent unconfigured error without a relay URL, and sends a bearer key otherwise", async () => {
    const saved = process.env.NOTIFICATION_EMAIL_API_URL;
    delete process.env.NOTIFICATION_EMAIL_API_URL;
    try {
      const none = fakeFetch(200);
      const r = await createDefaultTransports(none.impl).email.send({ type: "email", to: "a@example.com" }, msg);
      assert.deepEqual([r.ok, r.permanent, r.errorCode], [false, true, "EMAIL_TRANSPORT_UNCONFIGURED"]);
      assert.equal(none.calls.length, 0);

      const f = fakeFetch(200);
      const ok = await createDefaultTransports(f.impl).email.send(
        {
          type: "email",
          to: "a@example.com",
          from: "b@example.com",
          smtpUrl: "https://relay.example.test/send",
          apiKey: "test-only-key",
        },
        msg,
      );
      assert.equal(ok.ok, true);
      assert.equal(f.calls[0].url, "https://relay.example.test/send");
      assert.equal(f.calls[0].init.headers.authorization, "Bearer test-only-key");
      const body = JSON.parse(f.calls[0].init.body);
      assert.equal(body.to, "a@example.com");
      assert.equal(body.from, "b@example.com");
    } finally {
      if (saved !== undefined) process.env.NOTIFICATION_EMAIL_API_URL = saved;
    }
  });
});
