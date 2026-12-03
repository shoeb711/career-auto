/*
 * Resume tailoring rules (Shoeb's playbook). Rendering checks run only
 * where Chrome is installed (GitHub Actions has it); the rest always runs.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tailor = require("./resume-tailor");
const { tailorJob, attemptsFor } = require("./run-resume-tailoring");

// ---------------------------------------------------------------- rules ---

// Attempts reset when the plan version changes (old resumes get redone).
assert.strictEqual(attemptsFor({ resume_tailoring_attempts: 2 }), 0);
assert.strictEqual(attemptsFor({ resume_tailoring_attempts: 2, resume_tailoring_version: tailor.PLAN_VERSION }), 2);

assert.deepStrictEqual(tailor.titleBlockers({ title: "Senior React Native Developer" }), ["React Native role"]);
assert.deepStrictEqual(tailor.titleBlockers({ title: "Angular Developer" }), ["Angular role"]);
assert.deepStrictEqual(tailor.titleBlockers({ title: "Java Spring Boot Engineer" }), ["Java/Spring role"]);
assert.deepStrictEqual(tailor.titleBlockers({ title: "UI/UX Designer" }), ["Design-only role"]);
assert.deepStrictEqual(tailor.titleBlockers({ title: "Frontend Developer (React/Angular)" }), []);
assert.deepStrictEqual(tailor.titleBlockers({ title: "JavaScript Developer" }), []);

assert.strictEqual(
  tailor.cleanTitle("Senior React.js Developer (Dubai) - Ref 123", { title: "x", company: "Acme" }),
  "Senior React.js Developer",
);
assert.strictEqual(
  tailor.fileNameForTitle("Senior React.js Developer"),
  "Shoeb_Shaikh_Resume_Senior_React.js_Developer.pdf",
);
assert.strictEqual(tailor.fileNameForTitle("Frontend Developer"), "Shoeb_Shaikh_Resume_Frontend_Developer.pdf");

assert.strictEqual(tailor.locationSentence({ location: "Dubai, UAE" }), "Based in Dubai, available immediately.");
assert.strictEqual(
  tailor.locationSentence({ location: "Riyadh, Saudi Arabia" }),
  "Based in Dubai, available immediately and open to relocating to Riyadh.",
);
assert.strictEqual(tailor.locationSentence({ location: "Pune, India" }), "Based in Mumbai.");

const bad = tailor.normalizeSummary(
  "Frontend Developer with 6+ years of experience in React. Improved load time by 40%.",
  "Frontend Developer",
  { location: "Dubai" },
);
assert.ok(bad.problems.length >= 2, "wrong years and invented numbers are rejected");

const good = tailor.normalizeSummary(
  "React Developer with 5 years of experience building React apps. Based in Abu Dhabi.",
  "Senior React.js Developer",
  { location: "Dubai" },
);
assert.deepStrictEqual(good.problems, []);
assert.ok(good.summary.startsWith("Senior React.js Developer with 5 years of experience"));
assert.ok(good.summary.endsWith("Based in Dubai, available immediately."));

const skills = tailor.normalizeSkills(
  {
    Frontend: "ReactJS, Vue, Next.js, TypeScript",
    "DevOps & Tools": "Docker, Kubernetes, Git",
    General: "Angular",
    Backend: "Node.js",
  },
  { title: "Frontend Engineer", description: "React" },
);
const flat = skills.rows.flatMap(([, items]) => items.map((i) => i.text));
assert.ok(flat.includes("ReactJS"), "JD spelling kept");
assert.ok(flat.includes("Docker (basic)"), "honest qualifier applied");
assert.ok(flat.includes("Angular (maintenance)"), "honest qualifier applied");
assert.ok(!flat.includes("Vue") && !flat.includes("Kubernetes"), "skills he doesn't have are dropped");
assert.ok(!skills.rows.some(([label]) => label === "Backend"), "no Backend line for frontend roles");

// Rule: a skill always stays on its own category line.
const moved = tailor.normalizeSkills(
  { Frontend: "React.js, Jest, Docker, SSE", Testing: "TypeScript" },
  { title: "Frontend Engineer", description: "React" },
);
const lineOf = (name) => moved.rows.find(([, items]) => items.some((i) => i.text === name))?.[0];
assert.strictEqual(lineOf("Jest"), "Testing");
assert.strictEqual(lineOf("Docker (basic)"), "DevOps & Tools");
assert.strictEqual(lineOf("TypeScript"), "Frontend");
assert.strictEqual(lineOf("SSE"), "Forms & APIs", "new skill SSE/WebSockets is on the APIs line");

// A line label glued onto a skill, or a line sent as an array, still counts.
{
  const glued = tailor.normalizeSkills(
    { Frontend: "Frontend: TypeScript, React.js", "State Management": ["State Management: Redux", "Zustand"] },
    { title: "Frontend Engineer", description: "React" },
  );
  const gluedFlat = glued.rows.flatMap(([, items]) => items.map((i) => i.text));
  assert.ok(gluedFlat.includes("TypeScript") && gluedFlat.includes("Redux") && gluedFlat.includes("Zustand"));
  assert.deepStrictEqual(glued.dropped, []);
}

// New skills he has: Azure OpenAI, SSE/WebSockets, Vercel AI SDK.
const added = tailor.normalizeSkills(
  { General: "Azure OpenAI", Frontend: "Vercel AI SDK", "Forms & APIs": "WebSockets" },
  { title: "Frontend Engineer", description: "x" },
);
assert.deepStrictEqual(added.dropped, []);

// Rule: no domain/product claims copied from the JD into the summary.
{
  const base = tailor.buildBaseResume("frontend");
  const job = { title: "Frontend Engineer", company: "PayCo", description: "Build our FinTech trading platform with React" };
  const claims = tailor.unsupportedClaims(
    "Frontend Engineer with 5 years of experience building FinTech trading platforms with React. Based in Dubai, available immediately.",
    job, base, "Frontend Engineer",
  );
  assert.deepStrictEqual(claims, ["FinTech"]);
  assert.deepStrictEqual(
    tailor.unsupportedClaims(
      "Frontend Engineer with 5 years of experience in React. Built the frontend of AI-powered customer-experience analytics dashboards. Based in Dubai, available immediately.",
      job, base, "Frontend Engineer",
    ),
    [],
  );
}

// ------------------------------------------------------------ rendering ---

const frontendDraft = {
  fit: { hard_blockers: [] },
  title: "Senior React.js Developer (Dubai) - Ref 123",
  summary:
    "Senior React.js Developer with 5 years of experience building production web applications with ReactJS, Next.js, TypeScript and Redux Toolkit. " +
    "Built micro-frontends with Vite Module Federation and screens on a shared Storybook component library. " +
    "Built the frontend of AI-powered customer-experience analytics dashboards and delivered Arabic/English RTL interfaces. " +
    "Cut an API's response time from 7–10 seconds to under 1 second. Based in Dubai.",
  skills: {
    Frontend: "ReactJS, Next.js, TypeScript, JavaScript (ES6+), HTML5, CSS3, Tailwind CSS, Vue, Styled Components, Storybook, Micro Frontends, Module Federation",
    "State Management": "Redux Toolkit, Zustand, TanStack Query, Context API, React Router",
    "Forms & APIs": "REST APIs, GraphQL, React Hook Form, Zod, Axios, JWT Auth, Postman",
    Testing: "Jest, React Testing Library, Vitest, Unit Testing",
    "DevOps & Tools": "Git, GitHub, CI/CD, Docker, Kubernetes, Jenkins, Vite, Webpack",
    General: "Performance Optimization, Accessibility (WCAG), RTL/LTR, Agile/Scrum, Code Reviews",
    Backend: "Node.js",
  },
};

const pythonDraft = {
  fit: { hard_blockers: [] },
  title: "Python Full Stack Developer",
  summary:
    "Python Full Stack Developer with 5 years of experience across React, Next.js, TypeScript, Python and FastAPI. " +
    "Built React and ApexCharts dashboards for an AI-powered CX analytics platform and contributed FastAPI endpoints and API contracts. " +
    "Supported Azure production releases across 11 client environments and built ASP.NET Core APIs.",
  skills: {
    Frontend: "React.js, Next.js, TypeScript, JavaScript (ES6+), HTML5, CSS3, Tailwind CSS",
    "State Management": "Redux Toolkit, TanStack Query, Context API",
    "Forms & APIs": "REST APIs, Swagger, Postman, GraphQL",
    Testing: "Jest, Vitest, React Testing Library",
    "DevOps & Tools": "Git, CI/CD, Azure, Docker",
    General: "Agile/Scrum, Code Reviews",
    Backend: "Python, FastAPI, Django, SQL, MySQL, Node.js",
  },
};

let rendered = false;

(async () => {
  // Fit check via the AI -> blocked, no resume.
  const blocked = await tailorJob(
    { id: "b", title: "Software Engineer", description: "Core stack: Java and Spring Boot" },
    async () => JSON.stringify({ fit: { hard_blockers: ["Core stack is Java/Spring"] } }),
  );
  assert.strictEqual(blocked.blocked, true);

  if (tailor.hasChrome()) {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "tailor-test-"));

    const fe = tailor.finalizePlan(
      { id: "fe", title: "Senior React.js Developer", company: "Acme", location: "Dubai, UAE", description: "ReactJS, Next.js, Redux Toolkit" },
      frontendDraft,
      { outDir },
    );

    assert.ok(fe.ok, JSON.stringify(fe.problems));
    assert.strictEqual(fe.pages, 2);
    assert.strictEqual(fe.measured.summary, 5);
    assert.strictEqual(fe.measured.skills.Frontend, 2);
    assert.strictEqual(fe.measured.skills.General, 2);
    for (const label of ["State Management", "Forms & APIs", "Testing", "DevOps & Tools"]) {
      assert.strictEqual(fe.measured.skills[label], 1, label);
    }
    assert.strictEqual(fe.measured.skills.Backend, undefined);
    assert.strictEqual(fe.plan.title, "Senior React.js Developer");
    assert.strictEqual(fe.plan.fileName, "Shoeb_Shaikh_Resume_Senior_React.js_Developer.pdf");
    assert.ok(fe.plan.summary.endsWith("Based in Dubai, available immediately."));
    assert.ok(fe.dropped.includes("Vue") && fe.dropped.includes("Kubernetes"));
    assert.ok(fs.existsSync(fe.pdfPath));

    const fullResume = tailor.resumeFromPlan(fe.plan);
    const projects = fullResume.experience.flatMap((e) => e.projects.map((p) => p.name));
    assert.ok(projects.includes("Farm Management System"), "non-Python role keeps Farm Management");

    const py = tailor.finalizePlan(
      { id: "py", title: "Python Full Stack Developer", company: "Beta", location: "Riyadh, Saudi Arabia", description: "React, Python, FastAPI, Django" },
      pythonDraft,
      { outDir },
    );

    assert.ok(py.ok, JSON.stringify(py.problems));
    assert.strictEqual(py.measured.summary, 5);
    const pyResume = tailor.resumeFromPlan(py.plan);
    const pyProjects = pyResume.experience.flatMap((e) => e.projects.map((p) => p.name));
    assert.ok(pyProjects.includes("Operations CRUD Application"), "Python role swaps in the Django CRUD project");
    assert.ok(!pyProjects.includes("Farm Management System"));
    assert.ok(py.plan.skills.some(([label, items]) => label === "Backend" && items.includes("Python (Django REST Framework, early career)")));
    assert.ok(py.plan.summary.endsWith("open to relocating to Riyadh."));

    const india = tailor.finalizePlan(
      { id: "in", title: "Frontend Developer", company: "Gamma", location: "Mumbai, India", description: "React" },
      { ...frontendDraft, title: "Frontend Developer" },
      { outDir },
    );
    assert.ok(india.ok, JSON.stringify(india.problems));
    const indiaResume = tailor.resumeFromPlan(india.plan);
    assert.deepStrictEqual(indiaResume.contactLines[0], ["Mumbai, India", "+91 9022577562", "shaikhshoeb711@gmail.com"]);
    assert.ok(india.plan.summary.endsWith("Based in Mumbai."));

    // Saved plan renders again identically (Gmail step).
    fs.rmSync(fe.pdfPath);
    const again = tailor.renderPlan({ id: "fe" }, fe.plan, { outDir });
    assert.ok(fs.existsSync(again.path));

    fs.rmSync(outDir, { recursive: true, force: true });
    rendered = true;
  }

  console.log(
    `All resume tailoring tests passed${rendered ? " (PDFs rendered and measured)" : " (rendering skipped: no Chrome here)"}.`,
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
