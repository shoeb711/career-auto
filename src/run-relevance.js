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

const JOBS_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "validated-jobs.json"
);

const PROFILE_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "candidate-profile.json"
);

const PROMPT_PATH = path.join(
  JOB_AGENT_DIR,
  "prompts",
  "job-relevance.md"
);

const OUTPUT_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "relevant-jobs.json"
);

const RAW_DIR = path.join(
  JOB_AGENT_DIR,
  "data",
  "raw"
);

function readFile(filePath) {
  return fs.readFileSync(
    filePath,
    "utf8"
  );
}

function readJson(filePath) {
  return JSON.parse(
    readFile(filePath)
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

  return JSON.parse(jsonText);
}

function buildPrompt(
  job,
  candidateProfile,
  instructions
) {
  return `
${instructions}

---

## Candidate Profile JSON

${JSON.stringify(
  candidateProfile,
  null,
  2
)}

---

## Job JSON

${JSON.stringify(
  job,
  null,
  2
)}

---

Analyze the relevance of this job for this candidate.

Return ONLY the JSON object specified
by the relevance instructions.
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
      `relevance-${jobId}.txt`
    );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );
}

async function analyzeJobs(
  jobs,
  candidateProfile,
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
          candidateProfile,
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

      const relevance =
        extractJsonObject(
          response
        );

      results.push({
        ...job,
        relevance:
          relevance.relevance,
        relevance_confidence:
          relevance.confidence,
        matched_requirements:
          relevance.matched_requirements,
        missing_requirements:
          relevance.missing_requirements,
        experience_assessment:
          relevance.experience_assessment,
        role_assessment:
          relevance.role_assessment,
        technology_assessment:
          relevance.technology_assessment,
        responsibility_assessment:
          relevance.responsibility_assessment,
        relevance_reason:
          relevance.reason,
        status:
          relevance.relevance ===
          "relevant"
            ? "relevant"
            : "not_relevant",
      });

      console.log(
        `Relevance: ${relevance.relevance}`
      );

      console.log(
        `Confidence: ${relevance.confidence}`
      );
    } catch (error) {
      console.error(
        `Relevance analysis failed for ${job.id}:`
      );

      console.error(
        error.message
      );

      results.push({
        ...job,
        relevance:
          "insufficient_information",
        relevance_confidence: 0,
        matched_requirements: [],
        missing_requirements: [],
        experience_assessment: "",
        role_assessment: "",
        technology_assessment: "",
        responsibility_assessment: "",
        relevance_reason:
          "Relevance analysis failed.",
        status:
          "relevance_analysis_failed",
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

    const candidateProfile =
      readJson(
        PROFILE_PATH
      );

    const instructions =
      readFile(
        PROMPT_PATH
      );

    if (!Array.isArray(jobs)) {
      throw new Error(
        "validated-jobs.json must contain an array"
      );
    }

    console.log(
      `Validated jobs to analyze: ${jobs.length}`
    );

    const results =
      await analyzeJobs(
        jobs,
        candidateProfile,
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

    const relevant =
      results.filter(
        (job) =>
          job.relevance ===
          "relevant"
      );

    const notRelevant =
      results.filter(
        (job) =>
          job.relevance ===
          "not_relevant"
      );

    console.log(
      `\nRelevant jobs: ${relevant.length}`
    );

    console.log(
      `Not relevant: ${notRelevant.length}`
    );

    console.log(
      `Results saved to:\n${OUTPUT_PATH}`
    );
  } catch (error) {
    console.error(
      "\nRelevance analysis failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();