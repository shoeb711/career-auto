/*
 * Direct AI calls: Gemini first, Groq next, the Hermes agent last.
 */
const assert = require("assert");
const { invokeAI, _exhausted } = require("./ai-direct");

const gemini = { name: "Gemini", url: "g", key: "k1", model: "gemini-x" };
const groq = { name: "Groq", url: "q", key: "k2", model: "groq-x" };

function reply(status, body) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body), headers: { get: () => null } };
}
const answer = (content) => reply(200, { choices: [{ message: { content } }] });
const noWait = async () => {};
const quiet = { log: console.log, warn: console.warn };

(async () => {
  console.log = () => {};
  console.warn = () => {};

  try {
    // Gemini answers.
    let calls = [];
    let out = await invokeAI("p", {}, {
      providers: [gemini, groq], sleep: noWait,
      fetch: async (url, init) => { calls.push(url); assert.ok(init.headers.Authorization.endsWith("k1")); return answer('{"a":1}'); },
      invokeHermes: async () => { throw new Error("should not run"); },
    });
    assert.strictEqual(out, '{"a":1}');
    assert.deepStrictEqual(calls, ["g"]);

    // Gemini rate-limited once, then answers.
    calls = [];
    out = await invokeAI("p", {}, {
      providers: [gemini, groq], sleep: noWait,
      fetch: async (url) => { calls.push(url); return calls.length === 1 ? reply(429, {}) : answer("ok"); },
    });
    assert.strictEqual(out, "ok");
    assert.deepStrictEqual(calls, ["g", "g"]);

    // Gemini key rejected (no retry) -> Groq answers.
    calls = [];
    out = await invokeAI("p", {}, {
      providers: [gemini, groq], sleep: noWait,
      fetch: async (url) => { calls.push(url); return url === "g" ? reply(403, {}) : answer("from groq"); },
    });
    assert.strictEqual(out, "from groq");
    assert.deepStrictEqual(calls, ["g", "q"]);

    // Both fail -> Hermes agent, as before.
    out = await invokeAI("p", { cwd: "x" }, {
      providers: [gemini, groq], sleep: noWait,
      fetch: async () => reply(500, {}),
      invokeHermes: async (prompt, options) => `hermes:${prompt}:${options.cwd}`,
    });
    assert.strictEqual(out, "hermes:p:x");

    // Everything fails -> one clear error.
    await assert.rejects(
      invokeAI("p", {}, {
        providers: [gemini], sleep: noWait,
        fetch: async () => reply(400, {}),
        invokeHermes: async () => { throw new Error("too large"); },
      }),
      /Gemini HTTP 400.*Hermes: too large/,
    );

    // Daily quota: no waiting/retry, and the model is skipped for the rest of the run.
    _exhausted.clear();
    calls = [];
    const daily = { ok: false, status: 429, text: async () => "You exceeded your current quota", headers: { get: () => null } };
    let waited = 0;
    out = await invokeAI("p", {}, {
      providers: [gemini, groq], sleep: async () => { waited += 1; },
      fetch: async (url) => { calls.push(url); return url === "g" ? daily : answer("groq"); },
    });
    assert.strictEqual(out, "groq");
    assert.deepStrictEqual(calls, ["g", "q"]);
    assert.strictEqual(waited, 0);
    calls = [];
    await invokeAI("p", {}, { providers: [gemini, groq], sleep: noWait, fetch: async (url) => { calls.push(url); return answer("x"); } });
    assert.deepStrictEqual(calls, ["q"], "exhausted Gemini is skipped");
    _exhausted.clear();

    // fast: Flash-Lite is tried first.
    const lite = { name: "Gemini Lite", url: "l", key: "k3", model: "lite-x" };
    calls = [];
    out = await invokeAI("p", { fast: true }, {
      providers: [gemini, lite, groq], sleep: noWait,
      fetch: async (url) => { calls.push(url); return answer(url); },
    });
    assert.strictEqual(out, "l");
    assert.deepStrictEqual(calls, ["l"]);

    // Empty answer counts as a failure.
    out = await invokeAI("p", {}, {
      providers: [gemini, groq], sleep: noWait,
      fetch: async (url) => (url === "g" ? answer("  ") : answer("groq")),
    });
    assert.strictEqual(out, "groq");
  } finally {
    Object.assign(console, quiet);
  }

  console.log("All direct AI call tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
