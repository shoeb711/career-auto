/*
 * End-to-end check of the outreach gates, WITHOUT sending anything:
 *   - only "relevant" GCC jobs can be emailed
 *   - the signature always carries the primary Gmail + UAE number
 *   - emojis / missing "attached" are rejected
 *   - a person gets at most one email (cooldown across jobs)
 *   - DRY_RUN builds the email with Reply-To and the resume attachment
 *
 * Uses a temporary copy of the state (CAREER_OPS_STATE_PATH), never
 * data/job-state.json.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const { ensureCandidateSignature } = require("./run-referral-outreach");
const { buildSignatureBlock } = require("./candidate-signature");

const ROOT = path.resolve(__dirname, "..");
const profile = JSON.parse(
  fs.readFileSync(path.join(ROOT, "data", "candidate-profile.json"), "utf8"),
);

// --- 1. Signature normalisation -------------------------------------------
const modelBody = `Hi Sara,

I came across the Frontend Engineer opening at Example Company. If you think my background could be a fit, I'd really appreciate a referral. I've attached my resume for reference.

Quick overview:
- 5 years as a Frontend Engineer (React, Next.js, TypeScript)
- Based in Dubai, UAE, available to join immediately
- Most recently built multi-tenant and AI-powered customer service platforms at Masdr (Riyadh)

Strong points for this role:
- Micro-frontend architecture on a multi-tenant platform
- Arabic RTL dashboards with charts and drill-downs
- 85%+ test coverage with Jest, Vitest and React Testing Library

Job posting: https://example.com/jobs/frontend-engineer

Best regards,
Shoeb Shaikh
shaikhshoeb711@gmail.com | +971 58 142 0380`;

const body = ensureCandidateSignature(modelBody, profile.name, profile);

assert.ok(body.endsWith(buildSignatureBlock(profile)), "signature block");
assert.strictEqual(
  body.split("shaikhshoeb711@gmail.com").length - 1,
  1,
  "contact line appears exactly once",
);
assert.ok(!/Best regards/.test(body), "model closing replaced");

// --- 2. Pipeline gates on a temporary state ---------------------------------
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "career-ops-test-"));
const statePath = path.join(tmpDir, "job-state.json");

const job = (id, status, location) => ({
  id,
  title: "Frontend Engineer",
  company: "Example Company",
  location,
  job_url: `https://example.com/jobs/${id}`,
  status,
});

const contact = (id, jobId, email) => ({
  id,
  job_id: jobId,
  name: "Sara Example",
  email,
  status: "validated",
});

const draft = (jobId, contactId, email, extra = {}) => ({
  id: `${jobId}:${contactId}`,
  job_id: jobId,
  contact_id: contactId,
  recipient_name: "Sara Example",
  recipient_email: email,
  subject:
    "Referral request: Frontend Engineer at Example Company | 5 yrs | Dubai, immediate joiner",
  body,
  job_url: `https://example.com/jobs/${jobId}`,
  status: "draft",
  ...extra,
});

fs.writeFileSync(
  statePath,
  JSON.stringify({
    jobs: [
      job("relevant-dubai", "relevant", "Dubai, UAE"),
      job("relevant-riyadh", "relevant", "Riyadh, Saudi Arabia"),
      job("unchecked-dubai", "discovered", "Dubai, UAE"),
      job("relevant-mumbai", "relevant", "Mumbai, India"),
      job("emoji-dubai", "relevant", "Abu Dhabi, UAE"),
    ],
    contacts: [],
    outreach: [
      draft("relevant-dubai", "c1", "sara@example.com"),
      // Same person, different job -> must be skipped by the cooldown.
      draft("relevant-riyadh", "c2", "SARA@example.com "),
      draft("unchecked-dubai", "c3", "unchecked@example.com"),
      draft("relevant-mumbai", "c4", "mumbai@example.com"),
      draft("emoji-dubai", "c5", "emoji@example.com", {
        subject: "Referral request \u{1F680}",
      }),
    ],
    sent: [],
  }),
);

const env = {
  ...process.env,
  CAREER_OPS_STATE_PATH: statePath,
  DRY_RUN: "true",
  MAX_EMAILS_PER_DAY: "10",
  OUTREACH_COOLDOWN_DAYS: "365",
  // This test checks the standard-resume path; tailoring has its own test.
  TAILOR_RESUME: "false",
  // Offline test: recipient checks (DNS + source page) have their own test.
  CAREER_OPS_SKIP_RECIPIENT_CHECK: "true",
};

execFileSync(process.execPath, [path.join(__dirname, "validate-outreach.js")], {
  env,
  stdio: "pipe",
});

const validated = JSON.parse(fs.readFileSync(statePath, "utf8"));
const byId = new Map(validated.outreach.map((d) => [d.id, d]));

assert.strictEqual(byId.get("relevant-dubai:c1").send_status, "approved");
assert.strictEqual(
  byId.get("emoji-dubai:c5").rejection_reason,
  "CONTAINS_EMOJI",
);

const log = execFileSync(
  process.execPath,
  [path.join(__dirname, "run-gmail-outreach.js")],
  { env, encoding: "utf8" },
);

const preview = fs.readFileSync(
  path.join(ROOT, "data", "outreach-preview.txt"),
  "utf8",
);

const emailCount = (preview.match(/^EMAIL \d+$/gm) || []).length;

assert.strictEqual(emailCount, 1, "exactly one email previewed");
assert.ok(preview.includes("To:         sara@example.com"));
assert.ok(preview.includes("Reply-To:   shaikhshoeb711@gmail.com"));
assert.ok(preview.includes("Shoeb_Shaikh_resume_GCC.pdf"));
assert.ok(!preview.includes("unchecked@example.com"), "unchecked job blocked");
assert.ok(!preview.includes("mumbai@example.com"), "non-GCC job blocked");
assert.ok(/Recipient already emailed/.test(log), "cooldown across jobs");

const after = JSON.parse(fs.readFileSync(statePath, "utf8"));
assert.strictEqual(after.sent.length, 0, "dry run records nothing as sent");

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log("All outreach pipeline tests passed.\n");
console.log(preview);
