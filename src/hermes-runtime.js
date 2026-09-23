const fs = require("fs");
const path = require("path");

function getHermesRuntime() {
  const hermesHome =
    process.env.HERMES_HOME ||
    (
      process.platform === "win32"
        ? path.join(
            process.env.LOCALAPPDATA || "",
            "hermes"
          )
        : path.join(
            process.env.HOME || "",
            ".hermes"
          )
    );

  const hermesDir = path.join(
    hermesHome,
    "hermes-agent"
  );

  const hermesPython =
    process.platform === "win32"
      ? path.join(
          hermesDir,
          "venv",
          "Scripts",
          "python.exe"
        )
      : path.join(
          hermesDir,
          "venv",
          "bin",
          "python"
        );

  const hermesScript =
    path.join(
      hermesDir,
      "hermes"
    );

  if (!fs.existsSync(hermesPython)) {
    throw new Error(
      `Hermes Python runtime not found:\n${hermesPython}`
    );
  }

  if (!fs.existsSync(hermesScript)) {
    throw new Error(
      `Hermes executable not found:\n${hermesScript}`
    );
  }

  return {
    hermesHome,
    hermesDir,
    hermesPython,
    hermesScript,
  };
}

module.exports = {
  getHermesRuntime,
};