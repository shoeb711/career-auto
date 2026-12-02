const fs = require("fs");
const path = require("path");

const PROFILE_PATH = path.join(
  path.resolve(__dirname, ".."),
  "data",
  "candidate-profile.json",
);

const DEFAULT_NAME = "Shoeb Shaikh";

function loadProfile() {
  try {
    return JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function getCandidateName(profile = loadProfile()) {
  return String(profile.name || DEFAULT_NAME).trim();
}

function getContactLine(profile = loadProfile()) {
  const contact = profile.contact || {};

  return [contact.email, contact.phone]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" | ");
}

function getReplyToEmail(profile = loadProfile()) {
  return String((profile.contact || {}).email || "").trim() || null;
}

/**
 * The exact block every outreach email must end with. Emails go out from a
 * secondary Gmail, so the primary email and UAE number are always included.
 */
function buildSignatureBlock(profile = loadProfile()) {
  const lines = ["Thank you,", getCandidateName(profile)];
  const contactLine = getContactLine(profile);

  if (contactLine) {
    lines.push(contactLine);
  }

  return lines.join("\n");
}

module.exports = {
  loadProfile,
  getCandidateName,
  getContactLine,
  getReplyToEmail,
  buildSignatureBlock,
};
