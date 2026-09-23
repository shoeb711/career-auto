const path = require("path");

const JOB_AGENT_DIR = path.resolve(
  __dirname,
  ".."
);

module.exports = {
  credentialsPath: path.join(
    JOB_AGENT_DIR,
    "credentials",
    "google-oauth-client.json"
  ),

  tokenPath: path.join(
    JOB_AGENT_DIR,
    "credentials",
    "gmail-token.json"
  ),

  scopes: [
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
  ],
};