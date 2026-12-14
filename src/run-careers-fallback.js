/*
 * Careers Email Fallback (runs after Contact Discovery).
 *
 * Many jobs end up with no personal email that can be proven (the address
 * must appear on a real page, or it isn't sent). For those jobs this step
 * looks at the company's OWN website for a published careers / HR / jobs
 * address (careers@, jobs@, hr@, recruitment@, talent@ ...), and adds it as
 * a team contact. Nothing is guessed:
 *   - the website must belong to the company (its domain contains a word
 *     of the company name),
 *   - the address must be printed on that website, on the same domain,
 *   - its domain must accept mail (MX records).
 * The send step checks the address on that page again before mailing.
 *
 * Never fails the pipeline.
 */
const { addContactId } = require("./contact-identity");
const { getState, upsertContact, updateJobs } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { emailedJobIds } = require("./job-history");
const { ATS_HOSTS, JOB_BOARD_HOSTS } = require("./validate-jobs");
const { hasMx } = require("./email-check");
const { pastDeadline } = require("./run-budget");

const MAX_PER_RUN = (() => {
  const value = Number(process.env.MAX_CAREERS_FALLBACK_PER_RUN);
  return process.env.MAX_CAREERS_FALLBACK_PER_RUN && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 6;
})();
const RECHECK_DAYS = 7;
const FETCH_TIMEOUT_MS = 10000;
const PAGES = ["", "careers", "jobs", "contact", "contact-us", "join-us", "about/careers"];

// Sites that are never a company's own website.
const NOT_COMPANY_SITES = [
  ...ATS_HOSTS,
  ...JOB_BOARD_HOSTS,
  "google.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "wikipedia.org",
  "crunchbase.com",
  "zoominfo.com",
  "rocketreach.co",
  "apollo.io",
  "signalhire.com",
  "contactout.com",
  "lusha.com",
  "github.com",
  "medium.com",
  "gmail.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.com",
];

// Local parts of team inboxes for hiring, best first.
const INBOX_PREFERENCE = [/^careers?\b/, /^jobs?\b/, /recruit/, /talent/, /hiring/, /^hr\b|^hr[._-]/, /people/, /^cv\b|^resume/, /join/];

const BLOCKED_STATUSES = new Set(["bounced", "blocked_unverified_email", "rejected"]);

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function hostMatches(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** Words of the company name (3+ letters), e.g. "Circles.Life" -> circles, life. */
function companyWords(company) {
  const stop = new Set(["the", "and", "llc", "ltd", "fze", "fzco", "fz", "group", "company", "inc", "co", "sole", "proprietorship", "commercial", "brokers", "soc", "l.l.c"]);
  return String(company || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !stop.has(word));
}

/** True when a domain looks like the company's own (contains a name word). */
function belongsToCompany(domain, company) {
  // Compare without dots/hyphens: "logi-net.com" belongs to "LOGINET".
  const labels = domain.split(".").slice(0, -1).join("").replace(/[^a-z0-9]/g, "");
  return companyWords(company).some((word) => labels.includes(word));
}

/** Company website domains to look at, from the job and its contacts. */
function candidateDomains(job, contacts) {
  const hosts = [
    job.company_website,
    job.company_url,
    job.website,
    job.job_url,
    job.url,
    ...contacts.map((contact) => contact.source_url),
  ]
    .map(hostOf)
    .concat(contacts.map((contact) => normalizeEmail(contact.email).split("@")[1] || ""))
    .filter(Boolean)
    .filter((host) => !hostMatches(host, NOT_COMPANY_SITES))
    .filter((host) => belongsToCompany(host, job.company));

  // careers.acme.com -> also try acme.com
  const withParents = hosts.flatMap((host) => {
    const parts = host.split(".");
    return parts.length > 2 ? [host, parts.slice(1).join(".")] : [host];
  });

  return [...new Set(withParents)].filter((host) => belongsToCompany(host, job.company)).slice(0, 3);
}

function sameSite(emailDomain, siteDomain) {
  return (
    emailDomain === siteDomain ||
    emailDomain.endsWith(`.${siteDomain}`) ||
    siteDomain.endsWith(`.${emailDomain}`)
  );
}

/** Hiring-inbox addresses printed on a page, on the site's own domain. */
function extractCareersEmails(html, siteDomain) {
  const text = String(html || "")
    .replace(/&#64;|&#x40;|\s?\[at\]\s?|\s?\(at\)\s?/gi, "@")
    .toLowerCase();
  const found = new Set();

  for (const match of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)) {
    const email = match[0].replace(/\.+$/, "");
    const [local, domain] = email.split("@");

    if (!sameSite(domain, siteDomain)) continue;
    if (/no-?reply|donotreply/.test(local)) continue;
    if (!INBOX_PREFERENCE.some((pattern) => pattern.test(local))) continue;

    found.add(email);
  }

  return [...found].sort((a, b) => rank(a) - rank(b));
}

function rank(email) {
  const local = email.split("@")[0];
  const index = INBOX_PREFERENCE.findIndex((pattern) => pattern.test(local));
  return index === -1 ? INBOX_PREFERENCE.length : index;
}

async function fetchPage(url, fetchImpl = globalThis.fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; career-ops/1.0)" },
      redirect: "follow",
      signal: controller.signal,
    });

    return response.ok ? await response.text() : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/** Find a published hiring inbox on the company's own site. */
async function findCareersEmail(job, contacts, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const mx = deps.hasMx || hasMx;

  for (const domain of candidateDomains(job, contacts)) {
    for (const page of PAGES) {
      if (pastDeadline(2 * 60 * 1000)) return null;

      const url = `https://${domain}/${page}`;
      const emails = extractCareersEmails(await fetchPage(url, fetchImpl), domain);

      for (const email of emails) {
        if (await mx(email.split("@")[1])) {
          return { email, sourceUrl: url };
        }
      }
    }
  }

  return null;
}

/** Jobs that still have no email we could send to. */
function jobsNeedingFallback(state, now = Date.now()) {
  const emailed = emailedJobIds(state);
  const contacts = state.contacts || [];
  const outreach = state.outreach || [];
  const bounced = new Set((state.bounced_emails || []).map(normalizeEmail));

  return (state.jobs || []).filter((job) => {
    if (!isJobEligibleForOutreach(job) || emailed.has(job.id)) return false;
    // Only after the normal contact search has had its go.
    if (!job.contacts_discovered_at) return false;

    if (job.careers_fallback_checked_at) {
      const days = (now - new Date(job.careers_fallback_checked_at).getTime()) / 864e5;
      if (days < RECHECK_DAYS) return false;
    }

    const usable = contacts.some((contact) => {
      if (contact.job_id !== job.id) return false;
      const email = normalizeEmail(contact.email);
      if (!email || bounced.has(email)) return false;
      const draft = outreach.find((item) => item.job_id === job.id && item.contact_id === contact.id);
      return !draft || !BLOCKED_STATUSES.has(draft.send_status);
    });

    return !usable;
  });
}

async function main(deps = {}) {
  const state = getState();
  const jobs = jobsNeedingFallback(state);

  console.log(`Jobs without a usable email: ${jobs.length} (max ${MAX_PER_RUN} per run)`);

  for (const [index, job] of jobs.slice(0, MAX_PER_RUN).entries()) {
    if (pastDeadline(2 * 60 * 1000)) {
      console.log("\nTime budget nearly used up - the rest wait for the next run.");
      break;
    }

    console.log(`\n[${index + 1}/${Math.min(jobs.length, MAX_PER_RUN)}] ${job.title} — ${job.company}`);

    const jobContacts = (state.contacts || []).filter((contact) => contact.job_id === job.id);
    let found = null;

    try {
      found = await findCareersEmail(job, jobContacts, deps);
    } catch (error) {
      console.warn(`Careers email search failed: ${error.message}`);
    }

    updateJobs([
      {
        id: job.id,
        careers_fallback_checked_at: new Date().toISOString(),
        careers_email: found ? found.email : null,
      },
    ]);

    if (!found) {
      console.log("No published careers/HR address found on the company's own site.");
      continue;
    }

    console.log(`Found ${found.email} on ${found.sourceUrl}`);

    upsertContact(
      addContactId({
        job_id: job.id,
        name: `${job.company} Hiring Team`,
        role: "Careers / HR inbox",
        company: job.company,
        email: found.email,
        linkedin_url: null,
        source_url: found.sourceUrl,
        source: "company website",
        contact_type: "company_recruiting_contact",
        email_verified: true,
        evidence: `Published on the company's own website: ${found.sourceUrl}`,
        status: "discovered",
      }),
    );
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.warn(`Careers email fallback skipped: ${error.message}`);
  });
}

module.exports = {
  candidateDomains,
  extractCareersEmails,
  findCareersEmail,
  jobsNeedingFallback,
  belongsToCompany,
  main,
};
