// Contract and part-time roles are allowed (more interviews).
const BLOCKED_EMPLOYMENT_TYPES = [
  "internship",
  "intern",
  "apprenticeship",
  "freelance",
];

const ALLOWED_EMPLOYMENT_TYPES = [
  "full-time",
  "full time",
  "permanent",
  "contract",
  "contractor",
  "part-time",
  "part time",
];

const TARGET_ROLE_TERMS = [
  "frontend",
  "front end",
  "react",
  "react.js",
  "react js",
  "ui engineer",
  "ui developer",
  "full stack",
  "full-stack",
  "fullstack",
  "next.js",
  "nextjs",
  "web developer",
];

// Deal-breakers: React Native-only and Angular-only roles.
function isDealBreakerTitle(title) {
  const value = String(title ?? "").toLowerCase();

  if (/react[\s-]?native/.test(value)) {
    return true;
  }

  return /angular/.test(value) && !/react|next\.?js/.test(value);
}

const GCC_LOCATION_TERMS = [
  "gcc",
  "united arab emirates",
  "uae",
  "emirates",
  "dubai",
  "abu dhabi",
  "sharjah",
  "ajman",
  "fujairah",
  "ras al khaimah",
  "umm al quwain",
  "al ain",
  "saudi arabia",
  "saudi",
  "ksa",
  "riyadh",
  "jeddah",
  "dammam",
  "khobar",
  "makkah",
  "mecca",
  "madinah",
  "medina",
  "tabuk",
  "jubail",
  "yanbu",
  "abha",
  "qatar",
  "doha",
  "lusail",
  "oman",
  "muscat",
  "salalah",
  "sohar",
  "bahrain",
  "manama",
  "muharraq",
  "kuwait",
  "kuwait city",
];

function normalizeLocation(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function isGccLocation(location, workMode) {
  const locationText = normalizeLocation(`${location || ""} ${workMode || ""}`);
  const paddedLocation = ` ${locationText} `;

  return GCC_LOCATION_TERMS.some((term) => {
    const normalizedTerm = normalizeLocation(term);
    return paddedLocation.includes(` ${normalizedTerm} `);
  });
}

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function isEmploymentTypeValid(employmentType) {
  const value = normalize(employmentType);

  // Many postings (and job-alert emails) don't state the employment type.
  // Unknown is allowed; explicitly blocked types are still rejected below.
  if (!value) {
    return {
      valid: true,
      reason: null,
    };
  }

  if (
    BLOCKED_EMPLOYMENT_TYPES.some((type) =>
      value.includes(type)
    )
  ) {
    return {
      valid: false,
      reason: "BLOCKED_EMPLOYMENT_TYPE",
    };
  }

  if (
    !ALLOWED_EMPLOYMENT_TYPES.some((type) =>
      value.includes(type)
    )
  ) {
    return {
      valid: false,
      reason: "EMPLOYMENT_TYPE_NOT_ALLOWED",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

function isLocationValid(location, workMode) {
  if (!isGccLocation(location, workMode)) {
    return {
      valid: false,
      reason: "LOCATION_NOT_PREFERRED",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

function isRoleRelevant(job) {
  if (isDealBreakerTitle(job.title)) {
    return {
      valid: false,
      reason: "ROLE_DEAL_BREAKER",
    };
  }

  const searchableText = [
    job.title,
    job.description,
    ...(job.skills || []),
  ]
    .map(normalize)
    .join(" ");

  const hasTargetRole =
    TARGET_ROLE_TERMS.some((term) =>
      searchableText.includes(term)
    );

  if (!hasTargetRole) {
    return {
      valid: false,
      reason: "ROLE_NOT_FRONTEND_RELEVANT",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

// Hiring systems (ATS) that only list jobs that are still open.
const ATS_HOSTS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "myworkdayjobs.com",
  "workdayjobs.com",
  "smartrecruiters.com",
  "jobvite.com",
  "bamboohr.com",
  "recruitee.com",
  "teamtailor.com",
  "breezy.hr",
  "icims.com",
  "oraclecloud.com",
  "successfactors.com",
  "successfactors.eu",
  "zohorecruit.com",
  "freshteam.com",
  "personio.de",
  "personio.com",
  "jazzhr.com",
  "applytojob.com",
  "pinpointhq.com",
  "rippling-ats.com",
  "dover.com",
];

// Job boards / aggregators: their pages can stay up after a job closes, so
// an undated job from these is still rejected.
const JOB_BOARD_HOSTS = [
  "linkedin.com",
  "indeed.com",
  "bayt.com",
  "naukri.com",
  "naukrigulf.com",
  "gulftalent.com",
  "glassdoor.com",
  "monster.com",
  "monstergulf.com",
  "foundit.in",
  "dubizzle.com",
  "jooble.org",
  "careerjet.com",
  "wellfound.com",
  "jobgether.com",
  "remoterocketship.com",
  "builtin.com",
  "drjobpro.com",
  "laimoon.com",
  "talent.com",
];

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function hostMatches(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * True when the job link is the company's own careers page or its hiring
 * system (ATS), which only show open jobs.
 */
function isCompanyOrAtsPosting(job) {
  const host = hostOf(job.job_url);

  if (!host || hostMatches(host, JOB_BOARD_HOSTS)) {
    return false;
  }

  if (hostMatches(host, ATS_HOSTS)) {
    return true;
  }

  // Company's own site: the discovery agent labels it as a career page.
  return /career|official|company site|company website/i.test(String(job.source || ""));
}

function validatePostingDate(job, windowStart, windowEnd) {
  if (
    !job.posted_date ||
    !job.posting_date_verified
  ) {
    // No confirmed date: accepted only from the company's own careers page
    // or hiring system (those only list open jobs).
    if (isCompanyOrAtsPosting(job)) {
      return {
        valid: true,
        reason: null,
      };
    }

    return {
      valid: false,
      reason: "POSTING_DATE_UNVERIFIED",
    };
  }

  const postedDate = new Date(
    job.posted_date
  );

  if (Number.isNaN(postedDate.getTime())) {
    return {
      valid: false,
      reason: "INVALID_POSTING_DATE",
    };
  }

  if (
    postedDate < windowStart ||
    postedDate > windowEnd
  ) {
    return {
      valid: false,
      reason: "OUTSIDE_DISCOVERY_WINDOW",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

function validateJob(job, windowStart, windowEnd) {
  const checks = [
    validatePostingDate(
      job,
      windowStart,
      windowEnd
    ),
    isEmploymentTypeValid(
      job.employment_type
    ),
    isLocationValid(
      job.location,
      job.work_mode
    ),
    isRoleRelevant(job),
  ];

  const failedCheck = checks.find(
    (check) => !check.valid
  );

  if (failedCheck) {
    return {
      valid: false,
      reason: failedCheck.reason,
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

module.exports = {
  ATS_HOSTS,
  JOB_BOARD_HOSTS,
  isGccLocation,
  isCompanyOrAtsPosting,
  isDealBreakerTitle,
  TARGET_ROLE_TERMS,
  validateJob,
};
