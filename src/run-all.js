const { spawn } = require("child_process");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

// Steps marked optional: if they fail, the run continues (e.g. the AI web
// search failing must not stop job alerts, resumes and emails).
const OPTIONAL_STEPS = new Set(["Job Discovery"]);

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
  ["Contact Validation", "run-contact-validation.js"],
  ["Referral Outreach Generation", "run-referral-outreach.js"],
  ["Outreach Validation", "validate-outreach.js"],
  ["Gmail Outreach", "run-gmail-outreach.js"],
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

  for (const [name, script] of STEPS) {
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
