/*
 * Run reliability: schedule gate, time budget, careers email fallback.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

// Point the state store at a temp file BEFORE loading any module that uses it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reliability-"));
process.env.CAREER_OPS_STATE_PATH = path.join(tmp, "state.json");

const { isDue, latestSlot, parseSlots } = require("./schedule-gate");

// ------------------------------------------------------- schedule gate ---
const slots = parseSlots("4:23,12:23");
const at = (iso) => new Date(iso).getTime();

assert.strictEqual(latestSlot(at("2026-12-14T05:00:00Z"), slots), at("2026-12-14T04:23:00Z"));
assert.strictEqual(latestSlot(at("2026-12-14T02:00:00Z"), slots), at("2026-12-13T12:23:00Z"));

// Never ran -> due.
assert.strictEqual(isDue(null, at("2026-12-14T05:00:00Z"), slots), true);
// Ran after the 04:23 slot -> not due again until 12:23.
assert.strictEqual(isDue("2026-12-14T04:30:00Z", at("2026-12-14T10:23:00Z"), slots), false);
assert.strictEqual(isDue("2026-12-14T04:30:00Z", at("2026-12-14T13:23:00Z"), slots), true);
// GitHub fired 5 hours late: still exactly one run for that slot.
assert.strictEqual(isDue("2026-12-13T12:30:00Z", at("2026-12-13T17:23:00Z"), slots), false);
// The morning firing was skipped entirely: the next firing catches up.
assert.strictEqual(isDue("2026-12-13T12:30:00Z", at("2026-12-14T07:23:00Z"), slots), true);

// --------------------------------------------------------- time budget ---
{
  const budget = require("./run-budget");
  const saved = process.env.CAREER_OPS_DEADLINE;

  delete process.env.CAREER_OPS_DEADLINE;
  assert.strictEqual(budget.pastDeadline(), false, "no deadline = never late");

  process.env.CAREER_OPS_DEADLINE = String(Date.now() + 60 * 1000);
  assert.strictEqual(budget.pastDeadline(), false);
  assert.strictEqual(budget.pastDeadline(2 * 60 * 1000), true, "margin counts");

  process.env.CAREER_OPS_DEADLINE = String(Date.now() - 1);
  assert.strictEqual(budget.pastDeadline(), true);

  if (saved === undefined) delete process.env.CAREER_OPS_DEADLINE;
  else process.env.CAREER_OPS_DEADLINE = saved;
}

// --------------------------------------------- careers email fallback ---
const fallback = require("./run-careers-fallback");

assert.deepStrictEqual(
  fallback.candidateDomains(
    { company: "Careem", job_url: "https://www.linkedin.com/jobs/view/1" },
    [
      { source_url: "https://www.careem.com/en-AE/careers/" },
      { source_url: "https://www.crunchbase.com/organization/careem" },
      { source_url: "https://news.example.com/careem-story" },
    ],
  ),
  ["careem.com"],
  "only the company's own site, never boards/news/directories",
);

assert.ok(fallback.belongsToCompany("logi-net.com", "LOGINET GULF COMMERCIAL BROKERS L.L.C S.O.C"));
assert.ok(!fallback.belongsToCompany("example.com", "Careem"));

assert.deepStrictEqual(
  fallback.extractCareersEmails(
    `<a href="mailto:careers@careem.com">Careers</a> info@careem.com
     press@careem.com jobs@other.com noreply@careem.com HR [at] careem.com`,
    "careem.com",
  ),
  ["careers@careem.com", "hr@careem.com"],
  "hiring inboxes on the same domain only, careers first",
);

(async () => {
  // Finds the address on /careers, checks MX.
  const pages = {
    "https://careem.com/": "<html>no emails</html>",
    "https://careem.com/careers": "Send your CV to careers@careem.com",
  };
  const fetch = async (url) => ({ ok: url in pages, text: async () => pages[url] || "" });

  assert.deepStrictEqual(
    await fallback.findCareersEmail(
      { company: "Careem", job_url: "https://careem.com/jobs/1" },
      [],
      { fetch, hasMx: async () => true },
    ),
    { email: "careers@careem.com", sourceUrl: "https://careem.com/careers" },
  );

  // Domain without a mail server -> nothing.
  assert.strictEqual(
    await fallback.findCareersEmail(
      { company: "Careem", job_url: "https://careem.com/jobs/1" },
      [],
      { fetch, hasMx: async () => false },
    ),
    null,
  );

  // Which jobs need it: only after contact search, no usable email yet.
  const relevant = { status: "relevant", location: "Dubai, UAE", contacts_discovered_at: "2026-12-10T00:00:00Z" };
  const state = {
    jobs: [
      { ...relevant, id: "a" }, // contact's email blocked -> needs fallback
      { ...relevant, id: "b" }, // has a good contact -> no
      { ...relevant, id: "c", contacts_discovered_at: undefined }, // search not done yet -> no
      { ...relevant, id: "d", careers_fallback_checked_at: new Date().toISOString() }, // checked recently -> no
      { ...relevant, id: "e" }, // only a bounced address -> needs fallback
    ],
    contacts: [
      { id: "ca", job_id: "a", email: "guess@a.com" },
      { id: "cb", job_id: "b", email: "real@b.com" },
      { id: "ce", job_id: "e", email: "dead@e.com" },
    ],
    outreach: [{ job_id: "a", contact_id: "ca", send_status: "blocked_unverified_email" }],
    bounced_emails: ["dead@e.com"],
    sent: [],
  };

  assert.deepStrictEqual(fallback.jobsNeedingFallback(state).map((job) => job.id), ["a", "e"]);

  // End to end on a temp state file: adds a validated-style team contact.
  fs.writeFileSync(
    process.env.CAREER_OPS_STATE_PATH,
    JSON.stringify({
      jobs: [{ ...relevant, id: "a", title: "Frontend Engineer", company: "Careem", job_url: "https://careem.com/jobs/1" }],
      contacts: [],
      outreach: [],
      sent: [],
    }),
  );

  const log = console.log;
  console.log = () => {};
  try {
    await fallback.main({ fetch, hasMx: async () => true });
  } finally {
    console.log = log;
  }

  const saved = JSON.parse(fs.readFileSync(process.env.CAREER_OPS_STATE_PATH, "utf8"));
  const contact = saved.contacts[0];
  assert.strictEqual(contact.email, "careers@careem.com");
  assert.strictEqual(contact.contact_type, "company_recruiting_contact");
  assert.strictEqual(contact.source_url, "https://careem.com/careers");
  assert.ok(saved.jobs[0].careers_fallback_checked_at);

  const { validateContact } = require("./validate-contacts");
  assert.deepStrictEqual(validateContact(contact), { valid: true, reason: null }, "passes contact validation");

  fs.rmSync(tmp, { recursive: true, force: true });

  console.log("All reliability tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
