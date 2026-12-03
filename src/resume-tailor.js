/*
 * Per-job resume tailoring (Shoeb's playbook).
 *
 * The AI (run-resume-tailoring.js) writes three things for a job: the header
 * title, a 5-line summary and the skills lines. This module checks and fixes
 * them, applies them to Shoeb's HTML template and renders the PDF:
 *
 *   - Layout, fonts, sections and experience bullets never change.
 *   - Python roles use the experience with the Django CRUD project;
 *     all other roles use the experience with the Farm Management project.
 *   - India roles use the Mumbai header (+91 number) and "Based in Mumbai".
 *   - Summary: starts "[title] with 5 years of experience", only allowed
 *     numbers, ends with the location sentence, exactly 5 rendered lines.
 *   - Skills: fixed lines (Frontend 2 lines, State Management, Forms & APIs,
 *     Testing, DevOps & Tools, General 2 lines, Backend only for full stack
 *     / Python roles). Only skills from assets/skills-inventory.json, with
 *     honest qualifiers. Line counts are measured in Chrome and fixed.
 *   - Exactly 2 pages, measured from the PDF.
 *   - File name from the title, never the company:
 *     Shoeb_Shaikh_Resume_Frontend_Developer.pdf
 *
 * Rendering uses headless Chrome. Callers fall back to the standard PDF if
 * anything here fails.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { pathToFileURL } = require("url");
const { execFileSync } = require("child_process");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");
const TEMPLATE_PATH = path.join(JOB_AGENT_DIR, "assets", "resume-template.html");
const FRONTEND_PATH = path.join(JOB_AGENT_DIR, "assets", "resume-frontend.json");
const INVENTORY_PATH = path.join(JOB_AGENT_DIR, "assets", "skills-inventory.json");
const OUTPUT_DIR = path.join(JOB_AGENT_DIR, "data", "tailored-resumes");

const PLAN_VERSION = 4; // 4: redo resumes that lost skills to the label bug
const PAGES = 2;
const SUMMARY_LINES = 5;

const SKILL_LABELS = [
  "Frontend",
  "State Management",
  "Forms & APIs",
  "Testing",
  "DevOps & Tools",
  "General",
  "Backend",
];

// [min, max] rendered lines per skills line
const LINE_TARGETS = {
  Frontend: [2, 2],
  "State Management": [1, 1],
  "Forms & APIs": [1, 1],
  Testing: [1, 1],
  "DevOps & Tools": [1, 1],
  General: [2, 2],
  Backend: [1, 2],
};

const INDIA_CONTACT = ["Mumbai, India", "+91 9022577562", "shaikhshoeb711@gmail.com"];

// Achievement sentences used to adjust the summary length. Each one is
// used only if its fact also appears in the experience bullets (`proof`).
const SUMMARY_POOL = [
  { key: /AI-powered/i, proof: /AI-powered/i, text: "Built the frontend of AI-powered customer-experience analytics dashboards." },
  { key: /7[–-]10 seconds/, proof: /7[–-]10 seconds/, text: "Cut an API's response time from 7–10 seconds to under 1 second." },
  { key: /RTL/, proof: /RTL/, text: "Delivered Arabic/English RTL interfaces." },
  { key: /Module Federation|micro-frontend/i, proof: /Module Federation/i, text: "Built micro-frontends with Vite Module Federation." },
  { key: /11 client/, proof: /11 client/, text: "Supported Azure production releases across 11 client environments." },
  { key: /Paytm|Razorpay/, proof: /Paytm|Razorpay/, text: "Integrated Paytm and Razorpay payments on a healthcare platform." },
];

function bulletText(resume) {
  return resume.experience
    .flatMap((e) => (e.projects || []).flatMap((p) => [p.name, p.subtitle, p.tech, ...p.bullets]))
    .join(" \n ")
    .replace(/\*\*/g, "");
}

const STOP_CAPS = new Set(["Based", "Built", "Delivered", "Cut", "Supported", "Integrated", "Led", "With", "The", "And", "In", "On", "For", "Of", "To", "Experienced"]);

/**
 * Words in the summary that look like product / domain claims (capitalised
 * words, names with dots, digits or #) and that come from the job
 * description but appear nowhere in the experience or skills.
 */
function unsupportedClaims(summary, job, resume, title) {
  const evidence = [
    bulletText(resume),
    resume.skills.map(([, v]) => v).join(" "),
    title,
    "Dubai Mumbai UAE India",
  ].join(" ").toLowerCase();
  const jd = [job.title, job.company, job.description, ...(job.skills || [])].join(" ").toLowerCase();

  const tokens = String(summary).match(/[A-Za-z][A-Za-z0-9.+#/-]*[A-Za-z0-9+#]/g) || [];

  return [
    ...new Set(
      tokens.filter((token) => {
        const looksLikeName = /^[A-Z]/.test(token) || /[.#\d]/.test(token);
        const lower = token.toLowerCase();

        return (
          looksLikeName &&
          !STOP_CAPS.has(token) &&
          jd.includes(lower) &&
          !evidence.includes(lower.replace(/\.$/, ""))
        );
      }),
    ),
  ];
}

// Only these numbers may appear in a summary (from the achievements list).
const ALLOWED_NUMBERS = new Set(["5", "7", "10", "1", "85", "11", "2"]);

// ------------------------------------------------------------ template ---

function loadTemplate() {
  const html = fs.readFileSync(TEMPLATE_PATH, "utf8");
  const match = html.match(/<script>\s*(const RESUME\s*=[\s\S]*?)<\/script>/);

  if (!match) {
    throw new Error("RESUME block not found in resume-template.html");
  }

  const { RESUME } = vm.runInNewContext(`${match[1]}\n;({ RESUME })`);

  return { html, resume: JSON.parse(JSON.stringify(RESUME)) };
}

/** Experience with the Farm Management project (non-Python roles). */
function buildFrontendResume(base) {
  const frontend = JSON.parse(fs.readFileSync(FRONTEND_PATH, "utf8"));
  const resume = JSON.parse(JSON.stringify(base));

  resume.title = frontend.title;
  resume.summary = frontend.summary;
  resume.skills = frontend.skills;

  for (const job of resume.experience) {
    for (const project of job.projects || []) {
      for (const replacement of frontend.replaceBullets || []) {
        if (project.name !== replacement.project) continue;

        project.bullets = project.bullets.map((bullet) =>
          bullet.startsWith(replacement.startsWith) ? replacement.text : bullet,
        );
      }
    }

    for (const replacement of frontend.replaceProjects || []) {
      if (job.company !== replacement.company) continue;

      job.projects = (job.projects || []).map((project) =>
        project.name === replacement.remove ? replacement.add : project,
      );
    }
  }

  return resume;
}

function buildBaseResume(variant, template = loadTemplate()) {
  // The template itself holds the Python / full-stack experience (Django
  // CRUD project, FastAPI bullet).
  return variant === "python"
    ? JSON.parse(JSON.stringify(template.resume))
    : buildFrontendResume(template.resume);
}

// ------------------------------------------------------- job features ---

function jobText(job) {
  return [job.title, job.description, ...(job.skills || [])].filter(Boolean).join(" \n ");
}

function isPythonJob(job) {
  return /\b(python|django|fastapi|flask)\b/i.test(jobText(job));
}

function isFullStackJob(job) {
  return /full[\s-]?stack/i.test(job.title || "") || isPythonJob(job);
}

const INDIA_PLACES =
  /\b(india|mumbai|bangalore|bengaluru|pune|hyderabad|delhi|noida|gurgaon|gurugram|chennai|kolkata|ahmedabad|navi mumbai|thane)\b/i;

function isIndiaJob(job) {
  return INDIA_PLACES.test(job.location || "");
}

const RELOCATION_CITIES = [
  "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah", "Fujairah", "Al Ain",
  "Riyadh", "Jeddah", "Dammam", "Al Khobar", "Khobar", "Makkah", "Madinah",
  "Doha", "Lusail", "Muscat", "Manama", "Kuwait City", "Kuwait",
];

/** The sentence the summary must end with. */
function locationSentence(job) {
  if (isIndiaJob(job)) {
    return "Based in Mumbai.";
  }

  const location = String(job.location || "");

  if (!/dubai/i.test(location)) {
    const city = RELOCATION_CITIES.find((name) =>
      new RegExp(`\\b${name}\\b`, "i").test(location),
    );

    if (city) {
      return `Based in Dubai, available immediately and open to relocating to ${city}.`;
    }
  }

  return "Based in Dubai, available immediately.";
}

/** Deterministic hard-blocker check on the job title (the AI checks the JD). */
function titleBlockers(job) {
  const title = String(job.title || "").toLowerCase();
  const blockers = [];

  if (/react[\s-]?native/.test(title)) blockers.push("React Native role");
  if (/\bvue/.test(title) && !/react/.test(title)) blockers.push("Vue role");
  if (/angular/.test(title) && !/react|next/.test(title)) blockers.push("Angular role");
  if (/\bjava\b|spring/.test(title)) blockers.push("Java/Spring role");
  if (/salesforce/.test(title)) blockers.push("Salesforce role");
  if (/laravel/.test(title)) blockers.push("Laravel role");
  if (/\b(ui\/ux|ux|product|graphic|visual) designer\b|^designer\b/.test(title)) {
    blockers.push("Design-only role");
  }

  return blockers;
}

// ------------------------------------------------------------- title ---

function cleanTitle(rawTitle, job) {
  let title = String(rawTitle || job.title || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .split(/\s+[-–|@]\s+|\s+at\s+|,\s*/)[0]
    .replace(/\b(ref|req|job id)[\s.:#-]*\w+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (job.company) {
    title = title.replace(new RegExp(escapeRegExp(job.company), "ig"), "").trim();
  }

  if (!/[a-z]/i.test(title) || title.length > 45) {
    title = isFullStackJob(job) ? "Full Stack Developer" : "Frontend Developer";
  }

  return title;
}

function fileNameForTitle(title) {
  const part = title
    .replace(/[^A-Za-z0-9.+#]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return `Shoeb_Shaikh_Resume_${part}.pdf`;
}

// ------------------------------------------------------------ summary ---

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitSentences(text) {
  return String(text)
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .filter(Boolean);
}

/**
 * Validates / normalises the AI summary. Returns { summary, problems }.
 * Fixable things are fixed; the rest become problems for an AI retry.
 */
function normalizeSummary(rawSummary, title, job) {
  const problems = [];
  let sentences = splitSentences(rawSummary);

  // Drop any location sentence the AI wrote; the exact one is appended.
  sentences = sentences.filter((sentence) => !/^based in\b/i.test(sentence));

  if (!sentences.length) {
    return { summary: "", problems: ["The summary is empty."] };
  }

  // Line 1 must start "[title] with 5 years of experience".
  const first = sentences[0];
  const at = first.search(/\bwith 5 years of experience\b/i);

  if (at === -1) {
    problems.push('The first sentence must contain "with 5 years of experience".');
  } else {
    sentences[0] = `${title} ${first.slice(at)}`;
  }

  let summary = [...sentences, locationSentence(job)].join(" ");

  if (/\b(4\+|5\+|around 5|approximately|over 5|more than 5|nearly 5)\b|\b(?!5\b)\d+\+?\s*years?\b/i.test(summary)) {
    problems.push('Always say exactly "5 years" - no other number of years, no "+", "around" or "over".');
  }

  const badNumbers = (summary.match(/\b\d+\b/g) || []).filter((n) => !ALLOWED_NUMBERS.has(n));

  if (badNumbers.length) {
    problems.push(
      `The summary contains numbers that are not in the achievements list (${[
        ...new Set(badNumbers),
      ].join(", ")}). Use only the facts given.`,
    );
  }

  if (/\b(I|my|me)\b/.test(summary)) {
    problems.push("Write the summary without first person (no I / my / me).");
  }

  return { summary, problems };
}

// ------------------------------------------------------------- skills ---

function normalizeSkill(text) {
  let value = String(text)
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9#+]/g, "");

  if (value.length > 2 && value.endsWith("js") && !value.endsWith("nextjs")) {
    value = value.slice(0, -2);
  }

  return value === "nextjs" ? "next" : value;
}

let inventoryCache = null;

function loadInventory() {
  if (inventoryCache) return inventoryCache;

  const data = JSON.parse(fs.readFileSync(INVENTORY_PATH, "utf8"));
  const entries = [];
  const lookup = new Map();

  for (const category of SKILL_LABELS) {
    for (const raw of data[category] || []) {
      const entry = {
        category,
        name: raw.name,
        qualified: /\(/.test(raw.name),
      };

      entries.push(entry);

      for (const alias of [raw.name, ...(raw.aliases || [])]) {
        const key = normalizeSkill(alias);
        if (key && !lookup.has(key)) lookup.set(key, entry);
      }
    }
  }

  inventoryCache = { entries, lookup };
  return inventoryCache;
}

// The AI sometimes glues a line label onto a skill ("Frontend: TypeScript",
// "State Management: Redux") or returns a line as an array. Strip the label
// so the real skill is still recognised instead of being dropped.
const LABEL_PREFIX = /^\s*(Frontend|State Management|Forms\s*&\s*APIs|Testing|DevOps\s*&\s*Tools|General|Backend)\s*:\s*/i;

function splitItems(value) {
  const text = Array.isArray(value) ? value.join(", ") : String(value || "");

  return text
    .split(/,(?![^(]*\))/)
    .map((item) => item.trim().replace(LABEL_PREFIX, "").replace(/\.$/, "").trim())
    .filter(Boolean);
}

/**
 * Keeps only real skills, applies honest qualifiers, removes duplicates and
 * the Backend line for non full-stack roles.
 * Returns { rows: [[label, [items]]], dropped: [] }.
 */
function normalizeSkills(rawSkills, job) {
  const { lookup } = loadInventory();
  const used = new Set();
  const dropped = [];
  const fullStack = isFullStackJob(job);
  const rows = [];

  // Every skill goes on its own category's line (from the inventory),
  // whatever line the AI put it on; the AI's order is kept within a line.
  const byCategory = new Map(SKILL_LABELS.map((label) => [label, []]));

  for (const label of SKILL_LABELS) {
    for (const item of splitItems((rawSkills || {})[label])) {
      const entry = lookup.get(normalizeSkill(item));

      if (!entry) {
        dropped.push(item);
        continue;
      }

      if (used.has(entry.name)) continue;

      if (entry.category === "Backend" && !fullStack) {
        continue; // no Backend line for frontend roles
      }

      used.add(entry.name);

      // Qualified skills are always printed exactly (honest qualifiers);
      // others keep the JD's spelling.
      byCategory.get(entry.category).push({ text: entry.qualified ? entry.name : item, entry });
    }
  }

  for (const label of SKILL_LABELS) {
    if (label === "Backend" && !fullStack) continue;
    rows.push([label, byCategory.get(label)]);
  }

  return { rows, dropped, used };
}

// ------------------------------------------------------------ rendering ---

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/opt/pw-browsers/chromium/chrome-linux64/chrome",
  "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

function findChrome() {
  const chrome = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));

  if (!chrome) {
    throw new Error("Chrome not found for PDF rendering (set CHROME_PATH)");
  }

  return chrome;
}

function hasChrome() {
  return CHROME_CANDIDATES.some((candidate) => fs.existsSync(candidate));
}

const MEASURE_SCRIPT = `<script>
(function () {
  function lines(el) {
    var lh = parseFloat(getComputedStyle(el).lineHeight);
    return Math.round(el.getBoundingClientRect().height / lh);
  }
  document.fonts.ready.then(function () {
    var out = { summary: 0, skills: {} };
    var s = document.querySelector(".summary");
    if (s) out.summary = lines(s);
    document.querySelectorAll(".skills p").forEach(function (p) {
      var b = p.querySelector("b");
      var label = b ? b.textContent.replace(/:\\s*$/, "").trim() : "";
      out.skills[label] = lines(p);
    });
    document.body.setAttribute("data-measure", JSON.stringify(out));
  });
})();
</script>`;

function injectResume(templateHtml, resume, withMeasure = false) {
  const injection = `</script>
<script>
(function () {
  var data = ${JSON.stringify(resume).replace(/</g, "\\u003c")};
  Object.keys(RESUME).forEach(function (k) { delete RESUME[k]; });
  Object.assign(RESUME, data);
})();
</script>`;

  const start = templateHtml.search(/<script>\s*const RESUME\s*=/);
  const end = templateHtml.indexOf("</script>", start);

  if (start === -1 || end === -1) {
    throw new Error("RESUME block not found in resume-template.html");
  }

  let html = templateHtml.slice(0, end) + injection + templateHtml.slice(end + "</script>".length);

  if (withMeasure) {
    const bodyEnd = html.lastIndexOf("</body>");
    html = html.slice(0, bodyEnd) + MEASURE_SCRIPT + html.slice(bodyEnd);
  }

  return html;
}

function runChrome(args, htmlPath) {
  return execFileSync(
    findChrome(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--run-all-compositor-stages-before-draw",
      "--virtual-time-budget=5000",
      ...args,
      pathToFileURL(htmlPath).href,
    ],
    { stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 50 * 1024 * 1024 },
  );
}

function withTempHtml(html, fn) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-"));
  const htmlPath = path.join(workDir, "resume.html");

  fs.writeFileSync(htmlPath, html, "utf8");

  try {
    return fn(htmlPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/** Rendered line counts: { summary, skills: { label: lines } }. */
function measureResume(templateHtml, resume) {
  const dom = withTempHtml(injectResume(templateHtml, resume, true), (htmlPath) =>
    runChrome(["--dump-dom"], htmlPath).toString("utf8"),
  );

  const match = dom.match(/data-measure="([^"]*)"/);

  if (!match) {
    throw new Error("Could not measure the resume layout");
  }

  return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
}

function countPdfPages(buffer) {
  return (buffer.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) || []).length;
}

function renderPdf(templateHtml, resume, outPath) {
  withTempHtml(injectResume(templateHtml, resume), (htmlPath) =>
    runChrome(["--no-pdf-header-footer", `--print-to-pdf=${outPath}`], htmlPath),
  );

  const pdf = fs.readFileSync(outPath);

  if (pdf.subarray(0, 4).toString("ascii") !== "%PDF") {
    throw new Error("Chrome did not produce a valid PDF");
  }

  return countPdfPages(pdf);
}

// ------------------------------------------------------- plan -> resume ---

function resumeFromPlan(plan, template = loadTemplate()) {
  const resume = buildBaseResume(plan.variant, template);

  resume.title = plan.title;
  resume.summary = plan.summary;
  resume.skills = plan.skills.map(([label, items]) => [label, items.join(", ")]);

  if (plan.india) {
    resume.contactLines = [INDIA_CONTACT, ...(resume.contactLines || []).slice(1)];
  }

  return resume;
}

/**
 * Checks the AI's draft, fixes what can be fixed deterministically
 * (skills line lengths, summary length with real achievement sentences),
 * measures the layout and renders the PDF.
 *
 * Returns { ok, plan, problems, pdfPath, pages, dropped }.
 * `problems` is feedback for another AI attempt when ok is false.
 */
function finalizePlan(job, draft, options = {}) {
  const template = loadTemplate();
  const title = cleanTitle(draft.title, job);
  const { summary, problems } = normalizeSummary(draft.summary, title, job);
  const { rows, dropped, used } = normalizeSkills(draft.skills, job);
  const { entries } = loadInventory();

  const plan = {
    version: PLAN_VERSION,
    variant: isPythonJob(job) ? "python" : "frontend",
    india: isIndiaJob(job),
    title,
    summary,
    skills: rows.map(([label, items]) => [label, items.map((item) => item.text)]),
    fileName: fileNameForTitle(title),
  };

  // Rule: every claim in the summary must also be in the experience bullets.
  const claims = unsupportedClaims(summary, job, resumeFromPlan(plan, template), title);

  if (claims.length) {
    problems.push(
      `The summary copies claims from the job description that are not in the experience bullets: ${claims.join(", ")}. Use only facts from the experience bullets.`,
    );
  }

  if (problems.length) {
    return { ok: false, plan, problems, dropped };
  }

  // --- skills lines: fit each to its target number of lines ------------
  const closed = new Set();
  let measured = measureResume(template.html, resumeFromPlan(plan, template));

  for (let round = 0; round < 30; round += 1) {
    let changed = false;

    plan.skills.forEach(([label, items], index) => {
      const [min, max] = LINE_TARGETS[label];
      const lines = measured.skills[label] || 0;

      if (lines > max && items.length > 3) {
        items.pop();
        closed.add(label); // it was too long: stop growing it
        changed = true;
      } else if (lines < min && !closed.has(label)) {
        // Too short: add more of his real skills from the same category.
        const next = entries.find(
          (entry) => entry.category === label && !used.has(entry.name),
        );

        if (next) {
          used.add(next.name);
          items.push(next.name);
          changed = true;
        } else {
          closed.add(label);
        }
      }

      plan.skills[index] = [label, items];
    });

    if (!changed) break;
    measured = measureResume(template.html, resumeFromPlan(plan, template));
  }

  // --- summary: exactly 5 lines ----------------------------------------
  const location = locationSentence(job);

  for (let round = 0; round < 6 && measured.summary !== SUMMARY_LINES; round += 1) {
    const sentences = splitSentences(plan.summary).filter((s) => s !== location);

    if (measured.summary > SUMMARY_LINES && sentences.length > 2) {
      sentences.splice(sentences.length - 1, 1); // drop the last achievement
    } else if (measured.summary < SUMMARY_LINES) {
      const bullets = bulletText(resumeFromPlan(plan, template));
      const extra = SUMMARY_POOL.find(
        (item) => item.proof.test(bullets) && !item.key.test(plan.summary),
      );
      if (!extra) break;
      sentences.push(extra.text);
    } else {
      break;
    }

    plan.summary = [...sentences, location].join(" ");
    measured = measureResume(template.html, resumeFromPlan(plan, template));
  }

  const lineProblems = [];

  if (measured.summary !== SUMMARY_LINES) {
    lineProblems.push(
      `The summary renders as ${measured.summary} lines; it must be exactly ${SUMMARY_LINES}. ` +
        `Write it ${measured.summary > SUMMARY_LINES ? "shorter" : "longer"} (about ${
          options.summaryChars || 540
        } characters).`,
    );
  }

  for (const [label] of plan.skills) {
    const [min, max] = LINE_TARGETS[label];
    const lines = measured.skills[label] || 0;

    if (lines > max) {
      lineProblems.push(`Skills line "${label}" is ${lines} lines; it must be at most ${max}.`);
    }
  }

  if (lineProblems.length) {
    return { ok: false, plan, problems: lineProblems, dropped, measured };
  }

  // --- render: exactly 2 pages ------------------------------------------
  const pdfPath = planPdfPath(job, plan, options.outDir);
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true });

  const pages = renderPdf(template.html, resumeFromPlan(plan, template), pdfPath);

  if (pages !== PAGES) {
    return {
      ok: false,
      plan,
      problems: [`The resume is ${pages} pages; it must be exactly ${PAGES}. Keep the summary and skills lines to their exact lengths.`],
      dropped,
      measured,
    };
  }

  return { ok: true, plan, problems: [], pdfPath, pages, dropped, measured };
}

function planPdfPath(job, plan, outDir = OUTPUT_DIR) {
  return path.join(outDir, String(job.id || "job"), plan.fileName);
}

/** Render a stored plan (re-uses the PDF if it already exists). */
function renderPlan(job, plan, options = {}) {
  if (!plan || plan.version !== PLAN_VERSION) {
    throw new Error("No tailored resume plan for this job");
  }

  const pdfPath = planPdfPath(job, plan, options.outDir);

  if (!fs.existsSync(pdfPath)) {
    fs.mkdirSync(path.dirname(pdfPath), { recursive: true });

    const template = loadTemplate();
    const pages = renderPdf(template.html, resumeFromPlan(plan, template), pdfPath);

    if (pages !== PAGES) {
      throw new Error(`Tailored resume rendered as ${pages} pages`);
    }
  }

  return { path: pdfPath, fileName: plan.fileName, title: plan.title };
}

/** Text the AI gets about the line lengths (from the real layout). */
const LENGTH_HINTS = {
  SUMMARY_CHARS: "540",
  FRONTEND_CHARS: "200",
  ONE_LINE_CHARS: "95",
  GENERAL_CHARS: "200",
};

module.exports = {
  PLAN_VERSION,
  SKILL_LABELS,
  LENGTH_HINTS,
  loadTemplate,
  loadInventory,
  buildBaseResume,
  isPythonJob,
  isFullStackJob,
  isIndiaJob,
  locationSentence,
  titleBlockers,
  cleanTitle,
  fileNameForTitle,
  normalizeSummary,
  normalizeSkills,
  normalizeSkill,
  unsupportedClaims,
  bulletText,
  measureResume,
  finalizePlan,
  renderPlan,
  resumeFromPlan,
  hasChrome,
  countPdfPages,
};
