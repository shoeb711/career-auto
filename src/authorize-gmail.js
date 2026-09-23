const fs = require("fs");
const path = require("path");

const { authenticate } = require("@google-cloud/local-auth");
const { google } = require("googleapis");

const JOB_AGENT_DIR = path.resolve(
  __dirname,
  ".."
);

const CREDENTIALS_PATH = path.join(
  JOB_AGENT_DIR,
  "credentials",
  "google-oauth-client.json"
);

const TOKEN_PATH = path.join(
  JOB_AGENT_DIR,
  "credentials",
  "gmail-token.json"
);

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

async function authorize() {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      `Google OAuth credentials not found:\n${CREDENTIALS_PATH}`
    );
  }

  console.log("Opening Google authorization...");

  const auth = await authenticate({
    keyfilePath: CREDENTIALS_PATH,
    scopes: SCOPES,
  });

  const credentials = auth.credentials;

  fs.writeFileSync(
    TOKEN_PATH,
    JSON.stringify(credentials, null, 2),
    "utf8"
  );

  console.log(
    "\nGmail authorization successful."
  );

  console.log(
    `Token saved to:\n${TOKEN_PATH}`
  );
}

authorize().catch((error) => {
  console.error(
    "\nGmail authorization failed:"
  );

  console.error(error.message);

  process.exitCode = 1;
});