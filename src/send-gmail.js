const fs = require("fs");
const path = require("path");
const { getGmailClient } = require("./gmail-client");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const RESUME_PATH = path.join(JOB_AGENT_DIR, "assets", "Shoeb_Shaikh_resume.pdf");

const RESUME_FILE_NAME = "Shoeb_Shaikh_resume.pdf";

function encodeBase64Url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function encodeBase64(value) {
  return Buffer.from(value).toString("base64");
}

function createRawEmail({ to, subject, body, resumeBuffer }) {
  const boundary = "----CareerOpsBoundary" + Date.now();

  const resumeBase64 = encodeBase64(resumeBuffer);

  const email = [
    "To: " + to,
    "Subject: " + subject,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
    "",
    "--" + boundary,
    'Content-Type: application/pdf; name="' + RESUME_FILE_NAME + '"',
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: attachment; filename="' + RESUME_FILE_NAME + '"',
    "",
    resumeBase64,
    "",
    "--" + boundary + "--",
  ].join("\r\n");

  return encodeBase64Url(email);
}

async function sendEmail({ to, subject, body }) {
  if (!to) {
    throw new Error("Recipient email is required.");
  }

  if (!fs.existsSync(RESUME_PATH)) {
    throw new Error("Resume file not found:\n" + RESUME_PATH);
  }

  const resumeBuffer = fs.readFileSync(RESUME_PATH);

  if (resumeBuffer.length === 0) {
    throw new Error("Resume file is empty.");
  }

  const pdfHeader = resumeBuffer.subarray(0, 4).toString("ascii");

  if (pdfHeader !== "%PDF") {
    throw new Error(
      "Resume file does not appear to be a valid PDF:\n" + RESUME_PATH,
    );
  }

  console.log("Attaching resume: " + RESUME_FILE_NAME);

  const gmail = getGmailClient();

  const raw = createRawEmail({
    to,
    subject,
    body,
    resumeBuffer,
  });

  const response = await gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw,
    },
  });

  return response.data;
}

module.exports = {
  sendEmail,
};
