/*
 * Time budget for one pipeline run.
 *
 * run-all.js sets CAREER_OPS_DEADLINE (epoch ms). The slow steps (web
 * searches, resume tailoring) check it and stop early, so the run always
 * reaches the email step before GitHub's job timeout kills it. Work that
 * didn't fit is picked up by the next run.
 */
function deadline() {
  const value = Number(process.env.CAREER_OPS_DEADLINE);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function timeLeftMs(now = Date.now()) {
  const end = deadline();
  return end === null ? Infinity : end - now;
}

/** True when less than marginMs is left before the deadline. */
function pastDeadline(marginMs = 0, now = Date.now()) {
  return timeLeftMs(now) <= marginMs;
}

module.exports = { deadline, timeLeftMs, pastDeadline };
