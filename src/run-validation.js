const fs = require("fs");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const VALIDATED_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "validated-jobs.json"
);

const REJECTED_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "rejected-jobs.json"
);

function loadJson(filePath) {
  return JSON.parse(
    fs.readFileSync(filePath, "utf8")
  );
}

function main() {
  const validatedJobs = loadJson(
    VALIDATED_PATH
  );

  const rejectedJobs = loadJson(
    REJECTED_PATH
  );

  console.log("\n========== VALIDATION SUMMARY ==========\n");

  console.log(
    `Validated jobs : ${validatedJobs.length}`
  );

  console.log(
    `Rejected jobs  : ${rejectedJobs.length}`
  );

  console.log(
    `Total jobs     : ${
      validatedJobs.length +
      rejectedJobs.length
    }`
  );

  console.log("\n---------- Rejection Reasons ----------\n");

  const reasons = {};

  for (const job of rejectedJobs) {
    const reason =
      job.rejection_reason ||
      "UNKNOWN";

    reasons[reason] =
      (reasons[reason] || 0) + 1;
  }

  for (const [reason, count] of Object.entries(
    reasons
  )) {
    console.log(
      `${reason}: ${count}`
    );
  }

  console.log(
    "\n========================================\n"
  );
}

main();