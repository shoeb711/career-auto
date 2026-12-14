const fs = require("fs");
const path = require("path");

const { invokeHermes } = require("./hermes-runtime");

const { addContactId, deduplicateContacts } = require("./contact-identity");

const { getState, upsertContact, updateJobs } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { emailedJobIds } = require("./job-history");

// A relevant job that nobody has been emailed about yet gets another contact
// search after RETRY_HOURS, up to MAX_ATTEMPTS searches in total.
const RETRY_HOURS = 48;
const MAX_ATTEMPTS = 3;

const { pastDeadline } = require("./run-budget");

// At most this many jobs get a contact search per run (each search is a
// slow web search); the rest wait for the next run.
const MAX_PER_RUN = (() => {
  const value = Number(process.env.MAX_CONTACT_JOBS_PER_RUN);
  return process.env.MAX_CONTACT_JOBS_PER_RUN && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 6;
})();

// A job whose tailored resume isn't ready yet gets its contacts later, so its
// email never goes out with the standard resume just because the run ran out
// of time before tailoring it.
function waitingForResume(job) {
  try {
    const tailor = require("./resume-tailor");
    if (!tailor.hasChrome()) return false;
    return require("./run-resume-tailoring").awaitingResume(job);
  } catch {
    return false;
  }
}

function needsContactDiscovery(job, contacts, now) {
  if (!job.contacts_discovered_at) {
    return true;
  }

  const attempts = job.contact_discovery_attempts || 1;
  const hoursSince = (now - new Date(job.contacts_discovered_at).getTime()) / 36e5;
  const hasEmailContact = contacts.some(
    (contact) =>
      contact.job_id === job.id &&
      contact.status === "validated" &&
      String(contact.email || "").trim(),
  );

  return !hasEmailContact && attempts < MAX_ATTEMPTS && hoursSince >= RETRY_HOURS;
}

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
    const emailed = emailedJobIds(state);
    const now = Date.now();
    const due = eligibleJobs.filter(
      (job) =>
        !emailed.has(job.id) &&
        needsContactDiscovery(job, state.contacts || [], now),
    );
    const waiting = due.filter(waitingForResume);
    const jobs = due.filter((job) => !waitingForResume(job)).slice(0, MAX_PER_RUN);

    if (waiting.length) {
      console.log(`Waiting for a tailored resume first: ${waiting.length}`);
    }

    console.log(`Stored jobs: ${storedJobs.length}`);
    console.log(`Relevant GCC jobs: ${eligibleJobs.length}`);
    console.log(`Jobs needing contact discovery: ${jobs.length}`);

    if (jobs.length === 0) {
      console.log("No jobs available.");

      return;
    }

    const allContacts = [];

    for (const [index, job] of jobs.entries()) {
      // A contact search can take a few minutes; stop with ~3 minutes left.
      if (pastDeadline(3 * 60 * 1000)) {
        console.log("\nTime budget nearly used up - the remaining contact searches wait for the next run.");
        break;
      }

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
            contact_discovery_attempts: (job.contact_discovery_attempts || 0) + 1,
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
