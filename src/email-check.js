/*
 * Checks run right before an email is sent, so a made-up or dead address
 * never gets mailed (bounces hurt the sending account's reputation).
 *
 *   1. Bounce memory: addresses Gmail reported as undeliverable
 *      (mailer-daemon replies in the sending inbox) are never mailed again.
 *   2. The address's domain must accept mail (has MX records).
 *   3. The address must literally appear on the contact's source page.
 *      The AI's own "email_verified: true" is not trusted on its own.
 */
const dns = require("dns").promises;

const FETCH_TIMEOUT_MS = 15000;

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

/** Failed recipients named in a bounce message's text. */
function extractBouncedAddresses(text) {
  const found = new Set();
  const patterns = [
    /wasn['’]t delivered to\s+<?([^\s<>@]+@[^\s<>]+?)>?\s+because/gi,
    /Final-Recipient:\s*rfc822;\s*<?([^\s<>@]+@[^\s<>]+)>?/gi,
    /Original-Recipient:\s*rfc822;\s*<?([^\s<>@]+@[^\s<>]+)>?/gi,
    /delivery to the following recipient[s]? failed[^\n]*\n\s*<?([^\s<>@]+@[^\s<>]+)>?/gi,
  ];

  for (const pattern of patterns) {
    for (const match of String(text || "").matchAll(pattern)) {
      found.add(normalizeEmail(match[1]).replace(/[.,;]+$/, ""));
    }
  }

  return [...found];
}

/** Read bounce notices from the sending inbox over IMAP. */
async function fetchBouncedAddresses(lookbackDays = 30) {
  const { appPasswordConfig } = require("./mail-imap");
  const { ImapFlow } = require("imapflow");
  const { simpleParser } = require("mailparser");

  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: appPasswordConfig(),
    logger: false,
  });

  await client.connect();

  try {
    const boxes = await client.list();
    const allMail = boxes.find((box) => box.specialUse === "\\All");
    const lock = await client.getMailboxLock(allMail ? allMail.path : "INBOX");

    try {
      const query = `from:(mailer-daemon OR postmaster) newer_than:${lookbackDays}d`;
      const uids = (await client.search({ gmraw: query }, { uid: true })) || [];
      const addresses = new Set();

      if (!uids.length) return addresses;

      for await (const message of client.fetch(uids, { source: true }, { uid: true })) {
        const parsed = await simpleParser(message.source);
        const text = [parsed.text, parsed.html, String(message.source)].join("\n");
        extractBouncedAddresses(text).forEach((address) => addresses.add(address));
      }

      return addresses;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function hasMx(domain, resolveMx = dns.resolveMx) {
  try {
    const records = await resolveMx(domain);
    return Array.isArray(records) && records.length > 0;
  } catch {
    return false;
  }
}

async function pageMentionsEmail(url, email, fetchImpl = globalThis.fetch) {
  if (!url || !/^https?:\/\//i.test(url)) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; career-ops/1.0)" },
      redirect: "follow",
      signal: controller.signal,
    });

    if (!response.ok) return false;

    const text = (await response.text()).toLowerCase();
    // Also accept the common "name [at] domain" / HTML-entity forms.
    const [user, domain] = email.split("@");
    const variants = [
      email,
      `${user}[at]${domain}`,
      `${user} [at] ${domain}`,
      `${user}&#64;${domain}`,
      `${user}%40${domain}`,
    ];

    return variants.some((variant) => text.includes(variant));
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decide whether an address is safe to mail.
 * Returns { ok: true } or { ok: false, reason }.
 */
async function verifyRecipient(email, contact, deps = {}) {
  const address = normalizeEmail(email);
  const bounced = deps.bounced || new Set();

  if (bounced.has(address)) return { ok: false, reason: "BOUNCED_BEFORE" };

  const domain = address.split("@")[1];
  if (!domain) return { ok: false, reason: "INVALID_EMAIL" };

  if (!(await hasMx(domain, deps.resolveMx))) return { ok: false, reason: "DOMAIN_HAS_NO_MAIL_SERVER" };

  const sources = [contact?.source_url, contact?.email_source_url].filter(Boolean);

  for (const url of sources) {
    if (await pageMentionsEmail(url, address, deps.fetch)) return { ok: true };
  }

  return { ok: false, reason: "EMAIL_NOT_ON_SOURCE_PAGE" };
}

module.exports = {
  extractBouncedAddresses,
  fetchBouncedAddresses,
  verifyRecipient,
  hasMx,
  pageMentionsEmail,
};
