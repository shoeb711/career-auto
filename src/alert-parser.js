/*
 * Parses job-alert emails (forwarded from the primary Gmail) into job
 * objects in the same shape the discovery step produces.
 *
 * Supported senders:
 *   LinkedIn   jobalerts-noreply@linkedin.com
 *   Indeed     donotreply@jobalert.indeed.com
 *   Bayt       notify@bayt.com
 *   GulfTalent jobs@gulftalent.com
 *   Naukrigulf recommendedjobs@naukrigulf.com
 *
 * Pure functions only (no network), so it can be unit tested.
 */

const ALERT_SENDERS = {
  "jobalerts-noreply@linkedin.com": "linkedin",
  "donotreply@jobalert.indeed.com": "indeed",
  "notify@bayt.com": "bayt",
  "jobs@gulftalent.com": "gulftalent",
  "recommendedjobs@naukrigulf.com": "naukrigulf",
};

const SOURCE_NAMES = {
  linkedin: "LinkedIn Job Alert",
  indeed: "Indeed Job Alert",
  bayt: "Bayt Job Alert",
  gulftalent: "GulfTalent Job Alert",
  naukrigulf: "Naukrigulf Job Alert",
};

const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function senderSource(fromHeader) {
  const match = String(fromHeader || "").toLowerCase().match(/[^\s<>"]+@[^\s<>"]+/);
  return match ? ALERT_SENDERS[match[0]] || null : null;
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function cleanLine(text) {
  return decodeEntities(text)
    // invisible spacer characters used by email templates
    .replace(/[͏​-‏⁠﻿­]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turn email HTML into a flat token list:
 *   { type: "a", href } / { type: "/a" } / { type: "text", text }
 */
function tokenize(html) {
  const hrefs = [];

  let text = String(html || "")
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_, d, s) => {
      hrefs.push(decodeEntities(d ?? s ?? ""));
      return `\n\u0001A${hrefs.length - 1}\u0001\n`;
    })
    .replace(/<\/a\s*>/gi, "\n\u0001/A\u0001\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|td|th|tr|li|h\d|table|span)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const tokens = [];

  for (const raw of text.split("\n")) {
    const marker = raw.trim().match(/^\u0001(A(\d+)|\/A)\u0001$/);

    if (marker) {
      tokens.push(
        marker[1] === "/A"
          ? { type: "/a" }
          : { type: "a", href: hrefs[Number(marker[2])] },
      );
      continue;
    }

    const line = cleanLine(raw);

    if (line) {
      tokens.push({ type: "text", text: line });
    }
  }

  return tokens;
}

/** Recognise a job link and return a stable key + canonical URL. */
function matchJobLink(source, href) {
  let url;

  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();

  if (source === "linkedin") {
    const m = url.pathname.match(/\/jobs\/view\/(\d+)/);
    return m && host.endsWith("linkedin.com")
      ? { key: `linkedin:${m[1]}`, url: `https://www.linkedin.com/jobs/view/${m[1]}/` }
      : null;
  }

  if (source === "indeed") {
    if (!host.endsWith("indeed.com") || !/\/(rc|pagead)\/clk/.test(url.pathname)) {
      return null;
    }

    const jk = url.searchParams.get("jk");

    return jk
      ? { key: `indeed:${jk}`, url: `https://ae.indeed.com/viewjob?jk=${jk}` }
      : { key: null, url: href }; // sponsored link: keyed later by title
  }

  if (source === "bayt" || source === "gulftalent") {
    const m = url.pathname.match(/\/jobs\/[a-z0-9-]+-(\d+)\/?$/i);
    return m && host.endsWith(`${source}.com`)
      ? { key: `${source}:${m[1]}`, url: `${url.origin}${url.pathname}` }
      : null;
  }

  if (source === "naukrigulf") {
    return host.endsWith("naukrigulf.com") ? { key: null, url: href } : null;
  }

  return null;
}

/**
 * Walk the tokens and collect, for each job link, the text inside the link
 * and the text that follows it (up to the next job link).
 */
function collectJobBlocks(source, tokens) {
  const blocks = [];
  const open = [];
  let current = null; // last job block, receives following text

  for (const token of tokens) {
    if (token.type === "a") {
      const job = matchJobLink(source, token.href);

      if (job) {
        current = { ...job, inside: [], after: [] };
        blocks.push(current);
      }

      open.push(job ? current : null);
      continue;
    }

    if (token.type === "/a") {
      open.pop();
      continue;
    }

    const insideJobs = open.filter(Boolean);

    if (insideJobs.length) {
      for (const block of insideJobs) {
        block.inside.push(token.text);
      }
    } else if (current && current.after.length < 8) {
      current.after.push(token.text);
    }
  }

  return blocks;
}

const AGE_PATTERN =
  /^(just posted|today|new|active today|\d+\+?\s*(d|h|days?|hours?)( ago)?|\d+\+?\s*days? ago|\d{1,2}\s+[a-z]{3,9}(\s+\d{4})?)$/i;

const NOISE_PATTERN =
  /^(easily apply|easy apply|apply now|apply|view job|new|actively recruiting|promoted|\d+ connections?|\d+ applicants?|be an early applicant|.*a month|.*a year|aed[\d,.\s-]+.*)$/i;

const EXPERIENCE_PATTERN = /^\d+\s*-\s*\d+\s*years?$/i;

/** Convert an age label ("3 days ago", "Just posted", "16 Nov") to a date. */
function parseAge(label, emailDate) {
  const text = String(label || "").trim().toLowerCase();
  const base = new Date(emailDate);

  if (!text || Number.isNaN(base.getTime())) {
    return null;
  }

  if (/^(just posted|today|new|active today)$/.test(text) || /^\d+\s*(h|hours?)/.test(text)) {
    return base;
  }

  const days = text.match(/^(\d+)\+?\s*(d|days?)\b/);

  if (days) {
    return new Date(base.getTime() - Number(days[1]) * DAY_MS);
  }

  const dated = text.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*(?:\s+(\d{4}))?$/);

  if (dated && dated[2] in MONTHS) {
    let year = dated[3] ? Number(dated[3]) : base.getUTCFullYear();
    let result = new Date(Date.UTC(year, MONTHS[dated[2]], Number(dated[1])));

    if (!dated[3] && result.getTime() > base.getTime() + DAY_MS) {
      result = new Date(Date.UTC(year - 1, MONTHS[dated[2]], Number(dated[1])));
    }

    return result;
  }

  return null;
}

function splitLinkedInCompanyLine(line) {
  // "RIME | رايم · Riyadh (On-site)"
  const [company, rest = ""] = line.split(/\s+·\s+/);
  const mode = rest.match(/\((on-site|remote|hybrid)\)/i);

  return {
    company: (company || "").trim(),
    location: rest.replace(/\((on-site|remote|hybrid)\)/i, "").trim(),
    work_mode: mode ? mode[1] : "",
  };
}

/** Turn one block of lines into job fields for the given source. */
function blockToJob(source, block, emailDate) {
  const lines = [...block.inside, ...block.after].filter(
    (line, index, all) => all.indexOf(line) === index,
  );

  const ageLine = lines.find((line) => AGE_PATTERN.test(line));
  const experience = lines.find((line) => EXPERIENCE_PATTERN.test(line)) || null;
  const content = lines.filter(
    (line) =>
      line !== ageLine &&
      line !== experience &&
      !NOISE_PATTERN.test(line),
  );

  let title = content[0] || "";
  let company = "";
  let location = "";
  let workMode = "";

  if (source === "linkedin") {
    const companyLine = content.find((line) => line.includes(" · "));

    if (companyLine) {
      ({ company, location, work_mode: workMode } =
        splitLinkedInCompanyLine(companyLine));
    }
  } else {
    company = content[1] || "";
    location = content[2] || "";
  }

  const posted = parseAge(ageLine, emailDate) || new Date(emailDate);

  return {
    title,
    company,
    location,
    work_mode: workMode,
    experience_required: experience,
    age_label: ageLine || null,
    posted_date: posted.toISOString().slice(0, 10),
    job_url: block.url,
    key: block.key,
  };
}

/**
 * Parse one alert email. Returns an array of jobs (may be empty).
 * `message` = { from, subject, date, html }
 */
function parseAlertEmail(message) {
  const source = senderSource(message.from);

  if (!source) {
    return [];
  }

  const blocks = collectJobBlocks(source, tokenize(message.html));
  const byKey = new Map();

  for (const block of blocks) {
    // Naukrigulf wraps every link (header, footer, "Get app") in the same
    // tracking URL; real job cards carry 4+ lines (title, company, exp, place).
    if (source === "naukrigulf" && block.inside.length < 4) {
      continue;
    }

    const job = blockToJob(source, block, message.date);

    if (!job.title || !job.company) {
      continue;
    }

    const key =
      job.key ||
      `${source}:${job.company.toLowerCase()}|${job.title.toLowerCase()}`;

    // The same job can appear in several links; keep the richest one.
    const existing = byKey.get(key);

    if (!existing || (!existing.location && job.location)) {
      byKey.set(key, { ...job, key });
    }
  }

  return [...byKey.values()].map((job) => ({
    id: null,
    title: job.title,
    company: job.company,
    location: job.location,
    work_mode: job.work_mode,
    employment_type: null,
    experience_required: job.experience_required,
    description: "",
    skills: [],
    posted_date: job.posted_date,
    posted_time: null,
    posted_at: null,
    posting_date_verified: true,
    posting_time_verified: false,
    posting_source_evidence: `${SOURCE_NAMES[source]} email received ${new Date(
      message.date,
    ).toISOString()}${job.age_label ? ` (listed as "${job.age_label}")` : ""}`,
    job_url: job.job_url,
    source: SOURCE_NAMES[source],
    alert_key: job.key,
    status: "discovered",
  }));
}

module.exports = {
  ALERT_SENDERS,
  senderSource,
  tokenize,
  parseAge,
  parseAlertEmail,
};
