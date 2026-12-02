/*
 * App Password path (IMAP read + SMTP send) with fake imapflow / mailparser /
 * nodemailer modules. No network.
 */
const assert = require("assert");
const path = require("path");

function stub(request, exportsObject) {
  const key = require.resolve(request);
  require.cache[key] = { id: key, filename: key, loaded: true, exports: exportsObject };
}

let searchedQuery = null;
let openedMailbox = null;
let sentMail = null;

stub("imapflow", {
  ImapFlow: class {
    constructor(options) {
      assert.strictEqual(options.host, "imap.gmail.com");
      assert.deepStrictEqual(options.auth, { user: "shoebshk7111@gmail.com", pass: "abcdabcdabcdabcd" });
    }
    async connect() {}
    async list() {
      return [{ path: "INBOX" }, { path: "[Gmail]/All Mail", specialUse: "\\All" }];
    }
    async getMailboxLock(mailbox) {
      openedMailbox = mailbox;
      return { release() {} };
    }
    async search(query) {
      searchedQuery = query.gmraw;
      return [11, 12];
    }
    async *fetch(uids) {
      for (const uid of uids) {
        yield { uid, emailId: `e${uid}`, internalDate: new Date("2026-12-02T08:00:00Z"), source: `raw-${uid}` };
      }
    }
    async logout() {}
  },
});

stub("mailparser", {
  simpleParser: async (source) => ({
    from: { text: "Indeed <donotreply@jobalert.indeed.com>" },
    subject: `Alert ${source}`,
    html: `<a href="https://ae.indeed.com/rc/clk/dl?jk=${source}">Frontend Developer</a>`,
  }),
});

stub("nodemailer", {
  createTransport(options) {
    assert.strictEqual(options.host, "smtp.gmail.com");
    assert.strictEqual(options.auth.user, "shoebshk7111@gmail.com");
    return {
      async sendMail(mail) {
        sentMail = mail;
        return { messageId: "<smtp-id@gmail.com>" };
      },
    };
  },
});

(async () => {
  // --- without an app password the Google API path is kept ---------------
  delete process.env.GMAIL_APP_PASSWORD;
  const mail = require("./mail-imap");
  assert.strictEqual(mail.usesAppPassword(), false);

  process.env.GMAIL_APP_PASSWORD = "abcd abcd abcd abcd"; // spaces as Google shows it
  assert.strictEqual(mail.usesAppPassword(), true);

  // --- IMAP read ------------------------------------------------------------
  const emails = await mail.fetchAlertEmailsImap(
    ["donotreply@jobalert.indeed.com", "jobs@gulftalent.com"],
    3,
    new Set(["imap:e12"]),
  );

  assert.strictEqual(openedMailbox, "[Gmail]/All Mail");
  assert.strictEqual(searchedQuery, "from:(donotreply@jobalert.indeed.com OR jobs@gulftalent.com) newer_than:3d");
  assert.strictEqual(emails.length, 1, "already processed email skipped");
  assert.strictEqual(emails[0].id, "imap:e11");
  assert.ok(emails[0].html.includes("Frontend Developer"));

  // --- SMTP send ------------------------------------------------------------
  const { sendEmail } = require("./send-gmail");
  const result = await sendEmail({
    to: "recruiter@example.com",
    subject: "Referral request: Frontend Engineer at Example | 5 yrs | Dubai, immediate joiner",
    body: "Hi,\n\nI've attached my resume.\n\nThank you,\nShoeb Shaikh",
    resumePath: path.join(__dirname, "..", "assets", "Shoeb_Shaikh_resume_GCC.pdf"),
    resumeFileName: "Shoeb_Shaikh_Resume_Frontend_Engineer.pdf",
  });

  assert.strictEqual(result.id, "<smtp-id@gmail.com>");
  assert.deepStrictEqual(sentMail.envelope, { from: "shoebshk7111@gmail.com", to: "recruiter@example.com" });
  assert.ok(sentMail.raw.startsWith("From: Shoeb Shaikh <shoebshk7111@gmail.com>\r\nTo: recruiter@example.com\r\n"));
  assert.ok(sentMail.raw.includes("Reply-To: shaikhshoeb711@gmail.com"));
  assert.ok(sentMail.raw.includes('filename="Shoeb_Shaikh_Resume_Frontend_Engineer.pdf"'));

  delete process.env.GMAIL_APP_PASSWORD;
  console.log("All app-password mail tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
