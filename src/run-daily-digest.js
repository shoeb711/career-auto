/*
 * Daily Digest (last step of the pipeline).
 *
 * Most contacts the agent finds have a LinkedIn profile but no email it can
 * prove, so the email bot can't reach them. This step sends ONE email a day
 * to the candidate's own inbox with, per job:
 *   - the job link and the tailored resume (attached),
 *   - 2-3 people at the company with their LinkedIn profile links,
 *   - a ready-to-paste LinkedIn connection note for each person,
 *   - a follow-up message to send once they accept.
 * Nothing is sent to the contacts; the candidate decides what to do.
 *
 * Each person and job appears in a digest only once. Dry runs write the
 * digest to data/digest-preview.html instead of sending it. Never fails the
 * pipeline.
 */
const fs = require("fs");
const path = require("path");

const { getState, saveState } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { emailedJobIds } = require("./job-history");

const ROOT = path.resolve(__dirname, "..");
const PREVIEW_PATH = path.join(ROOT, "data", "digest-preview.html");
const PROFILE_PATH = path.join(ROOT, "data", "candidate-profile.json");

const MAX_JOBS = Number(process.env.DIGEST_MAX_JOBS) || 6;
const MAX_PEOPLE_PER_JOB = 3;
const NOTE_LIMIT = 300; // LinkedIn's limit for a connection-request note

// Who to message first for a referral.
const TYPE_ORDER = [
  "hiring_manager",
  "engineering_manager",
  "engineering_management",
  "team_lead",
  "engineering_lead",
  "recruiter",
  "talent_acquisition",
  "relevant_employee",
];
const RECRUITING = new Set(["recruiter", "talent_acquisition"]);

function loadProfile() {
  try {
    return JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function companyKey(value) {
  return normalize(value).replace(/[^a-z0-9]/g, "");
}

/** A person's LinkedIn profile (not a company page) with a real name. */
function isPersonWithProfile(contact) {
  const url = String(contact.linkedin_url || "");
  const name = String(contact.name || "").trim();

  if (!/linkedin\.com\/in\/[^/?#]+/i.test(url)) return false;
  if (!name || name.split(/\s+/).length > 4) return false;
  if (/team|career|recruit|talent|official|channel|hr\b|ats|support|\(|\/|@/i.test(name)) return false;

  return TYPE_ORDER.includes(normalize(contact.contact_type));
}

function profileUrl(url) {
  const match = String(url).match(/linkedin\.com\/in\/[^/?#\s]+/i);
  return match ? `https://www.${match[0].replace(/^www\./i, "")}` : url;
}

function firstName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter((part) => !/^(dr|mr|mrs|ms|eng|prof)\.?$/i.test(part));
  return parts[0] || "there";
}

/** Short connection-request note (LinkedIn allows 300 characters). */
function connectionNote(contact, job, profile) {
  const years = profile.total_experience_years || 5;
  const stack = "React, Next.js and TypeScript";
  const hi = `Hi ${firstName(contact.name)}, I came across the ${job.title} role at ${job.company}.`;
  const me = `I'm a frontend developer in Dubai with ${years} years in ${stack}, available immediately.`;
  const ask = RECRUITING.has(normalize(contact.contact_type))
    ? "Would love to connect and share my resume if it's a fit."
    : "Would love to connect, and if you think I'd fit, a referral would mean a lot.";

  let note = `${hi} ${me} ${ask}`;

  if (note.length > NOTE_LIMIT) {
    note = `${hi} Frontend developer in Dubai, ${years} yrs in ${stack}. ${ask}`;
  }

  return note.slice(0, NOTE_LIMIT);
}

/** Message to send once they accept (bullets, mentions the resume). */
function followUpMessage(job, profile) {
  const years = profile.total_experience_years || 5;
  const contact = profile.contact || {};

  return [
    `Thanks for connecting! I'm interested in the ${job.title} role at ${job.company}${job.job_url ? ` (${job.job_url})` : ""}.`,
    "",
    "Quick overview:",
    `- ${years} years in frontend: React, Next.js, TypeScript, Redux Toolkit`,
    "- Built AI-powered analytics dashboards, micro-frontends and Arabic/English RTL interfaces",
    "- Based in Dubai, available immediately",
    "",
    "If you feel my background could be a fit, I'd really appreciate a referral. I've attached my resume.",
    "",
    `Thank you,\n${profile.name || "Shoeb Shaikh"}`,
    [contact.email, contact.phone].filter(Boolean).join(" | "),
  ].join("\n");
}

/** Jobs and people for today's digest (each shown once). */
function buildDigest(state, profile = loadProfile()) {
  const emailed = emailedJobIds(state);
  const contacts = (state.contacts || []).filter((c) => !c.digested_at && isPersonWithProfile(c));
  let awaitingResume = () => false;

  try {
    if (require("./resume-tailor").hasChrome()) {
      awaitingResume = require("./run-resume-tailoring").awaitingResume;
    }
  } catch {
    // no tailoring available: don't wait for it
  }

  const items = [];
  const byCompany = new Map();

  for (const job of state.jobs || []) {
    if (!isJobEligibleForOutreach(job) || emailed.has(job.id) || job.digested_at) continue;
    if (awaitingResume(job)) continue; // digest it once its resume is ready

    // Another open role at a company already in the list: same people, so
    // just mention it there.
    const existing = byCompany.get(companyKey(job.company));
    if (existing) {
      existing.alsoJobs.push(job);
      continue;
    }

    if (items.length >= MAX_JOBS) continue;

    // One entry per person (same URL or same name = same person).
    const seen = new Set();
    const people = contacts
      .filter((c) => c.job_id === job.id || companyKey(c.company) === companyKey(job.company))
      .sort((a, b) => TYPE_ORDER.indexOf(normalize(a.contact_type)) - TYPE_ORDER.indexOf(normalize(b.contact_type)))
      .filter((c) => {
        const keys = [profileUrl(c.linkedin_url).toLowerCase(), normalize(c.name)];
        if (keys.some((key) => seen.has(key))) return false;
        keys.forEach((key) => seen.add(key));
        return true;
      })
      .slice(0, MAX_PEOPLE_PER_JOB);

    if (!people.length) continue;

    const item = {
      job,
      alsoJobs: [],
      people: people.map((contact) => ({
        contact,
        url: profileUrl(contact.linkedin_url),
        note: connectionNote(contact, job, profile),
      })),
      followUp: followUpMessage(job, profile),
    };

    items.push(item);
    byCompany.set(companyKey(job.company), item);
  }

  return items;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(items, date) {
  const jobs = items
    .map((item, index) => {
      const { job } = item;
      const people = item.people
        .map(
          (p) => `
      <li style="margin:10px 0">
        <b>${escapeHtml(p.contact.name)}</b> - ${escapeHtml(p.contact.role || p.contact.contact_type)}<br>
        <a href="${escapeHtml(p.url)}">${escapeHtml(p.url)}</a><br>
        <span style="color:#555">Connection note:</span>
        <div style="background:#f4f4f4;padding:8px;border-radius:6px;margin-top:4px">${escapeHtml(p.note)}</div>
      </li>`,
        )
        .join("");

      return `
    <h3 style="margin-bottom:4px">${index + 1}. ${escapeHtml(job.title)} - ${escapeHtml(job.company)}</h3>
    <div>${escapeHtml(job.location || "")}${job.job_url ? ` · <a href="${escapeHtml(job.job_url)}">Job link</a>` : ""}${item.resumeFile ? ` · Resume attached: ${escapeHtml(item.resumeFile)}` : ""}</div>
    ${item.alsoJobs.length ? `<div style="color:#555">Also open there: ${item.alsoJobs.map((j) => (j.job_url ? `<a href="${escapeHtml(j.job_url)}">${escapeHtml(j.title)}</a>` : escapeHtml(j.title))).join(", ")}</div>` : ""}
    <ul style="padding-left:18px">${people}</ul>
    <details><summary>Follow-up message (after they accept)</summary>
      <pre style="white-space:pre-wrap;font-family:inherit;background:#f4f4f4;padding:8px;border-radius:6px">${escapeHtml(item.followUp)}</pre>
    </details>
    <hr>`;
    })
    .join("");

  return `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:14px;max-width:720px">
  <h2>Career Ops - LinkedIn list for ${escapeHtml(date)}</h2>
  <p>${items.length} job(s). Nothing has been sent to these people. Reply in Claude with what you want to do.</p>
  <p style="color:#777">LinkedIn links come from web search, so open each one and check it's the right person before sending.</p>
  ${jobs}
</body></html>`;
}

function renderText(items, date) {
  return [
    `Career Ops - LinkedIn list for ${date}`,
    "",
    ...items.flatMap((item, index) => [
      `${index + 1}. ${item.job.title} - ${item.job.company}${item.job.job_url ? ` (${item.job.job_url})` : ""}`,
      ...item.people.flatMap((p) => [`   - ${p.contact.name} (${p.contact.role || p.contact.contact_type}): ${p.url}`, `     Note: ${p.note}`]),
      "",
    ]),
  ].join("\n");
}

/** Tailored resume PDF for a job, if one is ready. */
function resumeFor(job) {
  if (!job.resume_plan) return null;

  try {
    const tailored = require("./resume-tailor").renderPlan(job, job.resume_plan);
    return { filename: tailored.fileName, path: tailored.path };
  } catch {
    return null;
  }
}

async function buildMime({ from, to, subject, html, text, attachments }) {
  const MailComposer = require("nodemailer/lib/mail-composer");
  const mail = new MailComposer({ from, to, subject, html, text, attachments });

  return new Promise((resolve, reject) => {
    mail.compile().build((error, message) => (error ? reject(error) : resolve(message)));
  });
}

async function main(deps = {}) {
  const state = getState();
  const profile = loadProfile();
  const items = buildDigest(state, profile);
  const date = new Date().toISOString().slice(0, 10);

  console.log(`Jobs in today's LinkedIn list: ${items.length}`);

  if (!items.length) return;

  const attachments = [];
  for (const item of items) {
    const resume = resumeFor(item.job);
    if (resume && !attachments.some((a) => a.filename === resume.filename)) {
      attachments.push(resume);
    }
    if (resume) item.resumeFile = resume.filename;
  }

  const html = renderHtml(items, date);
  const text = renderText(items, date);
  const dryRun = String(process.env.DRY_RUN || "true").toLowerCase() !== "false";

  if (dryRun) {
    fs.writeFileSync(PREVIEW_PATH, html, "utf8");
    console.log(`Dry run: digest saved to ${PREVIEW_PATH} (not sent, nothing marked).`);
    return;
  }

  const to = process.env.DIGEST_TO || (profile.contact || {}).email;
  const { appPasswordConfig, sendRawSmtp } = deps.mail || require("./mail-imap");

  if (!to) {
    console.log("No address to send the digest to (set DIGEST_TO).");
    return;
  }

  const mime = await buildMime({
    from: `Career Ops <${appPasswordConfig().user}>`,
    to,
    subject: `LinkedIn list ${date}: ${items.length} job(s) to reach out`,
    html,
    text,
    attachments,
  });

  await sendRawSmtp({ to, mime });
  console.log(`Digest sent to ${to}.`);

  // Mark only after a successful send, so nothing is lost on failure.
  const now = new Date().toISOString();
  const jobIds = new Set(items.flatMap((item) => [item.job, ...item.alsoJobs].map((job) => job.id)));
  const contactIds = new Set(items.flatMap((item) => item.people.map((p) => p.contact.id)));
  const fresh = getState();

  saveState({
    ...fresh,
    jobs: (fresh.jobs || []).map((job) => (jobIds.has(job.id) ? { ...job, digested_at: now } : job)),
    contacts: (fresh.contacts || []).map((c) => (contactIds.has(c.id) ? { ...c, digested_at: now } : c)),
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.warn(`Daily digest skipped: ${error.message}`);
  });
}

module.exports = { buildDigest, connectionNote, followUpMessage, isPersonWithProfile, renderHtml, main };
