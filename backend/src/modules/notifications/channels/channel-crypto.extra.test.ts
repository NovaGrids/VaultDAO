import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  LocalKmsKeyProvider,
  SafeNotificationLogger,
  redactSecrets,
  sealSecret,
  unsealSecret,
  type SafeLogEntry,
  type SealedSecretEnvelope,
} from "./channel-crypto";

const newKms = (id = "k1") =>
  new LocalKmsKeyProvider({ [id]: randomBytes(32) }, id);

function flip(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  buf[0] ^= 0xff;
  return buf.toString("base64");
}

describe("channel-crypto seal/unseal", () => {
  it("round-trips a secret and does not expose plaintext in the envelope", async () => {
    const kms = newKms();
    const secret = { botToken: "synthetic-token-value", chatId: "-100123" };
    const env = await sealSecret(secret, kms);
    assert.equal(env.version, 1);
    assert.equal(env.algorithm, "aes-256-gcm");
    assert.equal(env.keyId, "k1");
    assert.ok(!JSON.stringify(env).includes("synthetic-token-value"));
    assert.deepEqual(await unsealSecret(env, kms), secret);
  });

  it("produces different ciphertext for the same input", async () => {
    const kms = newKms();
    const a = await sealSecret({ a: 1 }, kms);
    const b = await sealSecret({ a: 1 }, kms);
    assert.notEqual(a.ciphertext, b.ciphertext);
    assert.notEqual(a.iv, b.iv);
  });

  it("fails closed on tampered ciphertext, auth tag and wrapped DEK", async () => {
    const kms = newKms();
    const env = await sealSecret({ x: "y" }, kms);
    for (const field of ["ciphertext", "authTag", "encryptedDek"] as const) {
      const bad: SealedSecretEnvelope = { ...env, [field]: flip(env[field]) };
      await assert.rejects(() => unsealSecret(bad, kms));
    }
  });

  it("fails closed with the wrong key", async () => {
    const env = await sealSecret({ x: "y" }, newKms());
    await assert.rejects(() => unsealSecret(env, newKms()));
  });

  it("rejects unknown keyId and unsupported envelope versions", async () => {
    const kms = newKms();
    const env = await sealSecret({ x: 1 }, kms);
    await assert.rejects(
      () => unsealSecret({ ...env, keyId: "missing" }, kms),
      /Unknown KMS keyId/
    );
    await assert.rejects(
      () => unsealSecret({ ...env, version: 2 } as unknown as SealedSecretEnvelope, kms),
      /Unsupported sealed secret envelope/
    );
  });

  it("unseals old envelopes after rotating the active key", async () => {
    const k1 = randomBytes(32);
    const k2 = randomBytes(32);
    const old = await sealSecret({ v: 1 }, new LocalKmsKeyProvider({ a: k1 }, "a"));
    const rotated = new LocalKmsKeyProvider({ a: k1, b: k2 }, "b");
    assert.equal(rotated.activeKeyId(), "b");
    assert.deepEqual(await unsealSecret(old, rotated), { v: 1 });
  });

  it("rejects an empty key set and an unknown active key", () => {
    assert.throws(() => new LocalKmsKeyProvider({}));
    assert.throws(() => new LocalKmsKeyProvider({ a: randomBytes(32) }, "zzz"));
  });
});

describe("channel-crypto redaction", () => {
  it("redacts Telegram tokens, Discord webhooks, URL credentials and bearer tokens", () => {
    const tg = "bot123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
    const hook = "https://discord.com/api/webhooks/123456/abcDEF-ghi_JKL";
    const smtp = "smtps://user:hunter2pw@mail.example.com";
    const out = redactSecrets(`${tg} ${hook} ${smtp} Bearer abcdefghijkl`);
    assert.ok(!out.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"));
    assert.ok(!out.includes("abcDEF-ghi_JKL"));
    assert.ok(!out.includes("hunter2pw"));
    assert.ok(!out.includes("abcdefghijkl"));
    assert.ok(out.includes("[REDACTED_SECRET]"));
  });

  it("redacts explicit literal secrets (e.g. a chat id) when supplied", () => {
    const out = redactSecrets("sending to chat -1009988776655", ["-1009988776655"]);
    assert.ok(!out.includes("9988776655"));
  });

  it("leaves harmless text unchanged", () => {
    assert.equal(redactSecrets("proposal 42 approved"), "proposal 42 approved");
  });

  it("SafeNotificationLogger redacts messages and sensitive context fields", () => {
    const entries: SafeLogEntry[] = [];
    const logger = new SafeNotificationLogger({ log: (e) => entries.push(e) });
    logger.error(
      "failed https://discord.com/api/webhooks/123456/secretPart99",
      {
        token: "abc",
        webhookUrl: "https://example.com/hook",
        nested: { password: "pw", note: "api_key=sk-live-12345" },
        list: ["Bearer abcdefghijkl"],
        chat: "chat-777-private",
      },
      ["chat-777-private"]
    );
    const dumped = JSON.stringify(entries);
    for (const leak of ["secretPart99", "example.com/hook", "sk-live-12345", "abcdefghijkl", "chat-777-private", '"pw"']) {
      assert.ok(!dumped.includes(leak), `leaked ${leak}`);
    }
    assert.equal(entries[0].level, "error");
  });
});
