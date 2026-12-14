const fs = require("fs");
const path = require("path");

// Text in, JSON out: a direct AI call (Gemini, then Groq, then Hermes).
const { invokeAI: invokeHermes } = require("./ai-direct");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const PROFILE_PATH = path.join(JOB_AGENT_DIR, "data", "candidate-profile.json");

const PROMPT_PATH = path.join(JOB_AGENT_DIR, "prompts", "referral-outreach.md");

const OUTPUT_PATH = path.join(JOB_AGENT_DIR, "data", "outreach-drafts.json");

const RAW_DIR = path.join(JOB_AGENT_DIR, "data", "raw");

const { getState, upsertOutreach } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { buildSignatureBlock } = require("./candidate-signature");

// Trailing lines that look like contact details (email / phone), e.g. when
// the model adds its own contact line under the name.
const CONTACT_LINE_PATTERN = /@|\+?\d[\d\s()-]{7,}\d/;

function readFile(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function readJson(filePath) {
  return JSON.parse(readFile(filePath));
}

function extractJsonObject(text) {
  const cleanedText = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleanedText.indexOf("{");

  const end = cleanedText.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error(
      `No JSON object found in Hermes response.\n\nResponse preview:\n${cleanedText.slice(
        0,
        1000,
      )}`,
    );
  }

  const jsonText = cleanedText.slice(start, end + 1);

  try {
    const parsed = JSON.parse(jsonText);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Parsed value is not a JSON object");
    }

    return parsed;
  } catch (error) {
    throw new Error(
      `Failed to parse Hermes outreach JSON: ${error.message}\n\nJSON preview:\n${jsonText.slice(
        0,
        1000,
      )}`,
    );
  }
}

function runHermes(prompt) {
  return invokeHermes(prompt, {
    cwd: JOB_AGENT_DIR,
    fast: true,
  });
}

const { pastDeadline } = require("./run-budget");

// Drafting always runs, but never so long that the email step misses the
// job timeout: stop 10 minutes after the time budget, the rest wait.
function outOfTime() {
  return pastDeadline(-10 * 60 * 1000);
}

function saveRawResponse(jobId, contactId, response) {
  fs.mkdirSync(RAW_DIR, {
    recursive: true,
  });

  const filePath = path.join(RAW_DIR, `outreach-${jobId}-${contactId}.txt`);

  fs.writeFileSync(filePath, response, "utf8");
}

function buildPrompt({ instructions, candidateProfile, job, contact }) {
  return `
${instructions}

---

## Candidate Profile

${JSON.stringify(candidateProfile, null, 2)}

---

## Job

${JSON.stringify(job, null, 2)}

---

## Contact

${JSON.stringify(contact, null, 2)}

---

## Resume Attachment

A resume PDF WILL be attached to this email by the sending system.

---

Generate the referral outreach email.

Return ONLY the JSON object requested by the instructions.
`;
}

function createOutreachId(jobId, contactId) {
  return `${jobId}:${contactId}`;
}

function hasUsableContactMethod(contact) {
  return Boolean(contact.email || contact.linkedin_url);
}

const CLOSING_LINE_PATTERN =
  /^(thank you(?: for (?:your )?(?:time|consideration|considering)(?: and (?:your )?(?:time|consideration))?)?|thanks(?: for (?:your )?(?:time|consideration|considering))?|best(?: regards)?|regards|warm regards|kind regards|sincerely|cheers)\s*[,.]?\s*$/i;

/**
 * Strip any LLM-generated closing/signature and append a deterministic one.
 * Ensures every email ends with:
 *   Thank you,
 *   Shoeb Shaikh
 *   <primary email> | <UAE number>
 */
function ensureCandidateSignature(body, candidateName, profile) {
  if (!body || typeof body !== "string") {
    return body;
  }

  const name = String(candidateName || "").trim();

  if (!name) {
    return body;
  }

  const lines = body.replace(/\r\n/g, "\n").trimEnd().split("\n");

  // Remove trailing blank lines and any closing + name / placeholder signature.
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }

  // Remove contact-detail lines the model may have added after the name.
  while (
    lines.length > 0 &&
    CONTACT_LINE_PATTERN.test(lines[lines.length - 1].trim())
  ) {
    lines.pop();

    while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
      lines.pop();
    }
  }

  if (lines.length > 0) {
    const last = lines[lines.length - 1].trim();

    // Drop trailing name / placeholder / contact-looking signature line
    if (
      /^candidate$/i.test(last) ||
      last.toLowerCase() === name.toLowerCase() ||
      // single-token or short "First Last" style leftover after a closing
      (/^[A-Za-z][A-Za-z.'\-]*(?:\s+[A-Za-z][A-Za-z.'\-]*){0,3}$/.test(last) &&
        lines.length >= 2 &&
        CLOSING_LINE_PATTERN.test(lines[lines.length - 2].trim()))
    ) {
      lines.pop();
    }
  }

  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }

  // Remove one or more trailing closing lines (e.g. "Best regards" and
  // "Thank you for your time." stacked above the signature).
  while (
    lines.length > 0 &&
    CLOSING_LINE_PATTERN.test(lines[lines.length - 1].trim())
  ) {
    lines.pop();

    while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
      lines.pop();
    }
  }

  const core = lines.join("\n").trimEnd();

  return `${core}\n\n${buildSignatureBlock(profile)}`;
}

async function main() {
  try {
    const state = getState();

    const storedJobs = state.jobs || [];
    const jobs = storedJobs.filter(isJobEligibleForOutreach);

    const contacts = state.contacts || [];

    const candidateProfile = readJson(PROFILE_PATH);

    const instructions = readFile(PROMPT_PATH);

    const validatedContacts = contacts.filter(
      (contact) =>
        contact.status === "validated" && hasUsableContactMethod(contact),
    );

    console.log(`Stored jobs: ${storedJobs.length}`);
    console.log(`Relevant GCC jobs available: ${jobs.length}`);

    console.log(`Validated contacts available: ${validatedContacts.length}`);

    if (jobs.length === 0) {
      console.log("No jobs available.");

      return;
    }

    if (validatedContacts.length === 0) {
      console.log("No validated contacts available.");

      return;
    }

    const drafts = [];

    for (const job of jobs) {
      if (outOfTime()) {
        console.log("\nOut of time - the remaining drafts are written next run.");
        break;
      }

      const jobContacts = validatedContacts.filter(
        (contact) => contact.job_id === job.id,
      );

      if (jobContacts.length === 0) {
        console.log(
          `\nNo validated contacts for: ${job.title} — ${job.company}`,
        );

        continue;
      }

      console.log(`\n${job.title} — ${job.company}`);

      for (const contact of jobContacts) {
        if (outOfTime()) break;

        const outreachId = createOutreachId(job.id, contact.id);

        const existing = (state.outreach || []).find(
          (item) => item.id === outreachId,
        );
        const contactHasEmail = Boolean(String(contact.email || "").trim());

        if (
          existing &&
          (existing.status === "draft" ||
            existing.status === "approved" ||
            existing.status === "sent")
        ) {
          console.log(`Skipping existing outreach: ${contact.name}`);

          continue;
        }

        if (
          existing?.status === "blocked_no_verified_email" &&
          !contactHasEmail
        ) {
          console.log(
            `Skipping contact without an email address: ${contact.name}`,
          );

          continue;
        }

        console.log(`Generating outreach → ${contact.name}`);

        try {
          const prompt = buildPrompt({
            instructions,
            candidateProfile,
            job,
            contact,
          });

          const response = await runHermes(prompt);

          saveRawResponse(job.id, contact.id, response);

          const draft = extractJsonObject(response);

          const candidateName =
            candidateProfile.name || "Shoeb Shaikh";

          const bodyWithSignature =
            draft.status === "blocked_no_verified_email"
              ? draft.body
              : ensureCandidateSignature(
                  draft.body,
                  candidateName,
                  candidateProfile,
                );

          const outreach = {
            ...draft,

            body: bodyWithSignature,

            id: outreachId,

            job_id: job.id,

            contact_id: contact.id,

            status: draft.status || "draft",

            generated_at: new Date().toISOString(),
          };

          drafts.push(outreach);

          upsertOutreach(outreach);

          console.log(`Status: ${outreach.status}`);
        } catch (error) {
          console.error(
            `Outreach generation failed for ${contact.name}: ${error.message}`,
          );
        }
      }
    }

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(drafts, null, 2), "utf8");

    console.log(`\nNew outreach drafts generated: ${drafts.length}`);

    console.log(`Saved to:\n${OUTPUT_PATH}`);

    console.log("Persistent outreach state updated in job-state.json");
  } catch (error) {
    console.error("\nOutreach generation failed:");

    console.error(error.message);

    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  ensureCandidateSignature,
};
