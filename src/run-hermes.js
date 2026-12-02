const { getHermesRuntime, invokeHermes } = require("./hermes-runtime");
const fs = require("fs");
const path = require("path");

const { extractJsonArray } = require("./parse-json");
const { deduplicateJobs } = require("./job-identity");
const { getState, updateJobs } = require("./job-state");
const { createJobHistory } = require("./job-history");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const PROFILE_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "candidate-profile.json",
);

const PROMPT_PATH = path.join(
  JOB_AGENT_DIR,
  "prompts",
  "job-discovery.md",
);

const RAW_DIR = path.join(
  JOB_AGENT_DIR,
  "data",
  "raw",
);

const DISCOVERED_JOBS_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "discovered-jobs.json",
);

const HERMES_PROMPT_PATH = path.join(
  RAW_DIR,
  "hermes-job-discovery-prompt.txt",
);

const HERMES_RECOVERY_PROMPT_PATH = path.join(
  RAW_DIR,
  "hermes-job-discovery-recovery-prompt.txt",
);

const JOB_SCHEMA_EXAMPLE = `[
{
"id": null,
"title": "",
"company": "",
"location": "",
"work_mode": "",
"employment_type": null,
"experience_required": null,
"description": "",
"skills": [],
"posted_date": null,
"posted_time": null,
"posted_at": null,
"posting_date_verified": false,
"posting_time_verified": false,
"posting_source_evidence": null,
"job_url": "",
"source": "",
"status": "discovered"
}
]`;

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function buildPrompt() {
  const candidateProfile = readFile(PROFILE_PATH);
  const discoveryPrompt = readFile(PROMPT_PATH);

  const currentTime = new Date();

  const windowStart = new Date(
    currentTime.getTime() - 72 * 60 * 60 * 1000,
  );

  return `
${discoveryPrompt}

---

## Runtime Context

CURRENT_TIME:
${currentTime.toISOString()}

WINDOW_START:
${windowStart.toISOString()}

WINDOW_END:
${currentTime.toISOString()}

---

## Candidate Profile JSON

${candidateProfile}

---

Using the instructions and runtime context above, perform the job discovery task now.

CRITICAL OUTPUT RULES:
- Your entire response MUST be a single JSON array.
- Do NOT write any prose, summary, headings, markdown, or commentary before or after the array.
- Do NOT wrap the array in code fences.
- If you found zero valid jobs, return [].

Return ONLY this JSON array shape:
${JOB_SCHEMA_EXAMPLE}
`;
}

function buildJsonRecoveryPrompt(failedResponse) {
  return `
You already performed job discovery, but your previous response was NOT a valid JSON array.

The downstream parser could not extract a JSON array from your reply.

Your previous response was:
---
${failedResponse.slice(0, 12000)}
---

Complete the output step now.

1. Use the jobs you already discovered.
2. Re-open each individual job page if needed to recover exact fields and job_url values.
3. Return ONLY a valid JSON array — no prose, no markdown, no headings, no code fences.

Every object MUST use exactly this structure:
${JOB_SCHEMA_EXAMPLE}

If you cannot produce accurate structured jobs, return [].
`;
}

async function runHermes(prompt, promptFile) {
  const runtime = getHermesRuntime();

  console.log(
    `Hermes executable:\n${runtime.hermesExecutable}`,
  );

  console.log(
    `Hermes directory:\n${runtime.hermesDir}`,
  );

  console.log(
    `Hermes prompt file:\n${promptFile}\n`,
  );

  return invokeHermes(prompt, {
    cwd: JOB_AGENT_DIR,
    promptFile,
  });
}

function saveRawResponse(response, label = "discovery") {
  fs.mkdirSync(RAW_DIR, {
    recursive: true,
  });

  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-");

  const filePath = path.join(
    RAW_DIR,
    `${label}-${timestamp}.txt`,
  );

  fs.writeFileSync(
    filePath,
    response,
    "utf8",
  );

  return filePath;
}

function saveDiscoveredJobs(jobs) {
  fs.writeFileSync(
    DISCOVERED_JOBS_PATH,
    JSON.stringify(jobs, null, 2),
    "utf8",
  );
}

/**
 * Only jobs that are not already in job-state.json are passed downstream.
 * Re-discovered jobs keep their existing status (validated, relevant, ...)
 * instead of being reset to "discovered", and are not re-analysed.
 */
function splitNewJobs(jobs) {
  // New jobs, plus jobs seen before that nobody was emailed about yet
  // (they get validated and checked again). Emailed jobs are skipped.
  const history = createJobHistory(getState());
  const newJobs = [];
  let knownCount = 0;

  for (const job of jobs) {
    const decision = history.decide(job);

    if (decision.action === "skip") {
      knownCount += 1;
    } else if (decision.action === "recheck") {
      newJobs.push({ ...job, id: decision.existing.id, rechecked: true });
    } else {
      newJobs.push(job);
    }
  }

  return { newJobs, knownCount };
}

function saveJobsToState(jobs) {
  const discoveredAt = new Date().toISOString();

  updateJobs(
    jobs.map((job) => ({
      ...job,
      status: "discovered",
      discovered_at: discoveredAt,
    })),
  );
}

async function discoverJobsWithJsonFallback() {
  const prompt = buildPrompt();

  fs.mkdirSync(RAW_DIR, {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(RAW_DIR, "debug-prompt.txt"),
    prompt,
    "utf8",
  );

  const output = await runHermes(prompt, HERMES_PROMPT_PATH);

  const rawFilePath = saveRawResponse(output);

  console.log(
    `Raw Hermes response saved to:\n${rawFilePath}\n`,
  );

  try {
    return extractJsonArray(output);
  } catch (parseError) {
    console.warn(
      "Initial Hermes response was not a JSON array. Retrying JSON recovery...\n",
    );
    console.warn(`${parseError.message}\n`);

    const recoveryPrompt = buildJsonRecoveryPrompt(output);

    const recoveryOutput = await runHermes(
      recoveryPrompt,
      HERMES_RECOVERY_PROMPT_PATH,
    );

    const recoveryRawPath = saveRawResponse(
      recoveryOutput,
      "discovery-recovery",
    );

    console.log(
      `Recovery Hermes response saved to:\n${recoveryRawPath}\n`,
    );

    return extractJsonArray(recoveryOutput);
  }
}

async function main() {
  // Start with an empty list so a failed search never leaves a stale file
  // for the validation step.
  saveDiscoveredJobs([]);

  try {
    console.log(
      "Starting Hermes job discovery...\n",
    );

    const parsedJobs = await discoverJobsWithJsonFallback();

    const uniqueJobs = deduplicateJobs(parsedJobs);

    const { newJobs: jobs, knownCount } = splitNewJobs(uniqueJobs);

    saveDiscoveredJobs(jobs);

    saveJobsToState(jobs);

    console.log(
      `Parsed jobs: ${parsedJobs.length}`,
    );

    console.log(
      `Unique jobs: ${uniqueJobs.length}`,
    );

    console.log(
      `Skipped (already emailed or already in progress): ${knownCount}`,
    );

    console.log(
      `New jobs persisted to job-state.json: ${jobs.length}`,
    );

    console.log(
      `Structured jobs saved to:\n${DISCOVERED_JOBS_PATH}`,
    );
  } catch (error) {
    console.error("Job discovery failed:");
    console.error(error.message);
    process.exitCode = 1;
  }
}

main();
