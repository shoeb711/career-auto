/*
 * Recipient-level de-duplication for outbound outreach.
 *
 * The old send key (job_id | contact_id | email) let the same person be
 * emailed many times, because contact discovery re-runs every cycle and the
 * model returns slightly different names/LinkedIn URLs, producing a new
 * contact_id (and a new send key) each time.
 *
 * This module keys on the normalized recipient email address alone, across
 * all jobs, and enforces a cooldown before the same person can be emailed
 * again.
 */

const DEFAULT_COOLDOWN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeEmail(email) {
  return String(email ?? "").trim().toLowerCase();
}

function getCooldownDays() {
  const value = Number(process.env.OUTREACH_COOLDOWN_DAYS);

  return Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_COOLDOWN_DAYS;
}

/**
 * Build a map of normalized recipient email -> most recent send time (ms).
 */
function buildLastSentByEmail(sentRecords) {
  const lastSent = new Map();

  for (const record of sentRecords || []) {
    const email = normalizeEmail(record.recipient_email);

    if (!email) {
      continue;
    }

    const sentAt = new Date(record.sent_at).getTime();

    // A sent record with a missing/invalid timestamp still counts as sent.
    const timestamp = Number.isNaN(sentAt) ? 0 : sentAt;

    if (!lastSent.has(email) || timestamp > lastSent.get(email)) {
      lastSent.set(email, timestamp);
    }
  }

  return lastSent;
}

/**
 * Returns { allowed: true } or { allowed: false, lastSentAt, nextAllowedAt }.
 */
function checkRecipientCooldown(
  lastSentByEmail,
  email,
  now = Date.now(),
  cooldownDays = getCooldownDays(),
) {
  const key = normalizeEmail(email);

  if (!lastSentByEmail.has(key)) {
    return { allowed: true };
  }

  const lastSentAt = lastSentByEmail.get(key);
  const nextAllowedAt = lastSentAt + cooldownDays * DAY_MS;

  if (now >= nextAllowedAt) {
    return { allowed: true };
  }

  return {
    allowed: false,
    lastSentAt: new Date(lastSentAt).toISOString(),
    nextAllowedAt: new Date(nextAllowedAt).toISOString(),
  };
}

module.exports = {
  DEFAULT_COOLDOWN_DAYS,
  normalizeEmail,
  getCooldownDays,
  buildLastSentByEmail,
  checkRecipientCooldown,
};
