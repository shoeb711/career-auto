const BLOCKED_EMPLOYMENT_TYPES = [
  "internship",
  "intern",
  "apprenticeship",
  "contract",
  "contractor",
  "freelance",
  "part-time",
];

const ALLOWED_EMPLOYMENT_TYPES = [
  "full-time",
  "full time",
  "permanent",
];

const TARGET_ROLE_TERMS = [
  "frontend",
  "front end",
  "react",
  "react.js",
  "react js",
  "ui engineer",
];

const PREFERRED_LOCATION_TERMS = [
  "mumbai",
  "remote",
  "remote india",
  "india / remote",
  "remote / india",
];

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function isEmploymentTypeValid(employmentType) {
  const value = normalize(employmentType);

  if (!value) {
    return {
      valid: false,
      reason: "EMPLOYMENT_TYPE_UNVERIFIED",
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
  const locationText =
    `${normalize(location)} ${normalize(workMode)}`;

  const hasPreferredLocation =
    PREFERRED_LOCATION_TERMS.some((term) =>
      locationText.includes(term)
    );

  if (!hasPreferredLocation) {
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
  validateJob,
};