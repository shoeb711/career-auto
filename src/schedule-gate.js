/*
 * Decides whether a scheduled firing should run the pipeline.
 *
 * GitHub's scheduler is unreliable (firings arrive hours late or not at
 * all), so the workflow fires every few hours and this gate runs the
 * pipeline once per slot: the first firing after each slot time does the
 * work, later ones skip in seconds.
 *
 * Slots are UTC "H:MM" times in CAREER_OPS_SLOTS_UTC
 * (default 04:23 and 12:23 UTC = 08:23 and 16:23 Dubai).
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_SLOTS = "4:23,12:23";

function parseSlots(text = DEFAULT_SLOTS) {
  return String(text)
    .split(",")
    .map((slot) => slot.trim().match(/^(\d{1,2}):(\d{2})$/))
    .filter(Boolean)
    .map((match) => ({ hour: Number(match[1]), minute: Number(match[2]) }))
    .filter((slot) => slot.hour < 24 && slot.minute < 60);
}

/** The most recent slot time at or before `now` (looks back two days). */
function latestSlot(now, slots) {
  let best = null;

  for (let daysBack = 0; daysBack <= 2; daysBack += 1) {
    for (const slot of slots) {
      const at = new Date(now);
      at.setUTCDate(at.getUTCDate() - daysBack);
      at.setUTCHours(slot.hour, slot.minute, 0, 0);

      if (at.getTime() <= now && (!best || at.getTime() > best)) {
        best = at.getTime();
      }
    }
  }

  return best;
}

/** Due when no scheduled run has started since the latest slot. */
function isDue(lastRunAt, now = Date.now(), slots = parseSlots(process.env.CAREER_OPS_SLOTS_UTC || DEFAULT_SLOTS)) {
  const slot = latestSlot(now, slots);

  if (slot === null) return false;

  const last = lastRunAt ? new Date(lastRunAt).getTime() : NaN;

  return !Number.isFinite(last) || last < slot;
}

function readLastRunAt(statePath) {
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")).last_scheduled_run_at || null;
  } catch {
    return null;
  }
}

// Workflow gate: prints run=true/false to $GITHUB_OUTPUT.
if (require.main === module) {
  const statePath =
    process.env.CAREER_OPS_STATE_PATH || path.resolve(__dirname, "..", "data", "job-state.json");
  const event = process.env.GITHUB_EVENT_NAME || "";
  const lastRunAt = readLastRunAt(statePath);
  const run = event !== "schedule" || isDue(lastRunAt);

  console.log(`Event: ${event || "(local)"}; last scheduled run: ${lastRunAt || "never"}; run now: ${run}`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
  }
}

module.exports = { parseSlots, latestSlot, isDue, readLastRunAt };
