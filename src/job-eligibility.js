const { isGccLocation } = require("./validate-jobs");

/**
 * A job may get contacts, outreach drafts and emails only after it has
 * passed validation AND the relevance check, and is in a GCC location.
 */
function isJobEligibleForOutreach(job) {
  return Boolean(
    job &&
      job.status === "relevant" &&
      isGccLocation(job.location, job.work_mode),
  );
}

module.exports = {
  isJobEligibleForOutreach,
};
