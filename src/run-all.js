const { spawn } = require("child_process");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const { pastDeadline } = require("./run-budget");

// Time budget for the whole pipeline, so it always reaches the email step
// before the workflow's 45-minute timeout (setup takes ~3 minutes).
const BUDGET_MINUTES = Number(process.env.CAREER_OPS_BUDGET_MINUTES) > 0
  ? Number(process.env.CAREER_OPS_BUDGET_MINUTES)
  : 25;

// Slow steps that are skipped once the budget is used up; their work is
// picked up by the next run. The steps after them (validation, drafts,
// emails) are quick and always run.
const SKIP_WHEN_LATE = new Set([
  "Job Discovery",
  "Job Alerts",
  "Resume Tailoring",
  "Contact Discovery",
  "Careers Email Fallback",
]);

// Steps marked optional: if they fail, the run continues (e.g. the AI web
// search failing must not stop job alerts, resumes and emails).
const OPTIONAL_STEPS = new Set(["Job Discovery", "Careers Email Fallback", "Daily Digest"]);

const STEPS = [
  ["Job Discovery", "run-hermes.js"],
  // Reads job-alert emails forwarded to the secondary Gmail. Never fails.
  ["Job Alerts", "run-alert-discovery.js"],
  ["Job Validation", "run-validation.js"],
  ["Job Relevance", "run-relevance.js"],
  // Fit check + tailored resume per relevant job (before contacts, so
  // blocked jobs don't use contact searches). Never fails.
  ["Resume Tailoring", "run-resume-tailoring.js"],
  ["Contact Discovery", "run-contact-discovery.js"],
  // Jobs with no usable personal email: the company's own published
  // careers/HR address, if its website lists one. Never fails.
  ["Careers Email Fallback", "run-careers-fallback.js"],
  ["Contact Validation", "run-contact-validation.js"],
  ["Referral Outreach Generation", "run-referral-outreach.js"],
  ["Outreach Validation", "validate-outreach.js"],
  ["Gmail Outreach", "run-gmail-outreach.js"],
  // One email a day to the candidate: jobs, people's LinkedIn profiles and
  // ready-to-paste messages. Never fails.
  ["Daily Digest", "run-daily-digest.js"],
];

function runStep(name, script) {
  return new Promise((resolve, reject) => {
    console.log(`\n========== ${name} ==========\n`);
    const startedAt = Date.now();

    const child = spawn(
      process.execPath,
      [path.join(JOB_AGENT_DIR, "src", script)],
      {
        cwd: JOB_AGENT_DIR,
        stdio: "inherit",
        env: process.env,
      },
    );

    child.on("error", reject);

    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`${name} failed with exit code ${code}`));
        return;
      }

      const elapsedSeconds = Math.round((Date.now() - startedAt) / 1000);
      const elapsedMinutes = Math.floor(elapsedSeconds / 60);
      const remainingSeconds = elapsedSeconds % 60;
      const duration = elapsedMinutes
        ? `${elapsedMinutes}m ${remainingSeconds}s`
        : `${remainingSeconds}s`;

      console.log(
        `\n========== ${name} COMPLETE (${duration}) ==========\n`,
      );

      resolve();
    });
  });
}

async function main() {
  console.log("\n========================================");
  console.log("      CAREER OPS AUTOMATION");
  console.log("========================================\n");

  if (!process.env.CAREER_OPS_DEADLINE) {
    process.env.CAREER_OPS_DEADLINE = String(Date.now() + BUDGET_MINUTES * 60 * 1000);
  }

  console.log(`Time budget: ${BUDGET_MINUTES} minutes`);

  // Scheduled runs: record the start so the schedule gate runs each slot once.
  if (process.env.GITHUB_EVENT_NAME === "schedule") {
    const { getState, saveState } = require("./job-state");
    const state = getState();
    saveState({ ...state, last_scheduled_run_at: new Date().toISOString() });
  }

  for (const [name, script] of STEPS) {
    if (SKIP_WHEN_LATE.has(name) && pastDeadline()) {
      console.log(`\n========== ${name} SKIPPED (time budget used up - next run continues) ==========\n`);
      continue;
    }

    try {
      await runStep(name, script);
    } catch (error) {
      if (!OPTIONAL_STEPS.has(name)) {
        throw error;
      }

      console.warn(`\n${error.message} - continuing with the other steps.\n`);
    }
  }

  console.log("\n========================================");
  console.log("      CAREER OPS COMPLETED");
  console.log("========================================\n");
}

main().catch((error) => {
  console.error("\nPIPELINE FAILED:");
  console.error(error.message);
  process.exit(1);
});
