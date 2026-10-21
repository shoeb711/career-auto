const assert = require("assert");

const {
  normalizeEmail,
  buildLastSentByEmail,
  checkRecipientCooldown,
} = require("./outreach-dedup");

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-10-22T00:00:00.000Z").getTime();

// Same person, different casing / whitespace, different jobs.
const sent = [
  {
    recipient_email: "Jane.Doe@CRL.com",
    job_id: "job-a",
    sent_at: new Date(now - 10 * DAY_MS).toISOString(),
  },
  {
    recipient_email: " jane.doe@crl.com ",
    job_id: "job-b",
    sent_at: new Date(now - 2 * DAY_MS).toISOString(),
  },
  {
    recipient_email: "old.contact@example.com",
    job_id: "job-c",
    sent_at: new Date(now - 45 * DAY_MS).toISOString(),
  },
];

assert.strictEqual(normalizeEmail("  A@B.COM "), "a@b.com");

const lastSent = buildLastSentByEmail(sent);

assert.strictEqual(lastSent.size, 2, "case/whitespace variants collapse");
assert.strictEqual(
  lastSent.get("jane.doe@crl.com"),
  now - 2 * DAY_MS,
  "keeps the most recent send",
);

// Emailed 2 days ago -> blocked for a different job too.
const blocked = checkRecipientCooldown(lastSent, "JANE.DOE@crl.com", now, 30);
assert.strictEqual(blocked.allowed, false);

// Emailed 45 days ago -> allowed again after a 30-day cooldown.
assert.strictEqual(
  checkRecipientCooldown(lastSent, "old.contact@example.com", now, 30).allowed,
  true,
);

// Never emailed -> allowed.
assert.strictEqual(
  checkRecipientCooldown(lastSent, "new.person@example.com", now, 30).allowed,
  true,
);

// Within the same run: once sent, the next draft to that person is blocked.
lastSent.set("new.person@example.com", now);
assert.strictEqual(
  checkRecipientCooldown(lastSent, "new.person@example.com", now, 30).allowed,
  false,
);

console.log("All outreach de-dup tests passed.");
