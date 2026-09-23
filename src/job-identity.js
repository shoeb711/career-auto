const crypto = require("crypto");

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function normalizeUrl(url) {
  try {
    const parsed = new URL(url);

    parsed.hash = "";

    const trackingParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "ref",
      "source",
    ];

    for (const param of trackingParams) {
      parsed.searchParams.delete(param);
    }

    return parsed.toString().replace(/\/$/, "");
  } catch {
    return normalize(url);
  }
}

function createJobId(job) {
  const canonicalValue = [
    normalize(job.company),
    normalize(job.title),
    normalizeUrl(job.job_url),
  ].join("|");

  return crypto
    .createHash("sha256")
    .update(canonicalValue)
    .digest("hex")
    .slice(0, 16);
}

function addJobId(job) {
  return {
    ...job,
    id: job.id || createJobId(job),
  };
}

function deduplicateJobs(jobs) {
  const seen = new Map();

  for (const job of jobs) {
    const normalizedJob = addJobId(job);

    if (!seen.has(normalizedJob.id)) {
      seen.set(
        normalizedJob.id,
        normalizedJob
      );
    }
  }

  return Array.from(seen.values());
}

module.exports = {
  createJobId,
  addJobId,
  deduplicateJobs,
};