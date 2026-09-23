const fs = require("fs");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const credentialsDir = path.join(JOB_AGENT_DIR, "credentials");

fs.mkdirSync(credentialsDir, {
  recursive: true,
});

if (process.env.GOOGLE_OAUTH_CLIENT_JSON) {
  fs.writeFileSync(
    path.join(credentialsDir, "google-oauth-client.json"),
    process.env.GOOGLE_OAUTH_CLIENT_JSON,
    "utf8",
  );

  console.log("Google OAuth client credentials created.");
}

if (process.env.GMAIL_TOKEN_JSON) {
  fs.writeFileSync(
    path.join(credentialsDir, "gmail-token.json"),
    process.env.GMAIL_TOKEN_JSON,
    "utf8",
  );

  console.log("Gmail token created.");
}

console.log("Runtime credentials setup complete.");
