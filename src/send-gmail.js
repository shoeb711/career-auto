const fs = require("fs");
const path = require("path");
const { getGmailClient } = require("./gmail-client");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");

const DEFAULT_RESUME_PATH = path.join(JOB_AGENT_DIR, "assets", "Shoeb_Shaikh_resume.pdf");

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

function createRawEmail({ to, subject, body, resumeBuffer, resumeFileName }) {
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
    'Content-Type: application/pdf; name="' + resumeFileName + '"',
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: attachment; filename="' + resumeFileName + '"',
    "",
    resumeBase64,
    "",
    "--" + boundary + "--",
  ].join("\r\n");

  return encodeBase64Url(email);
}

async function sendEmail({ to, subject, body, resumePath, resumeFileName }) {
  if (!to) {
    throw new Error("Recipient email is required.");
  }

  const attachmentPath = resumePath || DEFAULT_RESUME_PATH;
  const attachmentFileName = resumeFileName || path.basename(attachmentPath);

  if (!fs.existsSync(attachmentPath)) {
    throw new Error("Resume file not found:\n" + attachmentPath);
  }

  const resumeBuffer = fs.readFileSync(attachmentPath);

  if (resumeBuffer.length === 0) {
    throw new Error("Resume file is empty.");
  }

  const pdfHeader = resumeBuffer.subarray(0, 4).toString("ascii");

  if (pdfHeader !== "%PDF") {
    throw new Error(
      "Resume file does not appear to be a valid PDF:\n" + attachmentPath,
    );
  }

  console.log("Attaching resume: " + attachmentFileName);

  const gmail = getGmailClient();

  const raw = createRawEmail({
    to,
    subject,
    body,
    resumeBuffer,
    resumeFileName: attachmentFileName,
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
