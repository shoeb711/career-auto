```js
const fs = require("fs");
const path = require("path");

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

module.exports = {
  getHermesRuntime,
};
```
