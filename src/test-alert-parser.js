const assert = require("assert");
const { parseAlertEmail, parseAge } = require("./alert-parser");

const date = "2026-12-02T10:00:00.000Z";

// --- LinkedIn: card link wrapping title + "Company · Location (mode)" ------
const linkedin = parseAlertEmail({
  from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
  date,
  html: `
  <a href="https://www.linkedin.com/comm/jobs/search-results/?x=1">Your job alert for Frontend Engineer React</a>
  <a href="https://www.linkedin.com/comm/jobs/view/4496265387/?trk=a&amp;b=2"><img src="x"></a>
  <a href="https://www.linkedin.com/comm/jobs/view/4496265387/?trk=b"><table><tr><td>
    <a href="https://www.linkedin.com/comm/jobs/view/4496265387/">Frontend Engineer</a>
  </td></tr><tr><td><p>RIME | &#1585;&#1575;&#1610;&#1605; &middot; Riyadh (On-site)</p></td></tr>
  <tr><td>4 connections</td></tr></table></a>
  <a href="https://www.linkedin.com/comm/jobs/alerts">Manage alerts</a>`
    .replace(/&middot;/g, "·"),
});

assert.strictEqual(linkedin.length, 1);
assert.strictEqual(linkedin[0].title, "Frontend Engineer");
assert.strictEqual(linkedin[0].company, "RIME | رايم");
assert.strictEqual(linkedin[0].location, "Riyadh");
assert.strictEqual(linkedin[0].work_mode, "On-site");
assert.strictEqual(
  linkedin[0].job_url,
  "https://www.linkedin.com/jobs/view/4496265387/",
);

// --- Indeed: title in the link, company / location / age after it ---------
const indeed = parseAlertEmail({
  from: "Indeed <donotreply@jobalert.indeed.com>",
  date,
  html: `
  <a href="https://cts.indeed.com/v3/abc">Find Jobs</a>
  <a href="https://ae.indeed.com/pagead/clk/dl?mo=r&amp;ad=xyz">Senior Full Stack Developer -TypeScript, React and Node.js</a>
  <div>INTELLIGENT BUSINESS TECHNOLOGIES LLC</div><div>Dubai</div>
  <div>AED10,000 - AED15,000 a month</div><div>Easily apply</div><div>3 days ago</div>
  <a href="https://ae.indeed.com/rc/clk/dl?jk=abc123&amp;from=ja">Full Stack Developer</a>
  <div>PulseMediaNL</div><div>Dubai</div><div>Easily apply</div><div>Just posted</div>
  <a href="https://ae.indeed.com/jobs?q=react">View all jobs</a>`,
});

assert.strictEqual(indeed.length, 2);
assert.strictEqual(indeed[0].company, "INTELLIGENT BUSINESS TECHNOLOGIES LLC");
assert.strictEqual(indeed[0].location, "Dubai");
assert.strictEqual(indeed[0].posted_date, "2026-11-29");
assert.strictEqual(indeed[1].job_url, "https://ae.indeed.com/viewjob?jk=abc123");
assert.strictEqual(indeed[1].posted_date, "2026-12-02");

// --- Bayt / GulfTalent: one card link with all lines ----------------------
const gulftalent = parseAlertEmail({
  from: "GulfTalent Jobs <jobs@gulftalent.com>",
  date,
  html: `
  <a href="https://www.gulftalent.com/candidates/home">Shoeb</a>
  <a href="https://www.gulftalent.com/uae/jobs/frontend-developer-react-661373?utm=1">
    <div>Frontend Developer (React)</div><div>Acme Tech</div><div>UAE</div>
    <div>1 day ago</div><div>Apply now</div></a>
  <a href="https://www.gulftalent.com/candidates/recommended-jobs">See all jobs</a>`,
});

assert.strictEqual(gulftalent.length, 1);
assert.deepStrictEqual(
  [gulftalent[0].title, gulftalent[0].company, gulftalent[0].location],
  ["Frontend Developer (React)", "Acme Tech", "UAE"],
);
assert.strictEqual(
  gulftalent[0].job_url,
  "https://www.gulftalent.com/uae/jobs/frontend-developer-react-661373",
);
assert.strictEqual(gulftalent[0].posted_date, "2026-12-01");

const bayt = parseAlertEmail({
  from: "Bayt.com <notify@bayt.com>",
  date,
  html: `<a href="https://www.bayt.com/en/uae/jobs/react-developer-75499994/?x=1">
    <p>React Developer</p><p>Duncan &amp; Ross</p><p>UAE</p><p>5 days ago</p></a>`,
});

assert.strictEqual(bayt.length, 1);
assert.strictEqual(bayt[0].company, "Duncan & Ross");

// --- Naukrigulf: tracking links, 5-line cards, footer links ignored -------
const naukrigulf = parseAlertEmail({
  from: "Naukrigulf <recommendedjobs@naukrigulf.com>",
  date,
  html: `
  <a href="https://ccs-tracking.naukrigulf.com/?u=1">Get app</a>
  <a href="https://ccs-tracking.naukrigulf.com/?u=2"><div>Strapi Developer</div>
    <div>Dicetek LLC</div><div>4 - 8 Years</div>
    <div>Dubai - United Arab Emirates (UAE)</div><div>Easy Apply</div></a>
  <div>5d</div>`,
});

assert.strictEqual(naukrigulf.length, 1);
assert.strictEqual(naukrigulf[0].experience_required, "4 - 8 Years");
assert.strictEqual(naukrigulf[0].location, "Dubai - United Arab Emirates (UAE)");
assert.strictEqual(naukrigulf[0].posted_date, "2026-11-27");

// --- Unknown sender -> nothing --------------------------------------------
assert.deepStrictEqual(
  parseAlertEmail({ from: "someone@example.com", date, html: "<a href='x'>y</a>" }),
  [],
);

assert.strictEqual(
  parseAge("16 Nov", date).toISOString().slice(0, 10),
  "2026-11-16",
);

console.log("All alert parser tests passed.");
