const { spawn } = require("child_process");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const VALIDATOR_SCRIPT = path.join(
  JOB_AGENT_DIR,
  "src",
  "validate-discovered-jobs.js",
);

function main() {
  const child = spawn(process.execPath, [VALIDATOR_SCRIPT], {
    cwd: JOB_AGENT_DIR,
    stdio: "inherit",
    env: process.env,
  });

  child.on("error", (error) => {
    console.error("Failed to start job validation:");

    console.error(error.message);

    process.exitCode = 1;
  });

  child.on("close", (code) => {
    if (code !== 0) {
      console.error(`Job validation failed with exit code ${code}`);

      process.exitCode = code;
      return;
    }

    console.log("\nJob validation completed successfully.\n");
  });
}

main();
