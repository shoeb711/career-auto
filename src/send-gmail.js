const { getGmailClient } = require("./gmail-client");

function encodeBase64Url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function createRawEmail({
  to,
  subject,
  body,
}) {
  const email = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
  ].join("\r\n");

  return encodeBase64Url(email);
}

async function sendEmail({
  to,
  subject,
  body,
}) {
  if (!to) {
    throw new Error(
      "Recipient email is required."
    );
  }

  const gmail = getGmailClient();

  const raw = createRawEmail({
    to,
    subject,
    body,
  });

  const response =
    await gmail.users.messages.send({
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