/*
 * "Have we already emailed someone about this job?" helpers.
 *
 * Rule: a job is only skipped for good once an email has been sent for it.
 * A job that was seen before but never emailed is checked again when it
 * shows up again (in web discovery or a job alert).
 */

// Statuses that are re-checked when the job shows up again. Jobs that are
// "relevant" are already in the outreach flow (contact discovery retries
// them), "not_relevant" were judged a poor match, and "blocked_fit_check"
// hit one of the hard blockers.
const RECHECK_STATUSES = new Set([
  "discovered",
  "validated",
  "rejected",
  "relevance_analysis_failed",
]);

function normalize(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function titleKey(job) {
  return `${normalize(job.company)}|${normalize(job.title)}`;
}

function emailedJobIds(state) {
  return new Set((state.sent || []).map((item) => item.job_id));
}

/**
 * Builds a lookup over the jobs already in state.
 * `find(job)` returns the stored job (by id, then by company + title).
 * `decide(job)` returns { action: "new" | "recheck" | "skip", existing, reason }.
 */
function createJobHistory(state) {
  const jobs = state.jobs || [];
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const byTitle = new Map(jobs.map((job) => [titleKey(job), job]));
  const emailed = emailedJobIds(state);

  function find(job) {
    return byId.get(job.id) || byTitle.get(titleKey(job)) || null;
  }

  function decide(job) {
    const existing = find(job);

    if (!existing) {
      return { action: "new", existing: null };
    }

    if (emailed.has(existing.id)) {
      return { action: "skip", existing, reason: "already emailed" };
    }

    if (RECHECK_STATUSES.has(existing.status)) {
      return { action: "recheck", existing };
    }

    return { action: "skip", existing, reason: `status ${existing.status}` };
  }

  return { find, decide, emailed };
}

module.exports = {
  RECHECK_STATUSES,
  titleKey,
  emailedJobIds,
  createJobHistory,
};
