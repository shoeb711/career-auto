/*
 * Gmail access with an App Password (no Google Cloud project needed).
 *
 *   GMAIL_USER          the secondary Gmail address (default below)
 *   GMAIL_APP_PASSWORD  16-character app password (GitHub secret)
 *
 * Reading uses IMAP (imap.gmail.com), sending uses SMTP (smtp.gmail.com).
 */
const DEFAULT_GMAIL_USER = "shoebshk7111@gmail.com";

function appPasswordConfig() {
  const pass = String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");

  if (!pass) {
    return null;
  }

  return {
    user: String(process.env.GMAIL_USER || DEFAULT_GMAIL_USER).trim(),
    pass,
  };
}

function usesAppPassword() {
  return Boolean(appPasswordConfig());
}

/**
 * Returns [{ id, from, subject, date, html }] for alert emails from the
 * given senders in the last `lookbackDays`, skipping ids in `processedIds`.
 */
async function fetchAlertEmailsImap(senders, lookbackDays, processedIds = new Set()) {
  const { ImapFlow } = require("imapflow");
  const { simpleParser } = require("mailparser");
  const auth = appPasswordConfig();

  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth,
    logger: false,
  });

  await client.connect();

  try {
    // "All Mail" also covers alerts Gmail filed under other tabs/labels.
    const mailboxes = await client.list();
    const allMail = mailboxes.find((box) => box.specialUse === "\\All");
    const lock = await client.getMailboxLock(allMail ? allMail.path : "INBOX");

    try {
      const query = `from:(${senders.join(" OR ")}) newer_than:${lookbackDays}d`;
      const uids = (await client.search({ gmraw: query }, { uid: true })) || [];

      const emails = [];

      if (!uids.length) {
        return emails;
      }

      for await (const message of client.fetch(
        uids,
        { source: true, emailId: true, internalDate: true },
        { uid: true },
      )) {
        const id = `imap:${message.emailId || message.uid}`;

        if (processedIds.has(id)) continue;

        const parsed = await simpleParser(message.source);

        emails.push({
          id,
          from: parsed.from?.text || "",
          subject: parsed.subject || "",
          date: new Date(message.internalDate || parsed.date || Date.now()).toISOString(),
          html: parsed.html || parsed.textAsHtml || "",
        });
      }

      return emails;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

/** Send a complete MIME message through Gmail SMTP. */
async function sendRawSmtp({ to, mime }) {
  const nodemailer = require("nodemailer");
  const auth = appPasswordConfig();

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth,
  });

  const info = await transporter.sendMail({
    envelope: { from: auth.user, to },
    raw: mime,
  });

  return { id: info.messageId || null, threadId: null };
}

module.exports = {
  DEFAULT_GMAIL_USER,
  appPasswordConfig,
  usesAppPassword,
  fetchAlertEmailsImap,
  sendRawSmtp,
};
