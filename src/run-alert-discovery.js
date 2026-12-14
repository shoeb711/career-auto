/*
 * Job-alert discovery.
 *
 * Reads job-alert emails (LinkedIn, Indeed, Bayt, GulfTalent, Naukrigulf)
 * that the primary Gmail forwards to the secondary Gmail, turns them into
 * jobs, looks up each job's full posting with Hermes, and writes the new
 * jobs to data/alert-jobs.json for the validation step.
 *
 * This step never fails the pipeline: any error is logged and the run
 * continues with the other steps.
 */
const fs = require("fs");
const path = require("path");

const { parseAlertEmail, ALERT_SENDERS } = require("./alert-parser");
const { usesAppPassword, fetchAlertEmailsImap } = require("./mail-imap");
const { createJobId } = require("./job-identity");
const { createJobHistory, titleKey: jobTitleKey } = require("./job-history");
const { getState, saveState, updateJobs } = require("./job-state");
const {
  isGccLocation,
  isDealBreakerTitle,
  TARGET_ROLE_TERMS,
} = require("./validate-jobs");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");
const OUTPUT_PATH = path.join(JOB_AGENT_DIR, "data", "alert-jobs.json");
const PROMPT_PATH = path.join(JOB_AGENT_DIR, "prompts", "job-enrichment.md");
const RAW_DIR = path.join(JOB_AGENT_DIR, "data", "raw");

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 72 * 60 * 60 * 1000;

function numberFromEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

const LOOKBACK_DAYS = numberFromEnv("ALERT_LOOKBACK_DAYS", 3);
const MAX_ENRICH = numberFromEnv("MAX_ALERT_JOBS_PER_RUN", 10);

const { pastDeadline } = require("./run-budget");

function normalize(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function writeOutput(jobs) {
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(jobs, null, 2), "utf8");
}

// ---------------------------------------------------------------- Gmail ---

function decodeBody(data) {
  return Buffer.from(
    String(data || "").replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
}

function findHtml(part) {
  if (!part) {
    return "";
  }

  if (part.mimeType === "text/html" && part.body?.data) {
    return decodeBody(part.body.data);
  }

  for (const child of part.parts || []) {
    const html = findHtml(child);

    if (html) {
      return html;
    }
  }

  return "";
}

function header(message, name) {
  return (
    (message.payload?.headers || []).find(
      (h) => h.name.toLowerCase() === name.toLowerCase(),
    )?.value || ""
  );
}

async function fetchAlertEmails(gmail, processedIds) {
  const query = `from:(${Object.keys(ALERT_SENDERS).join(
    " OR ",
  )}) newer_than:${LOOKBACK_DAYS}d`;

  const ids = [];
  let pageToken;

  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      q: query,
      maxResults: 100,
      pageToken,
    });

    ids.push(...(res.data.messages || []).map((m) => m.id));
    pageToken = res.data.nextPageToken;
  } while (pageToken && ids.length < 300);

  const emails = [];

  for (const id of ids.filter((messageId) => !processedIds.has(messageId))) {
    const res = await gmail.users.messages.get({
      userId: "me",
      id,
      format: "full",
    });

    emails.push({
      id,
      from: header(res.data, "From"),
      subject: header(res.data, "Subject"),
      date: new Date(Number(res.data.internalDate)).toISOString(),
      html: findHtml(res.data.payload),
    });
  }

  return emails;
}

// -------------------------------------------------------------- Filters ---

function looksRelevant(job) {
  const title = normalize(job.title);

  return (
    !isDealBreakerTitle(job.title) &&
    TARGET_ROLE_TERMS.some((term) => title.includes(term))
  );
}

function isRecent(job, now) {
  const posted = new Date(job.posted_date).getTime();
  // posted_date is a date (no time): allow the whole day.
  return !Number.isNaN(posted) && now - posted <= WINDOW_MS + DAY_MS;
}

// ------------------------------------------------------------ Enrichment ---

function extractJsonObject(text) {
  const cleaned = String(text).replace(/```json/gi, "").replace(/```/g, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end <= start) {
    throw new Error("No JSON object in Hermes response");
  }

  return JSON.parse(cleaned.slice(start, end + 1));
}

async function enrichJob(job, instructions) {
  // Loaded lazily so a missing Hermes install only affects enrichment.
  const { invokeHermes } = require("./hermes-runtime");

  const prompt = `${instructions}

---

## Job from the alert email

${JSON.stringify(
    {
      title: job.title,
      company: job.company,
      location: job.location,
      alert_link: job.job_url,
      alert_source: job.source,
    },
    null,
    2,
  )}

Find the full posting for this exact job and return ONLY the JSON object.
`;

  const response = await invokeHermes(prompt, { cwd: JOB_AGENT_DIR });

  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.writeFileSync(path.join(RAW_DIR, `enrich-${job.id}.txt`), response, "utf8");

  return extractJsonObject(response);
}

function applyEnrichment(job, details) {
  if (!details || details.found !== true) {
    return { ...job, enrichment_status: "not_found" };
  }

  return {
    ...job,
    description: String(details.description || "").slice(0, 3000),
    skills: Array.isArray(details.skills) ? details.skills : [],
    employment_type: details.employment_type || null,
    experience_required: details.experience_required || job.experience_required,
    work_mode: details.work_mode || job.work_mode,
    location: job.location || details.location || "",
    alert_url: job.job_url,
    job_url: details.job_url || job.job_url,
    is_open: details.is_open !== false,
    enrichment_status: "found",
  };
}

// ------------------------------------------------------------------ Main ---

async function main() {
  // Start clean so a stale file from an earlier run is never re-used.
  writeOutput([]);

  // App Password (IMAP) when GMAIL_APP_PASSWORD is set, otherwise the
  // Gmail API login (credentials/gmail-token.json).
  const viaImap = usesAppPassword();
  let gmail;

  if (!viaImap) {
    try {
      gmail = require("./gmail-client").getGmailClient();
    } catch (error) {
      console.warn(`Skipping job alerts - Gmail client unavailable: ${error.message}`);
      return;
    }
  }

  console.log(`Reading job alerts via ${viaImap ? "IMAP (app password)" : "Gmail API"}`);

  const state = getState();
  const processed = state.processed_alert_emails || [];
  const processedIds = new Set(processed.map((item) => item.id));

  let emails;

  try {
    emails = viaImap
      ? await fetchAlertEmailsImap(Object.keys(ALERT_SENDERS), LOOKBACK_DAYS, processedIds)
      : await fetchAlertEmails(gmail, processedIds);
  } catch (error) {
    const hint = viaImap
      ? /auth|login|credential/i.test(error.message + (error.responseText || ""))
        ? " (check the GMAIL_APP_PASSWORD secret and that IMAP is enabled in Gmail settings)"
        : ""
      : /insufficient|scope|403/i.test(error.message)
        ? " (the Gmail token may be missing the gmail.readonly permission - re-run authorize-gmail.js)"
        : /invalid_grant/.test(error.message)
          ? " (the Gmail API login has expired - set the GMAIL_APP_PASSWORD secret to use an app password instead)"
          : "";

    console.warn(
      `Skipping job alerts - could not read Gmail${hint}: ${error.message}` +
        (error.responseText ? ` (${error.responseText})` : ""),
    );
    return;
  }

  console.log(`New alert emails: ${emails.length}`);

  const now = Date.now();
  // A job is skipped only if someone was already emailed about it (or it is
  // already in the outreach flow); jobs seen before but never emailed are
  // checked again.
  const history = createJobHistory(state);
  let skippedKnown = 0;

  const candidates = [];
  const seen = new Set();
  let parsed = 0;
  let filtered = 0;

  for (const email of emails) {
    email.jobs = [];

    for (const job of parseAlertEmail(email)) {
      parsed += 1;

      let withId = { ...job, id: createJobId(job) };
      const titleKey = jobTitleKey(job);

      if (seen.has(titleKey)) {
        continue; // same job from another alert in this run
      }

      seen.add(titleKey);

      const decision = history.decide(withId);

      if (decision.action === "skip") {
        skippedKnown += 1;
        continue;
      }

      if (decision.action === "recheck") {
        // Keep the stored record's id so it is updated, not duplicated.
        withId = { ...withId, id: decision.existing.id, rechecked: true };
      }

      if (
        !looksRelevant(job) ||
        !isGccLocation(job.location, job.work_mode) ||
        !isRecent(job, now)
      ) {
        filtered += 1;
        continue;
      }

      candidates.push(withId);
      email.jobs.push(withId.id);
    }
  }

  console.log(`Jobs in alerts: ${parsed}`);
  console.log(`Skipped (already emailed or already in progress): ${skippedKnown}`);
  console.log(`Skipped (not a target role / not GCC / older than 72h): ${filtered}`);
  console.log(`New candidate jobs: ${candidates.length}`);

  // Newest first; enrich up to MAX_ENRICH per run, the rest wait.
  candidates.sort((a, b) => String(b.posted_date).localeCompare(String(a.posted_date)));

  const toEnrich = candidates.slice(0, MAX_ENRICH);
  const deferred = new Set(candidates.slice(MAX_ENRICH).map((job) => job.id));
  const instructions = fs.readFileSync(PROMPT_PATH, "utf8");
  const output = [];

  for (const [index, job] of toEnrich.entries()) {
    // Out of time: the rest wait (their emails stay unprocessed for next run).
    if (pastDeadline(3 * 60 * 1000)) {
      toEnrich.slice(index).forEach((rest) => deferred.add(rest.id));
      console.log("\nTime budget nearly used up - the remaining alert jobs wait for the next run.");
      break;
    }

    console.log(`\n[${index + 1}/${toEnrich.length}] ${job.title} — ${job.company}`);

    let enriched;

    try {
      enriched = applyEnrichment(job, await enrichJob(job, instructions));
    } catch (error) {
      console.warn(`Enrichment failed: ${error.message}`);
      enriched = { ...job, enrichment_status: "failed" };
    }

    console.log(`Full posting: ${enriched.enrichment_status}`);

    if (enriched.is_open === false) {
      console.log("Posting is closed - skipped.");
      continue;
    }

    output.push(enriched);
  }

  writeOutput(output);

  if (output.length) {
    updateJobs(output.map((job) => ({ ...job, status: "discovered", discovered_at: new Date().toISOString() })));
  }

  // Mark emails as processed unless some of their jobs were deferred to
  // the next run because of the per-run limit.
  const fresh = getState();
  const processedNow = emails
    .filter((email) => !email.jobs.some((id) => deferred.has(id)))
    .map((email) => ({ id: email.id, processed_at: new Date().toISOString() }));

  saveState({
    ...fresh,
    processed_alert_emails: [...(fresh.processed_alert_emails || []), ...processedNow].slice(-2000),
  });

  console.log(`\nAlert jobs passed to validation: ${output.length}`);

  if (deferred.size) {
    console.log(`Deferred to next run (limit ${MAX_ENRICH}): ${deferred.size}`);
  }
}

const done = main().catch((error) => {
  // Never break the pipeline because of alerts.
  console.warn(`Job alert discovery skipped: ${error.message}`);
});

module.exports = { done };
