const fs = require("fs");
const path = require("path");
const { google } = require("googleapis");

const JOB_AGENT_DIR = path.resolve(
  __dirname,
  ".."
);

const TOKEN_PATH = path.join(
  JOB_AGENT_DIR,
  "credentials",
  "gmail-token.json"
);

const CLIENT_PATH = path.join(
  JOB_AGENT_DIR,
  "credentials",
  "google-oauth-client.json"
);

function getClientCredentials() {
  const data = JSON.parse(
    fs.readFileSync(CLIENT_PATH, "utf8")
  );

  return data.installed || data.web;
}

function getGmailClient() {
  const credentials =
    getClientCredentials();

  const auth = new google.auth.OAuth2(
    credentials.client_id,
    credentials.client_secret,
    credentials.redirect_uris?.[0]
  );

  const token = JSON.parse(
    fs.readFileSync(TOKEN_PATH, "utf8")
  );

  auth.setCredentials(token);

  return google.gmail({
    version: "v1",
    auth,
  });
}

module.exports = {
  getGmailClient,
};