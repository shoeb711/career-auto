/*
 * Per-job resume tailoring.
 *
 * Builds a PDF from assets/resume-template.html (Shoeb's own HTML resume)
 * for one job. It never writes new content:
 *   - Full Stack roles use the template content as-is (Full Stack resume).
 *   - Frontend / UI / Web roles use the frontend resume content
 *     (assets/resume-frontend.json, taken from the frontend PDF).
 *   - The resume title follows the role (Frontend / Full Stack / Web / UI
 *     Developer) and the file is named after it, never after the company.
 *   - Skills and bullets that match the job are moved first.
 *   - A skill the job asks for is added only if it already appears on one of
 *     Shoeb's two resumes.
 *   - If the result is longer than 2 pages, the least relevant bullets are
 *     hidden until it fits.
 *
 * Rendering uses headless Chrome (no npm dependency). Callers fall back to
 * the fixed PDF if anything here fails.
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
const OUTPUT_DIR = path.join(JOB_AGENT_DIR, "data", "tailored-resumes");

const MAX_PAGES = 2;
const MAX_ADDED_SKILLS = 6;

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

// ------------------------------------------------------- role and title ---

const FULL_STACK = /full[\s-]?stack/i;
const PYTHON_STACK = /\b(python|django|fastapi)\b/i;

/** Pick the resume variant and the title shown under the name. */
function chooseRole(job) {
  const title = String(job.title || "");
  const text = `${title} ${job.description || ""} ${(job.skills || []).join(" ")}`;

  if (FULL_STACK.test(title)) {
    return {
      variant: "fullstack",
      title: PYTHON_STACK.test(text) ? "Python Full Stack Developer" : "Full Stack Developer",
    };
  }

  if (/\bui\b|user interface/i.test(title)) {
    return { variant: "frontend", title: "UI Developer" };
  }

  if (/\bweb (developer|engineer)\b/i.test(title)) {
    return { variant: "frontend", title: "Web Developer" };
  }

  return { variant: "frontend", title: "Frontend Developer" };
}

function fileNameForTitle(title) {
  return `Shoeb_Shaikh_${title.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}.pdf`;
}

/** Swap the role phrase at the start of the summary for the chosen title. */
function retitleSummary(summary, title) {
  return summary.replace(
    /^(Python Full Stack Developer|Full Stack Developer|Frontend Engineer|Frontend Developer)/,
    title,
  );
}

// ------------------------------------------------------------ keywords ---

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "Git (GitHub, GitLab)" -> ["git", "github", "gitlab"]; "React.js" -> ["react"]. */
function skillAliases(item) {
  const inner = (item.match(/\(([^)]*)\)/) || [])[1] || "";
  const base = item.replace(/\([^)]*\)/g, "").trim();

  return [base, ...inner.split(",")]
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value && !/^\d|coverage|basic|familiar|es6/.test(value))
    .map((value) => value.replace(/\.js$/, ""))
    .filter((value, index, all) => value.length > 1 && all.indexOf(value) === index);
}

function mentions(text, alias) {
  const pattern = new RegExp(
    `(^|[^a-z0-9+#])${escapeRegExp(alias)}(\\.js)?(?=$|[^a-z0-9+#])`,
    "i",
  );
  return pattern.test(text);
}

function itemMatches(text, item) {
  return skillAliases(item).some((alias) => mentions(text, alias));
}

function splitItems(value) {
  // split on commas that are not inside parentheses
  return value.split(/,(?![^(]*\))/).map((item) => item.trim()).filter(Boolean);
}

function jobText(job) {
  return [job.title, job.description, ...(job.skills || [])]
    .filter(Boolean)
    .join(" \n ");
}

// ------------------------------------------------------------ tailoring ---

function labelKey(label) {
  return String(label).toLowerCase().split(/[\s&(]/)[0];
}

/**
 * Returns a new resume object tailored to the job (content only reordered,
 * plus skills already present on one of the two resumes).
 */
function tailorResume(job, { base, frontend }) {
  const role = chooseRole(job);
  const source = role.variant === "fullstack" ? base : frontend;
  const other = role.variant === "fullstack" ? frontend : base;
  const resume = JSON.parse(JSON.stringify(source));
  const text = jobText(job);

  resume.title = role.title;
  resume.summary = retitleSummary(resume.summary, role.title);

  // --- skills: matching items first, add missing ones from the other resume
  const present = resume.skills.map(([, value]) => value).join(", ");
  const additions = new Map();
  let added = 0;

  for (const [label, value] of other.skills) {
    for (const item of splitItems(value)) {
      if (added >= MAX_ADDED_SKILLS) break;
      if (!itemMatches(text, item) || itemMatches(present, item)) continue;

      const key = labelKey(label);
      if (!resume.skills.some(([l]) => labelKey(l) === key)) continue;

      additions.set(key, [...(additions.get(key) || []), item]);
      added += 1;
    }
  }

  resume.skills = resume.skills.map(([label, value]) => {
    const items = [...splitItems(value), ...(additions.get(labelKey(label)) || [])];
    const matched = items.filter((item) => itemMatches(text, item));
    const rest = items.filter((item) => !itemMatches(text, item));

    return [label, [...matched, ...rest].join(", ")];
  });

  // --- bullets: within each project, the most relevant first
  const allItems = resume.skills.flatMap(([, value]) => splitItems(value));
  const relevantItems = allItems.filter((item) => itemMatches(text, item));

  const score = (bullet) =>
    relevantItems.filter((item) => itemMatches(bullet, item)).length;

  for (const experience of resume.experience) {
    for (const project of experience.projects || []) {
      // The first bullet of each project is its headline: it stays first.
      const [first, ...rest] = project.bullets.map((bullet, index) => ({
        text: bullet,
        index,
        score: score(bullet),
      }));

      project.bullets = [
        ...(first ? [{ ...first, score: Number.MAX_SAFE_INTEGER }] : []),
        ...rest.sort((a, b) => b.score - a.score || a.index - b.index),
      ].map(({ text: bulletText, score: bulletScore }) => ({
        text: bulletText,
        score: bulletScore,
      }));
    }
  }

  return {
    resume,
    role,
    fileName: fileNameForTitle(role.title),
    addedSkills: [...additions.values()].flat(),
    matchedSkills: relevantItems,
  };
}

/** Hide the lowest-scoring visible bullet (keeps at least 2 per project). */
function hideOneBullet(resume) {
  let candidate = null;

  for (const experience of resume.experience) {
    for (const project of experience.projects || []) {
      const visible = project.bullets.filter((bullet) => !bullet.hidden);
      if (visible.length <= 2) continue;

      const last = visible[visible.length - 1];
      if (!candidate || last.score < candidate.score) {
        candidate = last;
      }
    }
  }

  if (!candidate) return false;
  candidate.hidden = true;
  return true;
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

function injectResume(templateHtml, resume) {
  // Runs right after the template's RESUME block and before its renderer.
  const injection = `</script>
<script>
(function () {
  var data = ${JSON.stringify(resume).replace(/</g, "\\u003c")};
  Object.keys(RESUME).forEach(function (k) { delete RESUME[k]; });
  Object.assign(RESUME, data);
})();
</script>`;

  // Insert right after the script that defines RESUME (not the HTML comment
  // above it, which mentions <script> in plain text).
  const start = templateHtml.search(/<script>\s*const RESUME\s*=/);
  const end = templateHtml.indexOf("</script>", start);

  if (start === -1 || end === -1) {
    throw new Error("RESUME block not found in resume-template.html");
  }

  return templateHtml.slice(0, end) + injection + templateHtml.slice(end + "</script>".length);
}

function countPdfPages(buffer) {
  return (buffer.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) || []).length;
}

function renderPdf(templateHtml, resume, outPath) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "resume-"));
  const htmlPath = path.join(workDir, "resume.html");

  fs.writeFileSync(htmlPath, injectResume(templateHtml, resume), "utf8");

  try {
    execFileSync(
      findChrome(),
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--no-pdf-header-footer",
        "--run-all-compositor-stages-before-draw",
        "--virtual-time-budget=5000",
        `--print-to-pdf=${outPath}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: "pipe", timeout: 60000 },
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  const pdf = fs.readFileSync(outPath);

  if (pdf.subarray(0, 4).toString("ascii") !== "%PDF") {
    throw new Error("Chrome did not produce a valid PDF");
  }

  return countPdfPages(pdf);
}

/** Bullet objects -> what the template renderer expects. */
function toTemplateResume(resume) {
  const copy = JSON.parse(JSON.stringify(resume));

  for (const experience of copy.experience) {
    for (const project of experience.projects || []) {
      project.bullets = project.bullets.map((bullet) =>
        typeof bullet === "string" ? bullet : { text: bullet.text, hidden: Boolean(bullet.hidden) },
      );
    }
  }

  return copy;
}

/**
 * Build the tailored PDF for a job.
 * Returns { path, fileName, title, pages, addedSkills, hiddenBullets }.
 */
function buildTailoredResume(job, options = {}) {
  const { html, resume: base } = loadTemplate();
  const frontend = buildFrontendResume(base);
  const tailored = tailorResume(job, { base, frontend });

  const outDir = options.outDir || OUTPUT_DIR;
  const jobDir = path.join(outDir, String(job.id || "job"));
  fs.mkdirSync(jobDir, { recursive: true });

  // Same file name for every job with this role; one folder per job.
  const outPath = path.join(jobDir, tailored.fileName);

  let pages = renderPdf(html, toTemplateResume(tailored.resume), outPath);
  let hiddenBullets = 0;

  while (pages > MAX_PAGES && hiddenBullets < 12 && hideOneBullet(tailored.resume)) {
    hiddenBullets += 1;
    pages = renderPdf(html, toTemplateResume(tailored.resume), outPath);
  }

  if (pages > MAX_PAGES) {
    throw new Error(`Tailored resume is ${pages} pages (max ${MAX_PAGES})`);
  }

  return {
    path: outPath,
    fileName: tailored.fileName,
    title: tailored.role.title,
    variant: tailored.role.variant,
    pages,
    addedSkills: tailored.addedSkills,
    hiddenBullets,
  };
}

module.exports = {
  chooseRole,
  fileNameForTitle,
  skillAliases,
  itemMatches,
  tailorResume,
  loadTemplate,
  buildFrontendResume,
  buildTailoredResume,
  countPdfPages,
};
