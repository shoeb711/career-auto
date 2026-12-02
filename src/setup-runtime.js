const fs = require("fs");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const credentialsDir = path.join(JOB_AGENT_DIR, "credentials");

fs.mkdirSync(credentialsDir, { recursive: true });

// With an App Password (GMAIL_APP_PASSWORD) Gmail is used over IMAP/SMTP and
// the Google API login files are optional.
const usingAppPassword = Boolean(String(process.env.GMAIL_APP_PASSWORD || "").trim());

function writeSecretFile(envName, fileName) {
  const value = process.env[envName];

  if (!value) {
    if (usingAppPassword) {
      console.log(`Skipping ${fileName} (not needed with the app password).`);
      return;
    }

    throw new Error(`Missing required GitHub Actions secret: ${envName}`);
  }

  fs.writeFileSync(path.join(credentialsDir, fileName), value, "utf8");

  console.log(`Created runtime credential: ${fileName}`);
}

writeSecretFile("GOOGLE_OAUTH_CLIENT_JSON", "google-oauth-client.json");

writeSecretFile("GMAIL_TOKEN_JSON", "gmail-token.json");

console.log(
  usingAppPassword
    ? "Gmail will use the app password (IMAP + SMTP)."
    : "Gmail will use the Google API login.",
);

console.log("Runtime credentials setup complete.");
