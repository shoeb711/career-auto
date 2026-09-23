const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

const HERMES_DIR =
  path.resolve(
    JOB_AGENT_DIR,
    "..",
    "hermes-agent"
  );

const PROFILE_PATH =
  path.join(
    JOB_AGENT_DIR,
    "data",
    "candidate-profile.json"
  );

const PROMPT_PATH =
  path.join(
    JOB_AGENT_DIR,
    "prompts",
    "referral-outreach.md"
  );

const OUTPUT_PATH =
  path.join(
    JOB_AGENT_DIR,
    "data",
    "outreach-drafts.json"
  );

const RAW_DIR =
  path.join(
    JOB_AGENT_DIR,
    "data",
    "raw"
  );

const {
  getState,
  upsertOutreach,
} = require("./job-state");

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
  const cleanedText =
    text
      .replace(
        /```json/gi,
        ""
      )
      .replace(
        /```/g,
        ""
      )
      .trim();

  const start =
    cleanedText.indexOf(
      "{"
    );

  const end =
    cleanedText.lastIndexOf(
      "}"
    );

  if (
    start === -1 ||
    end === -1 ||
    end <= start
  ) {
    throw new Error(
      `No JSON object found in Hermes response.\n\nResponse preview:\n${cleanedText.slice(
        0,
        1000
      )}`
    );
  }

  const jsonText =
    cleanedText.slice(
      start,
      end + 1
    );

  try {
    const parsed =
      JSON.parse(
        jsonText
      );

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new Error(
        "Parsed value is not a JSON object"
      );
    }

    return parsed;
  } catch (error) {
    throw new Error(
      `Failed to parse Hermes outreach JSON: ${error.message}\n\nJSON preview:\n${jsonText.slice(
        0,
        1000
      )}`
    );
  }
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
  contactId,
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
      `outreach-${jobId}-${contactId}.txt`
    );

  fs.writeFileSync(
    filePath,
    response,
    "utf8"
  );
}

function buildPrompt({
  instructions,
  candidateProfile,
  job,
  contact,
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

## Contact

${JSON.stringify(
  contact,
  null,
  2
)}

---

Generate the referral outreach email.

Return ONLY the JSON object requested by the instructions.
`;
}

function createOutreachId(
  jobId,
  contactId
) {
  return `${jobId}:${contactId}`;
}

function hasUsableContactMethod(
  contact
) {
  return Boolean(
    contact.email ||
    contact.linkedin_url
  );
}

async function main() {
  try {
    const state =
      getState();

    const jobs =
      state.jobs || [];

    const contacts =
      state.contacts || [];

    const candidateProfile =
      readJson(
        PROFILE_PATH
      );

    const instructions =
      readFile(
        PROMPT_PATH
      );

    const validatedContacts =
      contacts.filter(
        (contact) =>
          contact.status ===
            "validated" &&
          hasUsableContactMethod(
            contact
          )
      );

    console.log(
      `Jobs available: ${jobs.length}`
    );

    console.log(
      `Validated contacts available: ${validatedContacts.length}`
    );

    if (
      jobs.length === 0
    ) {
      console.log(
        "No jobs available."
      );

      return;
    }

    if (
      validatedContacts.length === 0
    ) {
      console.log(
        "No validated contacts available."
      );

      return;
    }

    const drafts = [];

    for (
      const job of jobs
    ) {
      const jobContacts =
        validatedContacts.filter(
          (contact) =>
            contact.job_id ===
            job.id
        );

      if (
        jobContacts.length ===
        0
      ) {
        console.log(
          `\nNo validated contacts for: ${job.title} — ${job.company}`
        );

        continue;
      }

      console.log(
        `\n${job.title} — ${job.company}`
      );

      for (
        const contact
        of jobContacts
      ) {
        const outreachId =
          createOutreachId(
            job.id,
            contact.id
          );

        /*
         * Avoid regenerating an outreach draft
         * that already exists in persistent state.
         */
        const existing =
          (state.outreach || []).find(
            (item) =>
              item.id ===
              outreachId
          );

        if (
          existing &&
          (
            existing.status ===
              "draft" ||
            existing.status ===
              "approved" ||
            existing.status ===
              "sent"
          )
        ) {
          console.log(
            `Skipping existing outreach: ${contact.name}`
          );

          continue;
        }

        console.log(
          `Generating outreach → ${contact.name}`
        );

        try {
          const prompt =
            buildPrompt({
              instructions,
              candidateProfile,
              job,
              contact,
            });

          const response =
            await runHermes(
              prompt
            );

          saveRawResponse(
            job.id,
            contact.id,
            response
          );

          const draft =
            extractJsonObject(
              response
            );

          const outreach = {
            ...draft,

            id:
              outreachId,

            job_id:
              job.id,

            contact_id:
              contact.id,

            status:
              draft.status ||
              "draft",

            generated_at:
              new Date().toISOString(),
          };

          drafts.push(
            outreach
          );

          upsertOutreach(
            outreach
          );

          console.log(
            `Status: ${outreach.status}`
          );
        } catch (error) {
          console.error(
            `Outreach generation failed for ${contact.name}: ${error.message}`
          );
        }
      }
    }

    fs.writeFileSync(
      OUTPUT_PATH,
      JSON.stringify(
        drafts,
        null,
        2
      ),
      "utf8"
    );

    console.log(
      `\nNew outreach drafts generated: ${drafts.length}`
    );

    console.log(
      `Saved to:\n${OUTPUT_PATH}`
    );

    console.log(
      "Persistent outreach state updated in job-state.json"
    );
  } catch (error) {
    console.error(
      "\nOutreach generation failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();