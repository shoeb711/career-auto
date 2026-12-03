/*
 * Direct AI calls for the text-only steps (job relevance, resume tailoring).
 *
 * Those steps only send text and want JSON back - no web search - so they
 * don't need the full Hermes agent, which is slow to start and sends a much
 * bigger prompt. Order tried:
 *   1. Google Gemini (AI Studio, free tier) - GEMINI_API_KEY
 *   2. Groq                                 - GROQ_API_KEY
 *   3. the Hermes agent (old path), so a run never ends up worse than before
 *
 * Same signature as invokeHermes(prompt, options) -> Promise<string>.
 */
const fs = require("fs");
const path = require("path");

const CONFIG_PATH = path.resolve(__dirname, "..", "config", "hermes-config.yaml");
const TIMEOUT_MS = 120000;

function geminiModel() {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL;

  try {
    // Same model as Hermes' primary (config/hermes-config.yaml model.default).
    const match = fs.readFileSync(CONFIG_PATH, "utf8").match(/^model:\s*\r?\n\s+default:\s*([^\s#]+)/m);
    if (match && /gemini/i.test(match[1])) return match[1];
  } catch {
    // fall through
  }

  return "gemini-3.8-flash";
}

function providers() {
  return [
    {
      name: "Gemini",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      key: process.env.GEMINI_API_KEY,
      model: geminiModel(),
    },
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
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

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
      throw error;
    }

    const content = JSON.parse(text)?.choices?.[0]?.message?.content;

    if (!content || !String(content).trim()) {
      throw new Error(`${provider.name} returned an empty answer`);
    }

    return String(content);
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`${provider.name} timed out after ${TIMEOUT_MS / 1000}s`);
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
      const retryable = error.status === 429 || (error.status >= 500 && error.status < 600);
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

  for (const provider of deps.providers || providers()) {
    try {
      const answer = await callWithRetry(provider, prompt, fetchImpl, wait);
      console.log(`  (answered by ${provider.name} ${provider.model})`);
      return answer;
    } catch (error) {
      console.warn(`  ${provider.name} failed: ${error.message}`);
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

module.exports = { invokeAI, geminiModel };
