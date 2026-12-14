const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

function getHermesRuntime() {
  const hermesHome =
    process.env.HERMES_HOME ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || "", "hermes")
      : path.join(process.env.HOME || "", ".hermes"));

  const hermesDir = path.join(hermesHome, "hermes-agent");

  /*
   * Hermes now manages its own Python/runtime environment.
   *
   * Do NOT depend on:
   *
   *   hermes-agent/venv/bin/python
   *
   * The internal runtime layout is an implementation detail of Hermes.
   *
   * We invoke the Hermes launcher instead.
   */

  const candidateLaunchers =
    process.platform === "win32"
      ? [
          path.join(hermesDir, ".hermes", "bin", "hermes.exe"),
          path.join(hermesDir, ".hermes", "bin", "hermes"),
          path.join(hermesHome, ".hermes", "bin", "hermes.exe"),
          path.join(hermesHome, ".hermes", "bin", "hermes"),
        ]
      : [
          path.join(hermesDir, ".hermes", "bin", "hermes"),
          path.join(hermesHome, ".hermes", "bin", "hermes"),
        ];

  const hermesExecutable = candidateLaunchers.find((filePath) =>
    fs.existsSync(filePath),
  );

  if (!hermesExecutable) {
    throw new Error(
      [
        "Hermes launcher not found.",
        "",
        `HERMES_HOME: ${hermesHome}`,
        `Hermes directory: ${hermesDir}`,
        "",
        "Checked:",
        ...candidateLaunchers.map((filePath) => `- ${filePath}`),
      ].join("\n"),
    );
  }

  return {
    hermesHome,
    hermesDir,
    hermesExecutable,
  };
}

/**
 * Run a one-shot Hermes prompt and return the final response text.
 *
 * Uses `chat --oneshot --query-file -Q` so long prompts are not passed on
 * argv and stdout stays free of banners/spinners/tool previews.
 */
function invokeHermes(prompt, options = {}) {
  const {
    cwd = process.cwd(),
    promptFile,
  } = options;

  return new Promise((resolve, reject) => {
    let runtime;

    try {
      runtime = getHermesRuntime();
    } catch (error) {
      reject(error);
      return;
    }

    const filePath =
      promptFile ||
      path.join(
        os.tmpdir(),
        `hermes-prompt-${process.pid}-${Date.now()}.txt`,
      );

    fs.mkdirSync(path.dirname(filePath), {
      recursive: true,
    });

    fs.writeFileSync(filePath, prompt, "utf8");

    const child = spawn(
      runtime.hermesExecutable,
      [
        "chat",
        "--oneshot",
        "--query-file",
        filePath,
        "-Q",
      ],
      {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        // Own process group, so a timeout can stop Hermes and its helpers.
        detached: process.platform !== "win32",
        env: {
          ...process.env,
        },
      },
    );

    let stdout = "";
    let stderr = "";

    // One Hermes call may not run forever: default 8 minutes, and never past
    // the run's time budget (at least 1 minute).
    const { timeLeftMs } = require("./run-budget");
    const limitMs = Math.max(
      60 * 1000,
      Math.min(Number(process.env.HERMES_TIMEOUT_MS) || 8 * 60 * 1000, timeLeftMs()),
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, limitMs);

    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Failed to start Hermes:\n${error.message}`,
        ),
      );
    });

    child.on("close", (code) => {
      clearTimeout(timer);

      if (timedOut) {
        reject(new Error(`Hermes timed out after ${Math.round(limitMs / 1000)}s`));
        return;
      }

      if (code !== 0) {
        reject(
          new Error(
            [
              `Hermes exited with code ${code}`,
              stderr.trim(),
              stdout.trim(),
            ]
              .filter(Boolean)
              .join("\n"),
          ),
        );

        return;
      }

      const response = stdout.trim();

      if (!response) {
        reject(
          new Error(
            [
              "Hermes completed successfully but returned an empty response.",
              stderr.trim(),
            ]
              .filter(Boolean)
              .join("\n"),
          ),
        );

        return;
      }

      resolve(response);
    });
  });
}

module.exports = {
  getHermesRuntime,
  invokeHermes,
};
