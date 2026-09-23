const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const { extractJsonArray } = require("./parse-json");

const {
  deduplicateJobs,
} = require("./job-identity");

const {
  upsertJob,
} = require("./job-state");

const JOB_AGENT_DIR = path.resolve(
  __dirname,
  ".."
);

const HERMES_DIR = path.resolve(
  JOB_AGENT_DIR,
  "..",
  "hermes-agent"
);

const PROFILE_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "candidate-profile.json"
);

const PROMPT_PATH = path.join(
  JOB_AGENT_DIR,
  "prompts",
  "job-discovery.md"
);

const RAW_DIR = path.join(
  JOB_AGENT_DIR,
  "data",
  "raw"
);

const DISCOVERED_JOBS_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "discovered-jobs.json"
);

function readFile(filePath) {
  return fs.readFileSync(
    filePath,
    "utf8"
  );
}

function buildPrompt() {
  const candidateProfile =
    readFile(PROFILE_PATH);

  const discoveryPrompt =
    readFile(PROMPT_PATH);

  const currentTime =
    new Date();

  const windowStart =
    new Date(
      currentTime.getTime() -
        72 * 60 * 60 * 1000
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

Return ONLY the JSON array specified by the discovery instructions.
`;
}

function runHermes(prompt) {
  return new Promise(
    (resolve, reject) => {
      const hermesPath =
        path.join(
          HERMES_DIR,
          "hermes"
        );

      const process =
        spawn(
          "python",
          [
            hermesPath,
            "--oneshot",
            prompt,
          ],
          {
            cwd: HERMES_DIR,
            stdio: [
              "ignore",
              "pipe",
              "pipe",
            ],
            shell: false,
          }
        );

      let stdout = "";
      let stderr = "";

      process.stdout.on(
        "data",
        (data) => {
          stdout +=
            data.toString();
        }
      );

      process.stderr.on(
        "data",
        (data) => {
          stderr +=
            data.toString();
        }
      );

      process.on(
        "error",
        reject
      );

      process.on(
        "close",
        (code) => {
          if (code !== 0) {
            reject(
              new Error(
                `Hermes exited with code ${code}\n${stderr}`
              )
            );

            return;
          }

          resolve(
            stdout.trim()
          );
        }
      );
    }
  );
}

function saveRawResponse(
  response
) {
  fs.mkdirSync(
    RAW_DIR,
    {
      recursive: true,
    }
  );

  const timestamp =
    new Date()
      .toISOString()
      .replace(
        /[:.]/g,
        "-"
      );

  const filePath =
    path.join(
      RAW_DIR,
      `discovery-${timestamp}.txt`
    );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );

  return filePath;
}

function saveDiscoveredJobs(
  jobs
) {
  fs.writeFileSync(
    DISCOVERED_JOBS_PATH,
    JSON.stringify(
      jobs,
      null,
      2
    ),
    "utf8"
  );
}

function saveJobsToState(
  jobs
) {
  for (const job of jobs) {
    upsertJob({
      ...job,
      status: "discovered",
    });
  }
}

async function main() {
  try {
    console.log(
      "Starting Hermes job discovery...\n"
    );

    const prompt =
      buildPrompt();

    fs.mkdirSync(
      RAW_DIR,
      {
        recursive: true,
      }
    );

    fs.writeFileSync(
      path.join(
        RAW_DIR,
        "debug-prompt.txt"
      ),
      prompt,
      "utf8"
    );

    const output =
      await runHermes(
        prompt
      );

    const rawFilePath =
      saveRawResponse(
        output
      );

    console.log(
      `Raw Hermes response saved to:\n${rawFilePath}\n`
    );

    const parsedJobs =
      extractJsonArray(
        output
      );

    const jobs =
      deduplicateJobs(
        parsedJobs
      );

    saveDiscoveredJobs(
      jobs
    );

    saveJobsToState(
      jobs
    );

    console.log(
      `Parsed jobs: ${parsedJobs.length}`
    );

    console.log(
      `Unique jobs: ${jobs.length}`
    );

    console.log(
      `Jobs persisted to job-state.json: ${jobs.length}`
    );

    console.log(
      `Structured jobs saved to:\n${DISCOVERED_JOBS_PATH}`
    );
  } catch (error) {
    console.error(
      "Job discovery failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();