# Career Ops

An AI job-hunt agent that runs on its own twice a day. It finds frontend job openings in the GCC, decides which ones are a real fit, builds a tailored resume for each one, finds people at the company, and sends them a short referral-request email with that resume attached.

It runs on GitHub Actions on a schedule, uses only free AI tiers, and keeps its memory in a JSON file committed back to the repo, so nobody gets emailed twice.

## What it does, step by step

`src/run-all.js` runs these steps in order. A step that fails is logged and the rest keep going.

| # | Step | What happens | AI used |
|---|------|--------------|---------|
| 1 | Job Discovery | The [Hermes](https://github.com/NousResearch/hermes-agent) agent searches the web for frontend / React / Next.js roles in the UAE and GCC | Hermes agent (web search) |
| 2 | Job Alerts | Reads forwarded job-alert emails (LinkedIn, Indeed, Bayt, GulfTalent, Naukrigulf) over IMAP and parses the jobs out of them | Hermes (to enrich a job from its page) |
| 3 | Job Validation | Checks location (GCC only), job type (full-time, contract and part-time allowed; internships and freelance blocked), posting date (last 72 hours, or undated on a company/ATS page) and role title | Rules |
| 4 | Job Relevance | Scores each job against the candidate profile and keeps only real fits | Direct LLM call |
| 5 | Resume Tailoring | Builds a 2-page tailored resume PDF per job (see below) | Direct LLM call + headless Chrome |
| 6 | Contact Discovery | Finds recruiters, engineering managers and engineers at the company | Hermes agent (web search) |
| 7 | Contact Validation | Keeps only contacts with a verified work email | Rules |
| 8 | Referral Outreach | Writes a short, quick-scan referral email per contact | Template + profile |
| 9 | Outreach Validation | Checks the email: signature with contact details, no emojis, mentions the attached resume | Rules |
| 10 | Gmail Outreach | Sends through Gmail SMTP, with a daily cap and a cooldown per person | None |

## Resume tailoring

The AI only writes three things: the header title, a 5-line summary and the skills lines. The code then checks everything before it renders a PDF:

- **Fit check first.** If the core stack is one the candidate has never used (for example Java/Spring, Vue, React Native), the job is marked `blocked_fit_check` and gets no email.
- **No invented claims.** Every claim in the summary has to appear in the real experience bullets. Domain claims copied from the job description are rejected, and so are wrong years of experience or made-up numbers.
- **Only real skills.** Skills come from `assets/skills-inventory.json`. Anything not in it is dropped, honest qualifiers are kept (such as "Docker (basic)"), and each skill stays on its own category line.
- **Exact layout.** The renderer measures the result in headless Chrome: exactly 2 pages, a 5-line summary, and a fixed number of lines per skills row. If a check fails, the AI gets the list of problems and tries again (up to 3 attempts). If it still fails, the standard resume is attached instead.
- Variants for Python roles and India roles, and file names based on the role title, never the company name.

## Safety rails

- **Dry run** (`CAREER_OPS_DRY_RUN=true`): builds every email into a preview artifact and sends nothing.
- **Daily cap**: `MAX_EMAILS_PER_DAY`, 10 by default.
- **Recipient cooldown**: nobody is emailed twice within `OUTREACH_COOLDOWN_DAYS` (365 by default).
- **Job history**: jobs already emailed are skipped. Jobs that were found but never emailed are re-checked on later runs.
- **Verified emails only**: contacts without a verified address are held as `blocked_no_verified_email`. The agent never guesses addresses.
- **Reply-To**: replies go to the candidate's main inbox, not the sending account.

## AI models (free tiers only)

Text-only steps (relevance, resume tailoring) call the model directly. They try, in order: Gemini Flash, then Gemini Flash-Lite, then Groq, then the Hermes agent as a last resort. A model that hits its daily quota is skipped for the rest of the run. Web-search steps use the Hermes agent with Gemini Flash-Lite, and Groq as backup. See `src/ai-direct.js` and `config/hermes-config.yaml`.

## Running it

It runs on GitHub Actions (`.github/workflows/career-ops.yml`):

- **Schedule**: 08:23 and 16:23 Dubai time.
- **Manually**: Actions → Career Ops Automation → Run workflow (the `dry_run` box is ticked by default).

### Secrets and variables

| Name | Type | Purpose |
|------|------|---------|
| `GEMINI_API_KEY` | Secret | Google AI Studio key (free tier) |
| `GROQ_API_KEY` | Secret | Groq key (free tier, fallback) |
| `OPENROUTER_API_KEY` | Secret | OpenRouter key (fallback) |
| `GMAIL_APP_PASSWORD` | Secret | App password of the sending Gmail account |
| `GMAIL_USER` | Variable | Sending Gmail address |
| `CAREER_OPS_DRY_RUN` | Variable | `true` = preview only, `false` = send |
| `MAX_EMAILS_PER_DAY` | Variable | Optional, default 10 |
| `OUTREACH_COOLDOWN_DAYS` | Variable | Optional, default 365 |

### Locally

```bash
npm ci
node src/run-all.js          # full pipeline (needs Hermes installed and the keys above)
for t in src/test-*.js; do node "$t"; done   # tests
```

## Project layout

```
src/
  run-all.js                 pipeline entry point
  run-*.js                   one file per step
  ai-direct.js               direct LLM calls with fallbacks
  hermes-runtime.js          runs the Hermes agent
  resume-tailor.js           resume checks, measuring and PDF rendering
  mail-imap.js, send-gmail.js  Gmail IMAP / SMTP
  job-state.js, job-history.js persistent state and de-duplication
  test-*.js                  tests
prompts/                     prompts for each AI step
assets/                      resume template, skills inventory
config/hermes-config.yaml    Hermes model and fallback configuration
data/                        candidate profile and job-state.json (the agent's memory)
```

## Built with

Node.js, the [Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research, Google Gemini, Groq, headless Chrome, Nodemailer / ImapFlow, and GitHub Actions. Developed with Claude as a coding assistant.

Author: Shoeb Shaikh ([github.com/shoeb711](https://github.com/shoeb711))
