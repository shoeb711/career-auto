const crypto = require("crypto");

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function createContactId(contact) {
  const canonicalValue = [
    normalize(contact.job_id),
    normalize(contact.name),
    normalize(contact.email),
    normalize(contact.linkedin_url),
  ].join("|");

  return crypto
    .createHash("sha256")
    .update(canonicalValue)
    .digest("hex")
    .slice(0, 16);
}

function addContactId(contact) {
  return {
    ...contact,
    id: contact.id || createContactId(contact),
  };
}

function deduplicateContacts(contacts) {
  const seen = new Map();

  for (const contact of contacts) {
    const normalizedContact =
      addContactId(contact);

    if (!seen.has(normalizedContact.id)) {
      seen.set(
        normalizedContact.id,
        normalizedContact
      );
    }
  }

  return Array.from(seen.values());
}

module.exports = {
  createContactId,
  addContactId,
  deduplicateContacts,
};