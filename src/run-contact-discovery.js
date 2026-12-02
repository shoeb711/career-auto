const fs = require("fs");
const path = require("path");

const { invokeHermes } = require("./hermes-runtime");

const { addContactId, deduplicateContacts } = require("./contact-identity");

const { getState, upsertContact, updateJobs } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const PROFILE_PATH = path.join(JOB_AGENT_DIR, "data", "candidate-profile.json");

const PROMPT_PATH = path.join(JOB_AGENT_DIR, "prompts", "contact-discovery.md");

const OUTPUT_PATH = path.join(JOB_AGENT_DIR, "data", "contacts.json");

const RAW_DIR = path.join(JOB_AGENT_DIR, "data", "raw");

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function readJson(filePath) {
  return JSON.parse(readFile(filePath));
}

function extractJsonArray(text) {
  const cleanedText = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleanedText.indexOf("[");

  const end = cleanedText.lastIndexOf("]");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON array found in Hermes response");
  }

  return JSON.parse(cleanedText.slice(start, end + 1));
}

function buildPrompt({ job, candidateProfile, instructions }) {
  return `
${instructions}

---

## Candidate Profile

${JSON.stringify(candidateProfile, null, 2)}

---

## Job

${JSON.stringify(job, null, 2)}

---

Find suitable publicly verifiable professional contacts
for this specific job.

Return ONLY the JSON array requested by the instructions.
`;
}

function runHermes(prompt) {
  return invokeHermes(prompt, {
    cwd: JOB_AGENT_DIR,
  });
}

function saveRawResponse(jobId, response) {
  fs.mkdirSync(RAW_DIR, {
    recursive: true,
  });

  const filePath = path.join(RAW_DIR, `contacts-${jobId}.txt`);

  fs.writeFileSync(filePath, response, "utf8");
}

async function main() {
  try {
    const state = getState();

    const candidateProfile = readJson(PROFILE_PATH);

    const instructions = readFile(PROMPT_PATH);

    const storedJobs = state.jobs || [];
    // Only relevant GCC jobs, and only once per job. Previously every stored
    // job was re-processed every run, which burned Actions minutes and
    // created duplicate contacts.
    const eligibleJobs = storedJobs.filter(isJobEligibleForOutreach);
    const jobs = eligibleJobs.filter((job) => !job.contacts_discovered_at);

    console.log(`Stored jobs: ${storedJobs.length}`);
    console.log(`Relevant GCC jobs: ${eligibleJobs.length}`);
    console.log(`Jobs needing contact discovery: ${jobs.length}`);

    if (jobs.length === 0) {
      console.log("No jobs available.");

      return;
    }

    const allContacts = [];

    for (const [index, job] of jobs.entries()) {
      console.log(
        `\n[${index + 1}/${jobs.length}] ${job.title} — ${job.company}`,
      );

      try {
        const prompt = buildPrompt({
          job,
          candidateProfile,
          instructions,
        });

        const response = await runHermes(prompt);

        saveRawResponse(job.id, response);

        const contacts = extractJsonArray(response);

        const normalizedContacts = contacts.map((contact) =>
          addContactId({
            ...contact,
            job_id: job.id,
            company: contact.company || job.company,
          }),
        );

        allContacts.push(...normalizedContacts);

        console.log(`Contacts found: ${normalizedContacts.length}`);

        for (const contact of normalizedContacts) {
          upsertContact(contact);
        }

        updateJobs([
          {
            id: job.id,
            contacts_discovered_at: new Date().toISOString(),
            contacts_found: normalizedContacts.length,
          },
        ]);
      } catch (error) {
        console.error(`Contact discovery failed for ${job.id}:`);

        console.error(error.message);
      }
    }

    const uniqueContacts = deduplicateContacts(allContacts);

    fs.writeFileSync(
      OUTPUT_PATH,
      JSON.stringify(uniqueContacts, null, 2),
      "utf8",
    );

    console.log(`\nUnique contacts: ${uniqueContacts.length}`);

    console.log(`Contacts saved to:\n${OUTPUT_PATH}`);
  } catch (error) {
    console.error("\nContact discovery failed:");

    console.error(error.message);

    process.exitCode = 1;
  }
}

main();
