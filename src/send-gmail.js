const fs = require("fs");
const path = require("path");
// gmail-client (googleapis) is loaded only when an email is actually sent,
// so dry runs and tests don't need Gmail credentials or the heavy library.
const { getReplyToEmail, getCandidateName } = require("./candidate-signature");
const { usesAppPassword, appPasswordConfig, sendRawSmtp } = require("./mail-imap");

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

/**
 * RFC 2047 encode a header value when it contains non-ASCII characters
 * (e.g. an en dash in a job title), so it is not garbled in the inbox.
 */
function encodeHeader(value) {
  const text = String(value ?? "").replace(/[\r\n]+/g, " ");

  if (/^[\x20-\x7e]*$/.test(text)) {
    return text;
  }

  return "=?UTF-8?B?" + Buffer.from(text, "utf8").toString("base64") + "?=";
}

function createMimeEmail({
  to,
  subject,
  body,
  resumeBuffer,
  resumeFileName,
  replyTo,
  from,
}) {
  const boundary = "----CareerOpsBoundary" + Date.now();

  const resumeBase64 = encodeBase64(resumeBuffer).replace(/.{76}/g, "$&\r\n");

  const headers = [];

  // SMTP needs an explicit From; the Gmail API fills it in itself.
  if (from) {
    headers.push("From: " + from);
  }

  headers.push("To: " + to);

  // Replies go to the primary Gmail, even though we send from the secondary.
  if (replyTo) {
    headers.push("Reply-To: " + replyTo);
  }

  const email = [
    ...headers,
    "Subject: " + encodeHeader(subject),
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

  return email;
}

function createRawEmail(options) {
  return encodeBase64Url(createMimeEmail(options));
}

function loadResume(resumePath, resumeFileName) {
  const attachmentPath = resumePath || DEFAULT_RESUME_PATH;
  const attachmentFileName = resumeFileName || path.basename(attachmentPath);

  if (!fs.existsSync(attachmentPath)) {
    throw new Error("Resume file not found:\n" + attachmentPath);
  }

  const resumeBuffer = fs.readFileSync(attachmentPath);

  if (resumeBuffer.length === 0) {
    throw new Error("Resume file is empty.");
  }

  if (resumeBuffer.subarray(0, 4).toString("ascii") !== "%PDF") {
    throw new Error(
      "Resume file does not appear to be a valid PDF:\n" + attachmentPath,
    );
  }

  return { resumeBuffer, attachmentFileName };
}

/**
 * Build the exact email that would be sent, without sending it (dry run).
 */
function previewEmail({ to, subject, body, resumePath, resumeFileName }) {
  if (!to) {
    throw new Error("Recipient email is required.");
  }

  const { resumeBuffer, attachmentFileName } = loadResume(
    resumePath,
    resumeFileName,
  );

  const replyTo = getReplyToEmail();

  return {
    to,
    replyTo,
    subject,
    body: String(body).replace(/\r?\n/g, "\r\n"),
    attachmentFileName,
    attachmentBytes: resumeBuffer.length,
    mime: createMimeEmail({
      to,
      subject,
      body: String(body).replace(/\r?\n/g, "\r\n"),
      resumeBuffer,
      resumeFileName: attachmentFileName,
      replyTo,
    }),
  };
}

async function sendEmail({ to, subject, body, resumePath, resumeFileName }) {
  if (!to) {
    throw new Error("Recipient email is required.");
  }

  const { resumeBuffer, attachmentFileName } = loadResume(
    resumePath,
    resumeFileName,
  );

  console.log("Attaching resume: " + attachmentFileName);

  if (usesAppPassword()) {
    // App Password: send through Gmail SMTP (no Google Cloud project).
    const { user } = appPasswordConfig();
    const mime = createMimeEmail({
      from: `${encodeHeader(getCandidateName())} <${user}>`,
      to,
      subject,
      body: String(body).replace(/\r?\n/g, "\r\n"),
      resumeBuffer,
      resumeFileName: attachmentFileName,
      replyTo: getReplyToEmail(),
    });

    return sendRawSmtp({ to, mime });
  }

  const { getGmailClient } = require("./gmail-client");
  const gmail = getGmailClient();

  const raw = createRawEmail({
    to,
    subject,
    body: String(body).replace(/\r?\n/g, "\r\n"),
    resumeBuffer,
    resumeFileName: attachmentFileName,
    replyTo: getReplyToEmail(),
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
  previewEmail,
  createMimeEmail,
  encodeHeader,
};
