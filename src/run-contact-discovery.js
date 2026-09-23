const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const {
  addContactId,
  deduplicateContacts,
} = require("./contact-identity");

const {
  getState,
  upsertContact,
} = require("./job-state");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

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
  "contact-discovery.md"
);

const OUTPUT_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "contacts.json"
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

function extractJsonArray(text) {
  const cleanedText = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start =
    cleanedText.indexOf("[");

  const end =
    cleanedText.lastIndexOf("]");

  if (
    start === -1 ||
    end === -1 ||
    end <= start
  ) {
    throw new Error(
      "No JSON array found in Hermes response"
    );
  }

  return JSON.parse(
    cleanedText.slice(
      start,
      end + 1
    )
  );
}

function buildPrompt({
  job,
  candidateProfile,
  instructions,
}) {
  return `
${instructions}

---

## Candidate Profile

${JSON.stringify(
  candidateProfile,
  null,
  2
)}

---

## Job

${JSON.stringify(
  job,
  null,
  2
)}

---

Find suitable publicly verifiable professional contacts
for this specific job.

Return ONLY the JSON array requested by the instructions.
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

      const child =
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

      child.stdout.on(
        "data",
        (data) => {
          stdout +=
            data.toString();
        }
      );

      child.stderr.on(
        "data",
        (data) => {
          stderr +=
            data.toString();
        }
      );

      child.on(
        "error",
        reject
      );

      child.on(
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
      `contacts-${jobId}.txt`
    );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );
}

async function main() {
  try {
    const state =
      getState();

    const candidateProfile =
      readJson(
        PROFILE_PATH
      );

    const instructions =
      readFile(
        PROMPT_PATH
      );

    const jobs =
      state.jobs || [];

    console.log(
      `Jobs available for contact discovery: ${jobs.length}`
    );

    if (jobs.length === 0) {
      console.log(
        "No jobs available."
      );

      return;
    }

    const allContacts = [];

    for (
      const [index, job]
      of jobs.entries()
    ) {
      console.log(
        `\n[${index + 1}/${jobs.length}] ${job.title} — ${job.company}`
      );

      try {
        const prompt =
          buildPrompt({
            job,
            candidateProfile,
            instructions,
          });

        const response =
          await runHermes(
            prompt
          );

        saveRawResponse(
          job.id,
          response
        );

        const contacts =
          extractJsonArray(
            response
          );

        const normalizedContacts =
          contacts.map(
            (contact) =>
              addContactId({
                ...contact,
                job_id: job.id,
                company:
                  contact.company ||
                  job.company,
              })
          );

        allContacts.push(
          ...normalizedContacts
        );

        console.log(
          `Contacts found: ${normalizedContacts.length}`
        );

        for (
          const contact
          of normalizedContacts
        ) {
          upsertContact(
            contact
          );
        }
      } catch (error) {
        console.error(
          `Contact discovery failed for ${job.id}:`
        );

        console.error(
          error.message
        );
      }
    }

    const uniqueContacts =
      deduplicateContacts(
        allContacts
      );

    fs.writeFileSync(
      OUTPUT_PATH,
      JSON.stringify(
        uniqueContacts,
        null,
        2
      ),
      "utf8"
    );

    console.log(
      `\nUnique contacts: ${uniqueContacts.length}`
    );

    console.log(
      `Contacts saved to:\n${OUTPUT_PATH}`
    );
  } catch (error) {
    console.error(
      "\nContact discovery failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();