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

function validatePostingDate(job, windowStart, windowEnd) {
  if (
    !job.posted_date ||
    !job.posting_date_verified
  ) {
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
  isGccLocation,
  isDealBreakerTitle,
  TARGET_ROLE_TERMS,
  validateJob,
};
