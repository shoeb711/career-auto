const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

const HERMES_DIR = path.resolve(
  JOB_AGENT_DIR,
  "..",
  "hermes-agent"
);

const INPUT_FILE =
  process.argv[2] || "discovered-jobs.json";

const JOBS_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  INPUT_FILE
);

const PROMPT_PATH = path.join(
  JOB_AGENT_DIR,
  "prompts",
  "date-verification.md"
);

const OUTPUT_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "date-verified-jobs.json"
);

const RAW_DIR = path.join(
  JOB_AGENT_DIR,
  "data",
  "raw"
);

function readJson(filePath) {
  return JSON.parse(
    fs.readFileSync(
      filePath,
      "utf8"
    )
  );
}

function readFile(filePath) {
  return fs.readFileSync(
    filePath,
    "utf8"
  );
}

function extractJsonObject(text) {
  const start =
    text.indexOf("{");

  const end =
    text.lastIndexOf("}");

  if (
    start === -1 ||
    end === -1 ||
    end <= start
  ) {
    throw new Error(
      "No JSON object found in Hermes response"
    );
  }

  const jsonText =
    text.slice(
      start,
      end + 1
    );

  return JSON.parse(
    jsonText
  );
}

function buildPrompt(
  job,
  instructions
) {
  const currentTime =
    new Date();

  const windowStart =
    new Date(
      currentTime.getTime() -
        72 * 60 * 60 * 1000
    );

  return `
${instructions}

---

## Runtime Context

CURRENT_TIME:
${currentTime.toISOString()}

WINDOW_START:
${windowStart.toISOString()}

WINDOW_END:
${currentTime.toISOString()}

---

## Job To Verify

${JSON.stringify(
  job,
  null,
  2
)}

---

Determine whether the original posting date
for this exact job can be verified.

Return ONLY the JSON object specified
by the verification instructions.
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
  jobId,
  response
) {
  fs.mkdirSync(
    RAW_DIR,
    {
      recursive: true,
    }
  );

  const filePath =
    path.join(
      RAW_DIR,
      `date-${jobId}.txt`
    );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );
}

async function verifyJobs(
  jobs,
  instructions
) {
  const results = [];

  for (
    const [
      index,
      job,
    ] of jobs.entries()
  ) {
    console.log(
      `\n[${index + 1}/${jobs.length}] ${job.title} — ${job.company}`
    );

    try {
      const prompt =
        buildPrompt(
          job,
          instructions
        );

      const response =
        await runHermes(
          prompt
        );

      saveRawResponse(
        job.id,
        response
      );

      const verification =
        extractJsonObject(
          response
        );

      results.push({
        ...job,
        ...verification,
        id: job.id,
        job_url:
          job.job_url,
      });

      console.log(
        verification.date_found
          ? `Date verified: ${verification.posted_date}`
          : "Date could not be verified."
      );
    } catch (error) {
      console.error(
        `Date verification failed for ${job.id}:`
      );

      console.error(
        error.message
      );

      results.push({
        ...job,
        date_found: false,
        posted_date: null,
        posted_time: null,
        posted_at: null,
        posting_date_verified: false,
        posting_time_verified: false,
        source_url: null,
        source: null,
        evidence: null,
      });
    }
  }

  return results;
}

async function main() {
  try {
    const jobs =
      readJson(
        JOBS_PATH
      );

    if (!Array.isArray(jobs)) {
      throw new Error(
        "discovered-jobs.json must contain an array"
      );
    }

    const instructions =
      readFile(
        PROMPT_PATH
      );

    console.log(
      `Jobs to verify: ${jobs.length}`
    );

    const results =
      await verifyJobs(
        jobs,
        instructions
      );

    fs.writeFileSync(
      OUTPUT_PATH,
      JSON.stringify(
        results,
        null,
        2
      ),
      "utf8"
    );

    const verified =
      results.filter(
        (job) =>
          job.posting_date_verified
      );

    console.log(
      `\nVerified dates: ${verified.length}/${results.length}`
    );

    console.log(
      `Date-verified jobs saved to:\n${OUTPUT_PATH}`
    );
  } catch (error) {
    console.error(
      "\nDate verification failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();