/*
 * Resume Tailoring step (runs after Job Relevance, before Contact Discovery).
 *
 * For each relevant job nobody has been emailed about yet:
 *   1. Fit check: hard blockers (core stack he never used, design-only role)
 *      -> the job is marked "blocked_fit_check" and gets no outreach.
 *   2. The AI writes title, 5-line summary and skills lines (playbook in
 *      prompts/resume-tailoring.md).
 *   3. resume-tailor.js checks and measures them, fixes what it can, and
 *      renders the 2-page PDF. Up to 3 AI attempts with feedback.
 *   4. The plan is saved on the job; the Gmail step attaches that PDF.
 *
 * Never fails the pipeline: if anything goes wrong the job keeps going and
 * the standard resume is attached instead.
 */
const fs = require("fs");
const path = require("path");

const { getState, updateJobs } = require("./job-state");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { emailedJobIds } = require("./job-history");
const tailor = require("./resume-tailor");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");
const PROMPT_PATH = path.join(JOB_AGENT_DIR, "prompts", "resume-tailoring.md");
const INVENTORY_PATH = path.join(JOB_AGENT_DIR, "assets", "skills-inventory.json");
const RAW_DIR = path.join(JOB_AGENT_DIR, "data", "raw");

const MAX_ATTEMPTS = 3;

function numberFromEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

const MAX_PER_RUN = numberFromEnv("MAX_TAILOR_PER_RUN", 6);

const { pastDeadline } = require("./run-budget");

// Attempts count per plan version: when the rules change (new PLAN_VERSION),
// every job gets a fresh 2 tries instead of keeping an outdated resume.
function attemptsFor(job) {
  return job.resume_tailoring_version === tailor.PLAN_VERSION ? job.resume_tailoring_attempts || 0 : 0;
}

/** Still waiting for its tailored resume (current rules, tries left). */
function awaitingResume(job) {
  return (
    String(process.env.TAILOR_RESUME || "true").trim().toLowerCase() !== "false" &&
    (!job.resume_plan || job.resume_plan.version !== tailor.PLAN_VERSION) &&
    attemptsFor(job) < 2
  );
}

function extractJsonObject(text) {
  const cleaned = String(text).replace(/```json/gi, "").replace(/```/g, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end <= start) {
    throw new Error("No JSON object in AI response");
  }

  return JSON.parse(cleaned.slice(start, end + 1));
}

function inventoryText() {
  const data = JSON.parse(fs.readFileSync(INVENTORY_PATH, "utf8"));

  return tailor.SKILL_LABELS.map(
    (label) =>
      `- ${label}: ${(data[label] || [])
        .map((item) => item.name + (item.aliases ? ` [also: ${item.aliases.join(", ")}]` : ""))
        .join("; ")}`,
  ).join("\n");
}

function experienceText(job) {
  const resume = tailor.buildBaseResume(tailor.isPythonJob(job) ? "python" : "frontend");

  return resume.experience
    .map(
      (e) =>
        `${e.role} | ${e.company} | ${e.dates}\n` +
        (e.projects || [])
          .map(
            (p) =>
              `  Project: ${p.name} (${p.subtitle}) - ${p.tech}\n` +
              p.bullets.map((b) => `    - ${String(b).replace(/\*\*/g, "")}`).join("\n"),
          )
          .join("\n"),
    )
    .join("\n");
}

function buildPrompt(job, feedback) {
  const backendRule = tailor.isFullStackJob(job)
    ? 'about 95 characters (1 line): backend skills relevant to the JD'
    : 'leave "" (frontend role: no Backend line)';

  const instructions = fs
    .readFileSync(PROMPT_PATH, "utf8")
    .replace(/{{SUMMARY_CHARS}}/g, tailor.LENGTH_HINTS.SUMMARY_CHARS)
    .replace(/{{FRONTEND_CHARS}}/g, tailor.LENGTH_HINTS.FRONTEND_CHARS)
    .replace(/{{ONE_LINE_CHARS}}/g, tailor.LENGTH_HINTS.ONE_LINE_CHARS)
    .replace(/{{GENERAL_CHARS}}/g, tailor.LENGTH_HINTS.GENERAL_CHARS)
    .replace(/{{BACKEND_RULE}}/g, backendRule);

  return `${instructions}

---

## Location sentence (end the summary with exactly this)

${tailor.locationSentence(job)}

## Skills inventory (the ONLY skills allowed)

${inventoryText()}

## His experience (fixed, for context only - do not rewrite)

${experienceText(job)}

## Job description

${JSON.stringify(
    {
      title: job.title,
      company: job.company,
      location: job.location,
      work_mode: job.work_mode,
      employment_type: job.employment_type,
      experience_required: job.experience_required,
      skills: job.skills,
      description: job.description,
    },
    null,
    2,
  )}
${
  feedback.length
    ? `\n## Fix these problems from your previous attempt\n\n${feedback
        .map((problem) => `- ${problem}`)
        .join("\n")}\n`
    : ""
}
Return ONLY the JSON object.
`;
}

async function tailorJob(job, invokeHermes) {
  const blockers = tailor.titleBlockers(job);

  if (blockers.length) {
    return { blocked: true, blockers, notes: "title check" };
  }

  let feedback = [];
  let last = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const response = await invokeHermes(buildPrompt(job, feedback), { cwd: JOB_AGENT_DIR });

    fs.mkdirSync(RAW_DIR, { recursive: true });
    fs.writeFileSync(path.join(RAW_DIR, `resume-${job.id}-${attempt}.txt`), response, "utf8");

    let draft;

    try {
      draft = extractJsonObject(response);
    } catch (error) {
      feedback = ["Your answer was not a valid JSON object. Return ONLY the JSON object."];
      continue;
    }

    const hard = (draft.fit?.hard_blockers || []).filter((b) => String(b).trim());

    if (hard.length) {
      return { blocked: true, blockers: hard, notes: draft.fit?.notes || "" };
    }

    last = tailor.finalizePlan(job, draft);

    if (last.ok) {
      return { blocked: false, result: last, attempts: attempt };
    }

    feedback = last.problems;
    console.log(`  attempt ${attempt}: ${last.problems.join(" ")}`);
  }

  return { blocked: false, result: last, attempts: MAX_ATTEMPTS };
}

async function main(deps = {}) {
  // Text in, JSON out: a direct AI call (Gemini, then Groq, then Hermes).
  const invokeHermes = deps.invokeHermes || require("./ai-direct").invokeAI;

  if (!tailor.hasChrome()) {
    console.log("Chrome not available - skipping resume tailoring (standard resume will be attached).");
    return;
  }

  const state = getState();
  const emailed = emailedJobIds(state);

  const jobs = (state.jobs || []).filter(
    (job) =>
      isJobEligibleForOutreach(job) &&
      !emailed.has(job.id) &&
      (!job.resume_plan || job.resume_plan.version !== tailor.PLAN_VERSION) &&
      attemptsFor(job) < 2,
  );

  console.log(`Jobs needing a tailored resume: ${jobs.length} (max ${MAX_PER_RUN} per run)`);

  for (const [index, job] of jobs.slice(0, MAX_PER_RUN).entries()) {
    // Stop with ~4 minutes left: one tailoring can take a few AI calls.
    if (pastDeadline(4 * 60 * 1000)) {
      console.log("\nTime budget nearly used up - the remaining resumes wait for the next run.");
      break;
    }

    console.log(`\n[${index + 1}/${Math.min(jobs.length, MAX_PER_RUN)}] ${job.title} — ${job.company}`);

    try {
      const outcome = await tailorJob(job, invokeHermes);

      if (outcome.blocked) {
        console.log(`Fit check: blocked (${outcome.blockers.join("; ")}) - no outreach for this job.`);

        updateJobs([
          {
            id: job.id,
            status: "blocked_fit_check",
            fit_check: {
              hard_blockers: outcome.blockers,
              notes: outcome.notes,
              checked_at: new Date().toISOString(),
            },
          },
        ]);
        continue;
      }

      const { result } = outcome;

      if (result && result.ok) {
        console.log(
          `Resume: ${result.plan.fileName} — "${result.plan.title}", ${result.pages} pages` +
            (result.dropped.length ? ` (removed skills he doesn't have: ${result.dropped.join(", ")})` : ""),
        );

        updateJobs([
          {
            id: job.id,
            resume_plan: { ...result.plan, created_at: new Date().toISOString() },
            resume_tailoring_attempts: attemptsFor(job) + 1,
            resume_tailoring_version: tailor.PLAN_VERSION,
          },
        ]);
      } else {
        console.log(
          `Could not meet the resume rules (${(result?.problems || ["no valid answer"]).join(" ")}) - standard resume will be attached.`,
        );

        updateJobs([
          {
            id: job.id,
            resume_tailoring_attempts: attemptsFor(job) + 1,
            resume_tailoring_version: tailor.PLAN_VERSION,
            resume_tailoring_error: (result?.problems || ["no valid answer"]).join(" "),
          },
        ]);
      }
    } catch (error) {
      console.warn(`Resume tailoring failed (${error.message}) - standard resume will be attached.`);
    }
  }
}

const done =
  require.main === module
    ? main().catch((error) => {
        console.warn(`Resume tailoring skipped: ${error.message}`);
      })
    : null;

module.exports = { main, tailorJob, buildPrompt, attemptsFor, awaitingResume, done };
