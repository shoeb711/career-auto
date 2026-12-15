/*
 * Daily LinkedIn digest: who is listed, the notes, marking after sending.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "digest-"));
process.env.CAREER_OPS_STATE_PATH = path.join(tmp, "state.json");
process.env.TAILOR_RESUME = "false"; // don't wait for resumes in this test

const digest = require("./run-daily-digest");

const profile = {
  name: "Shoeb Shaikh",
  total_experience_years: 5,
  contact: { email: "me@example.com", phone: "+971 50 000 0000" },
};
const job = (id, company, extra = {}) => ({
  id,
  title: "Frontend Engineer",
  company,
  status: "relevant",
  location: "Dubai, UAE",
  job_url: `https://jobs.example.com/${id}`,
  ...extra,
});
const person = (id, jobId, company, name, type, url) => ({
  id,
  job_id: jobId,
  company,
  name,
  contact_type: type,
  linkedin_url: url,
  role: "Role",
});

const state = {
  jobs: [
    job("j1", "Careem"),
    job("j2", "Careem"), // same company: mentioned, people not repeated
    job("j3", "Talabat", { digested_at: "2026-12-01T00:00:00Z" }), // already listed
    job("j4", "Noon"), // only a team inbox + a company page -> skipped
    job("j5", "Ziina"),
  ],
  contacts: [
    person("c1", "j1", "Careem", "Neha Khan", "talent_acquisition", "https://linkedin.com/in/neha"),
    person("c2", "j1", "Careem", "Omar Ali", "engineering_manager", "https://ae.linkedin.com/in/omar-ali?x=1"),
    person("c3", "j2", "Careem", "Omar Ali", "engineering_manager", "https://linkedin.com/in/omar-ali-2"), // same name -> once
    person("c4", "j4", "Noon", "Noon Careers Team", "company_recruiting_contact", "https://linkedin.com/in/nooncareers"),
    person("c5", "j4", "Noon", "Sara Noon", "recruiter", "https://linkedin.com/company/noon"),
    person("c6", "j5", "Ziina", "Dr. Talal Toukan", "hiring_manager", "https://linkedin.com/in/ttoukan"),
    { ...person("c7", "j5", "Ziina", "Old Contact", "recruiter", "https://linkedin.com/in/old"), digested_at: "2026-12-01T00:00:00Z" },
  ],
  outreach: [],
  sent: [],
};

const items = digest.buildDigest(state, profile);

assert.deepStrictEqual(items.map((i) => i.job.id), ["j1", "j5"]);
assert.deepStrictEqual(items[0].alsoJobs.map((j) => j.id), ["j2"]);
assert.deepStrictEqual(items[0].people.map((p) => p.contact.id), ["c2", "c1"], "manager first, each person once");
assert.strictEqual(items[0].people[0].url, "https://www.linkedin.com/in/omar-ali");
assert.deepStrictEqual(items[1].people.map((p) => p.contact.id), ["c6"]);

for (const item of items) {
  for (const p of item.people) {
    assert.ok(p.note.length <= 300, "fits LinkedIn's note limit");
    assert.ok(/5 years/.test(p.note));
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(p.note), "no emojis");
  }
}
assert.ok(items[1].people[0].note.startsWith("Hi Talal,"), "titles like Dr. are skipped");
assert.ok(/referral/.test(items[0].people[0].note), "managers get a referral ask");
assert.ok(/resume/.test(items[0].people[1].note), "recruiters get a resume offer");
assert.ok(/attached my resume/.test(items[0].followUp) && /me@example.com/.test(items[0].followUp));

const html = digest.renderHtml(items, "2026-12-15");
assert.ok(html.includes("Also open there"));
assert.ok(!html.includes("<script"), "plain email HTML");

(async () => {
  // Live send: marks jobs (incl. same-company ones) and people only after sending.
  fs.writeFileSync(process.env.CAREER_OPS_STATE_PATH, JSON.stringify(state));
  process.env.DRY_RUN = "false";
  process.env.DIGEST_TO = "me@example.com";

  let sentTo = null;
  let mime = "";
  const log = console.log;
  console.log = () => {};
  try {
    await digest.main({
      mail: {
        appPasswordConfig: () => ({ user: "bot@example.com" }),
        sendRawSmtp: async (message) => {
          sentTo = message.to;
          mime = String(message.mime);
        },
      },
    });
  } finally {
    console.log = log;
  }

  assert.strictEqual(sentTo, "me@example.com");
  assert.ok(/LinkedIn list/.test(mime));

  const saved = JSON.parse(fs.readFileSync(process.env.CAREER_OPS_STATE_PATH, "utf8"));
  const marked = (list) =>
    list.filter((x) => x.digested_at && x.digested_at !== "2026-12-01T00:00:00Z").map((x) => x.id);
  assert.deepStrictEqual(marked(saved.jobs), ["j1", "j2", "j5"]);
  assert.deepStrictEqual(marked(saved.contacts), ["c1", "c2", "c6"]);

  // Next day: nothing repeated.
  assert.strictEqual(digest.buildDigest(saved, profile).length, 0);

  // Dry run: preview file only, nothing sent or marked.
  fs.writeFileSync(process.env.CAREER_OPS_STATE_PATH, JSON.stringify(state));
  process.env.DRY_RUN = "true";
  let dryRunSent = false;
  console.log = () => {};
  try {
    await digest.main({ mail: { appPasswordConfig: () => ({ user: "x" }), sendRawSmtp: async () => { dryRunSent = true; } } });
  } finally {
    console.log = log;
  }
  assert.strictEqual(dryRunSent, false);
  const after = JSON.parse(fs.readFileSync(process.env.CAREER_OPS_STATE_PATH, "utf8"));
  assert.strictEqual(marked(after.jobs).length, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("All daily digest tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
