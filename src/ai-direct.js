/*
 * Direct AI calls for the text-only steps (job relevance, resume tailoring).
 *
 * Those steps only send text and want JSON back - no web search - so they
 * don't need the full Hermes agent, which is slow to start and sends a much
 * bigger prompt. Order tried:
 *   1. Gemini Flash      (AI Studio free tier: only ~20 requests/day, best quality)
 *   2. Gemini Flash-Lite (AI Studio free tier: ~500 requests/day)
 *   3. Groq              (GROQ_API_KEY)
 *   4. the Hermes agent (old path), so a run never ends up worse than before
 * A model that hits its daily quota is skipped for the rest of the run.
 *
 * Same signature as invokeHermes(prompt, options) -> Promise<string>.
 */
const TIMEOUT_MS = 120000;

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

function geminiModel() {
  return process.env.GEMINI_MODEL || "gemini-3.8-flash";
}

function geminiLiteModel() {
  return process.env.GEMINI_LITE_MODEL || "gemini-3.1-flash-lite";
}

// Models that hit their daily quota in this run; skipped from then on.
const exhausted = new Set();

function providers() {
  return [
    {
      name: "Gemini",
      url: GEMINI_URL,
      key: process.env.GEMINI_API_KEY,
      model: geminiModel(),
      // Flash sometimes thinks for minutes; give up sooner and use Flash-Lite.
      timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 75000,
    },
    { name: "Gemini Lite", url: GEMINI_URL, key: process.env.GEMINI_API_KEY, model: geminiLiteModel() },
    {
      name: "Groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
    },
  ].filter((p) => p.key && String(p.key).trim());
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callOnce(provider, prompt, fetchImpl) {
  const controller = new AbortController();
  const timeoutMs = provider.timeoutMs || TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(provider.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${String(provider.key).trim()}`,
      },
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      }),
      signal: controller.signal,
    });

    const text = await response.text();

    if (!response.ok) {
      const error = new Error(`${provider.name} HTTP ${response.status}: ${text.slice(0, 300)}`);
      error.status = response.status;
      error.retryAfter = Number(response.headers?.get?.("retry-after")) || 0;
      error.daily = response.status === 429 && /per ?day|PerDay|current quota/i.test(text);
      throw error;
    }

    const content = JSON.parse(text)?.choices?.[0]?.message?.content;

    if (!content || !String(content).trim()) {
      throw new Error(`${provider.name} returned an empty answer`);
    }

    return String(content);
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`${provider.name} timed out after ${timeoutMs / 1000}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Rate limits (429) and server errors (5xx) get two short retries.
async function callWithRetry(provider, prompt, fetchImpl, wait) {
  let lastError;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await callOnce(provider, prompt, fetchImpl);
    } catch (error) {
      lastError = error;
      // A daily quota won't come back within this run: no point waiting.
      const retryable = (error.status === 429 && !error.daily) || (error.status >= 500 && error.status < 600);
      if (!retryable || attempt === 2) break;
      await wait(Math.min(Math.max(error.retryAfter * 1000, 15000), 60000));
    }
  }

  throw lastError;
}

async function invokeAI(prompt, options = {}, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const wait = deps.sleep || sleep;
  const errors = [];

  // options.fast: short, simple answers (e.g. email drafts) try the quick
  // Flash-Lite model first; the slower Flash model is the backup.
  let list = deps.providers || providers();
  if (options.fast) {
    list = [...list.filter((p) => p.name === "Gemini Lite"), ...list.filter((p) => p.name !== "Gemini Lite")];
  }

  for (const provider of list) {
    const id = `${provider.name}:${provider.model}`;

    if (exhausted.has(id)) continue;

    try {
      const answer = await callWithRetry(provider, prompt, fetchImpl, wait);
      console.log(`  (answered by ${provider.name} ${provider.model})`);
      return answer;
    } catch (error) {
      if (error.status === 429) exhausted.add(id);
      console.warn(`  ${provider.name} (${provider.model}) failed: ${String(error.message).split("\n")[0].slice(0, 160)}`);
      errors.push(error.message);
    }
  }

  // Last resort: the Hermes agent, exactly as before this change.
  const hermes = deps.invokeHermes || require("./hermes-runtime").invokeHermes;
  console.warn("  Falling back to the Hermes agent.");

  try {
    return await hermes(prompt, options);
  } catch (error) {
    throw new Error(`${errors.join(" | ")}${errors.length ? " | " : ""}Hermes: ${error.message}`);
  }
}

module.exports = { invokeAI, geminiModel, geminiLiteModel, _exhausted: exhausted };
