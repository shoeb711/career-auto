const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const HERMES_DIR = path.resolve(
  JOB_AGENT_DIR,
  "..",
  "hermes-agent"
);

const JOBS_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "discovered-jobs.json"
);

const PROFILE_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "candidate-profile.json"
);

const PROMPT_PATH = path.join(
  JOB_AGENT_DIR,
  "prompts",
  "resume-tailoring.md"
);

const OUTPUT_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "tailored-resumes.json"
);

const RAW_DIR = path.join(
  JOB_AGENT_DIR,
  "data",
  "raw"
);

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function readJson(filePath) {
  return JSON.parse(readFile(filePath));
}

function extractJsonObject(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error(
      "No JSON object found in Hermes response"
    );
  }

  return JSON.parse(
    text.slice(start, end + 1)
  );
}

function buildPrompt(job, candidateProfile, instructions) {
  return `
${instructions}

---

## Candidate Profile

${JSON.stringify(candidateProfile, null, 2)}

---

## Target Job

${JSON.stringify(job, null, 2)}

---

Tailor the candidate profile for this specific job.

Return ONLY the JSON object requested by the instructions.
`;
}

function runHermes(prompt) {
  return new Promise((resolve, reject) => {
    const hermesPath = path.join(
      HERMES_DIR,
      "hermes"
    );

    const child = spawn(
      "python",
      [
        hermesPath,
        "--oneshot",
        prompt,
      ],
      {
        cwd: HERMES_DIR,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      }
    );

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("error", reject);

    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `Hermes exited with code ${code}\n${stderr}`
          )
        );
        return;
      }

      resolve(stdout.trim());
    });
  });
}

function saveRawResponse(jobId, response) {
  fs.mkdirSync(RAW_DIR, {
    recursive: true,
  });

  const filePath = path.join(
    RAW_DIR,
    `resume-${jobId}.txt`
  );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );
}

async function main() {
  try {
    const jobs = readJson(JOBS_PATH);
    const candidateProfile = readJson(PROFILE_PATH);
    const instructions = readFile(PROMPT_PATH);

    if (!Array.isArray(jobs)) {
      throw new Error(
        "discovered-jobs.json must contain an array"
      );
    }

    const results = [];

    for (const [index, job] of jobs.entries()) {
      console.log(
        `\n[${index + 1}/${jobs.length}] ${job.title} — ${job.company}`
      );

      try {
        const prompt = buildPrompt(
          job,
          candidateProfile,
          instructions
        );

        const response = await runHermes(prompt);

        saveRawResponse(job.id, response);

        const tailoredResume =
          extractJsonObject(response);

        results.push({
          job_id: job.id,
          job_title: job.title,
          company: job.company,
          ...tailoredResume,
        });

        console.log(
          "Resume tailoring completed."
        );
      } catch (error) {
        console.error(
          `Resume tailoring failed for ${job.id}:`
        );

        console.error(error.message);
      }
    }

    fs.writeFileSync(
      OUTPUT_PATH,
      JSON.stringify(results, null, 2),
      "utf8"
    );

    console.log(
      `\nTailored resumes: ${results.length}`
    );

    console.log(
      `Saved to:\n${OUTPUT_PATH}`
    );
  } catch (error) {
    console.error(
      "\nResume tailoring failed:"
    );

    console.error(error.message);

    process.exitCode = 1;
  }
}

main();