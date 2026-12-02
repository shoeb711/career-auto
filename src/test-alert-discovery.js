/*
 * Runs run-alert-discovery.js end to end with a fake Gmail and a fake
 * Hermes, on a temporary copy of the state. Nothing real is touched.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "alerts-test-"));
const statePath = path.join(tmpDir, "job-state.json");

process.env.CAREER_OPS_STATE_PATH = statePath;
process.env.MAX_ALERT_JOBS_PER_RUN = "10";

const { createJobId } = require("./job-identity");
const { validateJob } = require("./validate-jobs");

const existing = {
  title: "Frontend Engineer",
  company: "Old Co",
  job_url: "https://www.linkedin.com/jobs/view/111/",
};

// Seen before but never emailed -> must be checked again.
const notEmailed = {
  title: "React Developer",
  company: "Retry Co",
  job_url: "https://www.linkedin.com/jobs/view/333/",
};

fs.writeFileSync(
  statePath,
  JSON.stringify({
    jobs: [
      { ...existing, id: createJobId(existing), status: "relevant" },
      { ...notEmailed, id: "retry-co-id", status: "rejected" },
    ],
    contacts: [],
    outreach: [],
    // Old Co was already emailed -> skipped.
    sent: [{ job_id: createJobId(existing), recipient_email: "a@old.co", sent_at: new Date().toISOString() }],
  }),
);

const now = Date.now();
const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");

const emails = {
  m1: {
    from: "Indeed <donotreply@jobalert.indeed.com>",
    html: `
      <a href="https://ae.indeed.com/rc/clk/dl?jk=aaa">Frontend Developer (React)</a>
      <div>Acme LLC</div><div>Dubai</div><div>Just posted</div>
      <a href="https://ae.indeed.com/rc/clk/dl?jk=bbb">Senior React Native Developer</a>
      <div>Mobile Co</div><div>Dubai</div><div>Just posted</div>
      <a href="https://ae.indeed.com/rc/clk/dl?jk=ccc">Accountant</a>
      <div>Money Co</div><div>Dubai</div><div>Just posted</div>
      <a href="https://ae.indeed.com/rc/clk/dl?jk=ddd">Next.js Developer</a>
      <div>Closed Co</div><div>Abu Dhabi</div><div>Just posted</div>`,
  },
  m2: {
    from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
    html: `
      <a href="https://www.linkedin.com/comm/jobs/view/222/"><p>Frontend Engineer</p><p>India Co · Mumbai (On-site)</p></a>
      <a href="https://www.linkedin.com/comm/jobs/view/111/"><p>Frontend Engineer</p><p>Old Co · Dubai (On-site)</p></a>
      <a href="https://www.linkedin.com/comm/jobs/view/333/"><p>React Developer</p><p>Retry Co · Doha (Hybrid)</p></a>`,
  },
};

const gmail = {
  users: {
    messages: {
      list: async () => ({ data: { messages: [{ id: "m1" }, { id: "m2" }] } }),
      get: async ({ id }) => ({
        data: {
          internalDate: String(now),
          payload: {
            headers: [
              { name: "From", value: emails[id].from },
              { name: "Subject", value: "Job alert" },
            ],
            mimeType: "text/html",
            body: { data: b64(emails[id].html) },
          },
        },
      }),
    },
  },
};

let hermesCalls = 0;

function stub(modulePath, exportsObject) {
  const key = require.resolve(modulePath);
  require.cache[key] = { id: key, filename: key, loaded: true, exports: exportsObject };
}

stub("./gmail-client", { getGmailClient: () => gmail });
stub("./hermes-runtime", {
  invokeHermes: async (prompt) => {
    hermesCalls += 1;
    const closed = prompt.includes("Closed Co");

    return JSON.stringify({
      found: true,
      job_url: closed ? "https://closed.example/job" : "https://acme.example/careers/frontend",
      description: "Build React and TypeScript web apps.",
      skills: ["React", "TypeScript"],
      employment_type: null,
      experience_required: "3-5 years",
      work_mode: "On-site",
      is_open: !closed,
      evidence: "test",
    });
  },
});

(async () => {
  await require("./run-alert-discovery").done;

  const output = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "data", "alert-jobs.json"), "utf8"),
  );

  // Survivors: Acme (new) and Retry Co (seen, never emailed).
  // RN = deal-breaker, Accountant = not a target role, Mumbai = not GCC,
  // Old Co = already emailed, Closed Co = posting closed.
  assert.strictEqual(output.length, 2, JSON.stringify(output, null, 2));
  output.sort((a, b) => a.company.localeCompare(b.company));
  assert.strictEqual(output[0].company, "Acme LLC");
  assert.strictEqual(output[1].company, "Retry Co");
  assert.strictEqual(output[1].id, "retry-co-id", "re-checked job keeps its id");
  assert.strictEqual(output[0].job_url, "https://acme.example/careers/frontend");
  assert.strictEqual(output[0].alert_url, "https://ae.indeed.com/viewjob?jk=aaa");
  assert.strictEqual(output[0].description, "Build React and TypeScript web apps.");
  assert.strictEqual(hermesCalls, 3, "only GCC target-role jobs are looked up");

  const windowEnd = new Date(now + 60 * 1000);
  const windowStart = new Date(now - 72 * 60 * 60 * 1000);
  assert.deepStrictEqual(validateJob(output[0], windowStart, windowEnd), {
    valid: true,
    reason: null,
  });

  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  assert.deepStrictEqual(
    state.processed_alert_emails.map((item) => item.id).sort(),
    ["m1", "m2"],
  );
  assert.ok(state.jobs.some((job) => job.company === "Acme LLC" && job.status === "discovered"));

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log("All alert discovery tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
