/*
 * Recipient checks before sending: bounce memory, mail server, source page.
 */
const assert = require("assert");
const { extractBouncedAddresses, verifyRecipient } = require("./email-check");

// Gmail's "Address not found" bounce text.
assert.deepStrictEqual(
  extractBouncedAddresses(
    "Your message wasn't delivered to careers@stc.com.sa because the address couldn't be found",
  ),
  ["careers@stc.com.sa"],
);
assert.deepStrictEqual(
  extractBouncedAddresses("Final-Recipient: rfc822; Ancy@Circles.Asia\nAction: failed"),
  ["ancy@circles.asia"],
);

const mx = async () => [{ exchange: "mx.example.com", priority: 10 }];
const noMx = async () => { throw new Error("ENOTFOUND"); };
const page = (body, ok = true) => async () => ({ ok, text: async () => body });
const contact = { source_url: "https://example.com/team" };

(async () => {
  // Shown on the source page + domain takes mail -> ok.
  assert.deepStrictEqual(
    await verifyRecipient("Jane@Example.com", contact, { resolveMx: mx, fetch: page("Contact jane@example.com") }),
    { ok: true },
  );

  // "[at]" form on the page also counts.
  assert.ok((await verifyRecipient("jane@example.com", contact, { resolveMx: mx, fetch: page("jane [at] example.com") })).ok);

  // Address the AI made up: not on the page.
  assert.deepStrictEqual(
    await verifyRecipient("careers@example.com", contact, { resolveMx: mx, fetch: page("no emails here") }),
    { ok: false, reason: "EMAIL_NOT_ON_SOURCE_PAGE" },
  );

  // Page unreachable -> not sent.
  assert.strictEqual(
    (await verifyRecipient("jane@example.com", contact, { resolveMx: mx, fetch: page("", false) })).reason,
    "EMAIL_NOT_ON_SOURCE_PAGE",
  );

  // Domain without a mail server.
  assert.strictEqual(
    (await verifyRecipient("jane@example.com", contact, { resolveMx: noMx, fetch: page("jane@example.com") })).reason,
    "DOMAIN_HAS_NO_MAIL_SERVER",
  );

  // Bounced before -> never again, without any network call.
  assert.strictEqual(
    (await verifyRecipient("Ancy@circles.asia", contact, {
      bounced: new Set(["ancy@circles.asia"]),
      resolveMx: () => { throw new Error("should not run"); },
    })).reason,
    "BOUNCED_BEFORE",
  );

  // No source page at all.
  assert.strictEqual(
    (await verifyRecipient("jane@example.com", {}, { resolveMx: mx, fetch: page("jane@example.com") })).reason,
    "EMAIL_NOT_ON_SOURCE_PAGE",
  );

  console.log("All email check tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
