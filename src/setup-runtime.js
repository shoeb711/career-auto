const fs = require("fs");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const credentialsDir = path.join(JOB_AGENT_DIR, "credentials");

fs.mkdirSync(credentialsDir, { recursive: true });

function writeSecretFile(envName, fileName) {
  const value = process.env[envName];

  if (!value) {
    throw new Error(`Missing required GitHub Actions secret: ${envName}`);
  }

  fs.writeFileSync(path.join(credentialsDir, fileName), value, "utf8");

  console.log(`Created runtime credential: ${fileName}`);
}

writeSecretFile("GOOGLE_OAUTH_CLIENT_JSON", "google-oauth-client.json");

writeSecretFile("GMAIL_TOKEN_JSON", "gmail-token.json");

console.log("Runtime credentials setup complete.");
