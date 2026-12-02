const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  chooseRole,
  fileNameForTitle,
  tailorResume,
  loadTemplate,
  buildFrontendResume,
  buildTailoredResume,
} = require("./resume-tailor");

// --- title / variant per role ----------------------------------------------
const role = (title, description = "") => chooseRole({ title, description });

assert.deepStrictEqual(role("Senior Frontend Engineer"), { variant: "frontend", title: "Frontend Developer" });
assert.deepStrictEqual(role("React Developer"), { variant: "frontend", title: "Frontend Developer" });
assert.deepStrictEqual(role("UI Developer"), { variant: "frontend", title: "UI Developer" });
assert.deepStrictEqual(role("Web Developer"), { variant: "frontend", title: "Web Developer" });
assert.deepStrictEqual(role("Full-Stack Engineer", "React and Node.js"), { variant: "fullstack", title: "Full Stack Developer" });
assert.deepStrictEqual(role("Full Stack Developer", "Python and FastAPI"), { variant: "fullstack", title: "Python Full Stack Developer" });

assert.strictEqual(fileNameForTitle("Frontend Developer"), "Shoeb_Shaikh_Frontend_Developer.pdf");

// --- content is only reordered, never invented -----------------------------
const { resume: base } = loadTemplate();
const frontend = buildFrontendResume(base);

const allBullets = new Set(
  [base, frontend].flatMap((r) =>
    r.experience.flatMap((e) => (e.projects || []).flatMap((p) => p.bullets)),
  ),
);
const splitItems = (v) => v.split(/,(?![^(]*\))/).map((s) => s.trim());
const allSkills = new Set(
  [base, frontend].flatMap((r) => r.skills.flatMap(([, v]) => splitItems(v))),
);

const jobs = [
  {
    id: "test-fe",
    title: "Senior Frontend Developer",
    company: "Talabat",
    description:
      "React, TypeScript, Next.js, GraphQL, Webpack, micro frontends, Module Federation, FastAPI, Swagger.",
  },
  {
    id: "test-fs",
    title: "Full Stack Developer",
    company: "Careem",
    description: "React, Python, FastAPI, Django, Formik, Apollo Client, Docker.",
  },
];

for (const job of jobs) {
  const tailored = tailorResume(job, { base, frontend });

  for (const e of tailored.resume.experience) {
    for (const p of e.projects || []) {
      for (const b of p.bullets) {
        assert.ok(allBullets.has(b.text), `invented bullet: ${b.text}`);
      }
    }
  }

  for (const [, value] of tailored.resume.skills) {
    for (const item of splitItems(value)) {
      assert.ok(allSkills.has(item), `invented skill: ${item}`);
    }
  }

  assert.ok(!tailored.fileName.includes(job.company), "company never in file name");
  assert.ok(tailored.resume.summary.startsWith(tailored.role.title));
}

// FastAPI is on the full-stack resume, so a frontend job asking for it gets it.
const fe = tailorResume(jobs[0], { base, frontend });
assert.ok(fe.addedSkills.includes("FastAPI Endpoints & API Contracts") || fe.addedSkills.some((s) => /FastAPI/.test(s)));

// --- render (only where Chrome is installed, e.g. GitHub Actions) -----------
let rendered = false;

try {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "tailor-test-"));

  for (const job of jobs) {
    const result = buildTailoredResume(job, { outDir });

    assert.ok(result.pages >= 1 && result.pages <= 2, `pages: ${result.pages}`);
    assert.strictEqual(path.basename(result.path), result.fileName);
    assert.strictEqual(fs.readFileSync(result.path).subarray(0, 4).toString(), "%PDF");
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  rendered = true;
} catch (error) {
  if (!/Chrome not found/.test(error.message)) {
    throw error;
  }
}

console.log(
  `All resume tailoring tests passed${rendered ? " (PDFs rendered)" : " (PDF rendering skipped: no Chrome here)"}.`,
);
