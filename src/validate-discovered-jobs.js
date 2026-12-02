const fs = require("fs");
const path = require("path");

const { validateJob } = require("./validate-jobs");
const { updateJobs } = require("./job-state");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const INPUT_PATH = path.join(JOB_AGENT_DIR, "data", "discovered-jobs.json");

// New jobs found in job-alert emails (written by run-alert-discovery.js).
const ALERT_INPUT_PATH = path.join(JOB_AGENT_DIR, "data", "alert-jobs.json");

const VALIDATED_PATH = path.join(JOB_AGENT_DIR, "data", "validated-jobs.json");

const REJECTED_PATH = path.join(JOB_AGENT_DIR, "data", "rejected-jobs.json");

function loadJobs() {
  const content = fs.readFileSync(INPUT_PATH, "utf8");

  const jobs = JSON.parse(content);

  if (!Array.isArray(jobs)) {
    throw new Error("discovered-jobs.json must contain an array");
  }

  let alertJobs = [];

  if (fs.existsSync(ALERT_INPUT_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ALERT_INPUT_PATH, "utf8"));
      alertJobs = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      console.warn(`Ignoring unreadable alert-jobs.json: ${error.message}`);
    }
  }

  const ids = new Set(jobs.map((job) => job.id));

  return [...jobs, ...alertJobs.filter((job) => !ids.has(job.id))];
}

function getWindow() {
  const windowEnd = new Date();

  const windowStart = new Date(windowEnd.getTime() - 72 * 60 * 60 * 1000);

  return {
    windowStart,
    windowEnd,
  };
}

function validateJobs(jobs) {
  const { windowStart, windowEnd } = getWindow();

  const validatedJobs = [];
  const rejectedJobs = [];

  for (const job of jobs) {
    const result = validateJob(job, windowStart, windowEnd);

    if (result.valid) {
      validatedJobs.push({
        ...job,
        status: "validated",
      });
    } else {
      rejectedJobs.push({
        ...job,
        status: "rejected",
        rejection_reason: result.reason,
      });
    }
  }

  return {
    validatedJobs,
    rejectedJobs,
    windowStart,
    windowEnd,
  };
}

function saveResults(validatedJobs, rejectedJobs) {
  fs.writeFileSync(
    VALIDATED_PATH,
    JSON.stringify(validatedJobs, null, 2),
    "utf8",
  );

  fs.writeFileSync(
    REJECTED_PATH,
    JSON.stringify(rejectedJobs, null, 2),
    "utf8",
  );
}

function main() {
  try {
    const jobs = loadJobs();

    const { validatedJobs, rejectedJobs, windowStart, windowEnd } =
      validateJobs(jobs);

    saveResults(validatedJobs, rejectedJobs);

    // Persist the outcome so later steps can rely on job status.
    const validatedAt = new Date().toISOString();

    updateJobs([
      ...validatedJobs.map((job) => ({
        id: job.id,
        status: "validated",
        rejection_reason: null,
        validated_at: validatedAt,
      })),
      ...rejectedJobs.map((job) => ({
        id: job.id,
        status: "rejected",
        rejection_reason: job.rejection_reason,
        validated_at: validatedAt,
      })),
    ]);

    console.log(`Validation window:`);

    console.log(`START: ${windowStart.toISOString()}`);

    console.log(`END:   ${windowEnd.toISOString()}\n`);

    console.log(`Discovered: ${jobs.length}`);

    console.log(`Validated:  ${validatedJobs.length}`);

    console.log(`Rejected:   ${rejectedJobs.length}`);

    console.log(`\nValidated jobs saved to:`);

    console.log(VALIDATED_PATH);

    console.log(`\nRejected jobs saved to:`);

    console.log(REJECTED_PATH);
  } catch (error) {
    console.error("Validation failed:");

    console.error(error.message);

    process.exitCode = 1;
  }
}

main();
