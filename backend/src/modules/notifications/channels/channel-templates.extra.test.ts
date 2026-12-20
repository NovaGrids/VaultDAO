import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyPiiRedaction,
  redactEventPayload,
  renderChannelTemplate,
  type NotificationEventPayload,
} from "./index.js";

// 56-char strkey-shaped values: [GC] + 3 chars, 48 filler chars, 4 suffix chars.
const VAULT = "C" + "ABC" + "D".repeat(48) + "WXYZ";
const ACTOR = "G" + "ABC" + "E".repeat(48) + "QRST";
const RECIPIENT = "G" + "XYZ" + "F".repeat(48) + "ABCD";

function makeEvent(overrides: Partial<NotificationEventPayload> = {}): NotificationEventPayload {
  return {
    eventId: "evt-1",
    eventType: "proposal_created",
    vaultId: VAULT,
    timestamp: "2026-11-23T18:00:00.000Z",
    proposalId: "7",
    actorAddress: ACTOR,
    recipientAddress: RECIPIENT,
    actorEmail: "treasurer@vaultdao.org",
    amount: "250000",
    asset: "USDC",
    threshold: "200000 USDC",
    memo: "pay alice@example.com",
    reason: "reason for bob@example.com",
    ...overrides,
  };
}

describe("applyPiiRedaction", () => {
  it("masks emails and shortens addresses only when enabled", () => {
    const text = `to alice@example.com from ${ACTOR}`;
    assert.equal(applyPiiRedaction(text), text);
    assert.equal(applyPiiRedaction(text, { redactEmails: true }), `to a***@example.com from ${ACTOR}`);
    assert.equal(
      applyPiiRedaction(text, { redactAddresses: true }),
      "to alice@example.com from GABC...QRST",
    );
  });

  it("applies custom patterns as [REDACTED]", () => {
    assert.equal(
      applyPiiRedaction("ssn 123-45-6789 ok", { customPatterns: [/\d{3}-\d{2}-\d{4}/g] }),
      "ssn [REDACTED] ok",
    );
  });
});

describe("redactEventPayload", () => {
  it("returns values untouched with no options", () => {
    const e = makeEvent();
    assert.deepEqual(redactEventPayload(e), e);
  });

  it("redacts addresses, emails, amounts and memo according to the policy", () => {
    const out = redactEventPayload(makeEvent(), {
      redactAddresses: true,
      redactEmails: true,
      redactAmounts: true,
      redactMemo: true,
    });
    assert.equal(out.actorAddress, "GABC...QRST");
    assert.equal(out.recipientAddress, "GXYZ...ABCD");
    assert.equal(out.actorEmail, "t***@vaultdao.org");
    assert.equal(out.amount, "[REDACTED_AMOUNT]");
    assert.equal(out.threshold, "[REDACTED_AMOUNT]");
    assert.equal(out.memo, "[REDACTED_MEMO]");
    assert.equal(out.reason, "reason for b***@example.com");
  });

  it("redacts only what is enabled", () => {
    const out = redactEventPayload(makeEvent(), { redactAmounts: true });
    assert.equal(out.amount, "[REDACTED_AMOUNT]");
    assert.equal(out.actorAddress, ACTOR);
    assert.equal(out.actorEmail, "treasurer@vaultdao.org");
    assert.equal(out.memo, "pay alice@example.com");
  });

  it("handles missing optional fields without throwing", () => {
    const out = redactEventPayload(
      makeEvent({ actorAddress: undefined, memo: undefined, reason: undefined, amount: undefined }),
      { redactAddresses: true, redactAmounts: true, redactMemo: true },
    );
    assert.equal(out.actorAddress, undefined);
    assert.equal(out.memo, undefined);
    assert.equal(out.reason, undefined);
    assert.equal(out.amount, undefined);
  });
});

describe("renderChannelTemplate", () => {
  const hostile = `<script>alert("x")</script> & <b>bold</b>`;

  it("HTML-escapes untrusted memo/reason in the email html body", () => {
    const msg = renderChannelTemplate("email", makeEvent({ memo: hostile, reason: hostile }));
    assert.ok(msg.html);
    assert.equal(msg.html.includes("<script>"), false);
    assert.equal(msg.html.includes("<b>"), false);
    assert.ok(msg.html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;"));
  });

  it("does not HTML-escape telegram text or discord embed values (current behaviour)", () => {
    // Only the email html is escaped; telegram/discord receive the raw text.
    const tg = renderChannelTemplate("telegram", makeEvent({ memo: hostile }));
    assert.equal(tg.html, undefined);
    assert.ok(tg.text.includes(hostile));
    const dc = renderChannelTemplate("discord", makeEvent({ memo: hostile }));
    const memoField = dc.discordEmbed?.fields.find((f) => f.name === "Memo");
    assert.equal(memoField?.value, hostile);
  });

  it("does not leak redacted values into any channel's output", () => {
    const opts = { redactAddresses: true, redactEmails: true, redactAmounts: true, redactMemo: true };
    for (const type of ["email", "telegram", "discord"] as const) {
      const msg = renderChannelTemplate(type, makeEvent(), opts);
      const all = JSON.stringify(msg);
      assert.equal(all.includes(ACTOR), false, type);
      assert.equal(all.includes(VAULT), false, type);
      assert.equal(all.includes("treasurer@vaultdao.org"), false, type);
      assert.equal(all.includes("250000"), false, type);
      assert.equal(all.includes("alice@example.com"), false, type);
      assert.ok(msg.subject.includes("CABC...WXYZ"), type);
    }
  });

  it("omits fields for missing optional variables and uses a default discord description", () => {
    const msg = renderChannelTemplate(
      "discord",
      makeEvent({
        proposalId: undefined,
        actorAddress: undefined,
        recipientAddress: undefined,
        actorEmail: undefined,
        amount: undefined,
        threshold: undefined,
        memo: undefined,
        reason: undefined,
      }),
    );
    const names = msg.discordEmbed?.fields.map((f) => f.name);
    assert.deepEqual(names, ["Vault", "Event"]);
    assert.equal(msg.discordEmbed?.description, "Event proposal_created triggered.");
    assert.equal(msg.text.includes("undefined"), false);
  });

  it("formats amount with asset and builds title/subject per event type", () => {
    const msg = renderChannelTemplate("telegram", makeEvent({ eventType: "emergency_pause" }));
    assert.equal(msg.subject, `[VaultDAO] Emergency Pause Activated — Vault ${VAULT}`);
    assert.ok(msg.text.includes("Amount: 250000 USDC"));
    assert.ok(msg.text.includes("Timestamp: 2026-11-23T18:00:00.000Z"));
  });
});
