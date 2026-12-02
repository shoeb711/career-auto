const { spawn } = require("child_process");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const STEPS = [
  ["Job Discovery", "run-hermes.js"],
  // Reads job-alert emails forwarded to the secondary Gmail. Never fails.
  ["Job Alerts", "run-alert-discovery.js"],
  ["Job Validation", "run-validation.js"],
  ["Job Relevance", "run-relevance.js"],
  ["Contact Discovery", "run-contact-discovery.js"],
  ["Contact Validation", "run-contact-validation.js"],
  // Resume Tailoring is disabled: it ran an AI call for every discovered job,
  // but its output was never used (the email always attaches the fixed PDF).
  // ["Resume Tailoring", "run-resume-tailoring.js"],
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
    await runStep(name, script);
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
