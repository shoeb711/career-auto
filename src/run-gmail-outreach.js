const fs = require("fs");
const path = require("path");

const { sendEmail, previewEmail } = require("./send-gmail");
const { getState, saveState } = require("./job-state");
const { selectResume } = require("./resume-selection");
const { isJobEligibleForOutreach } = require("./job-eligibility");
const { fetchBouncedAddresses, verifyRecipient } = require("./email-check");
const { usesAppPassword } = require("./mail-imap");
const {
  normalizeEmail,
  getCooldownDays,
  buildLastSentByEmail,
  checkRecipientCooldown,
} = require("./outreach-dedup");

const PREVIEW_PATH = path.join(
  path.resolve(__dirname, ".."),
  "data",
  "outreach-preview.txt",
);

const DAY_MS = 24 * 60 * 60 * 1000;

// DRY_RUN=true builds every email exactly as it would be sent (with the
// resume attachment) and writes it to data/outreach-preview.txt, but sends
// nothing and records nothing as sent.
function isDryRun() {
  return String(process.env.DRY_RUN || "").trim().toLowerCase() === "true";
}

// Maximum emails per rolling 24 hours (default 10).
function getDailyLimit() {
  const value = Number(process.env.MAX_EMAILS_PER_DAY);

  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 10;
}

function countSentInLast24h(sent, now = Date.now()) {
  return sent.filter((item) => {
    const sentAt = new Date(item.sent_at).getTime();
    return !Number.isNaN(sentAt) && now - sentAt < DAY_MS;
  }).length;
}

// Tailored resume per job (built once per job per run). Falls back to the
// standard PDF if tailoring is switched off or fails for any reason.
const resumeCache = new Map();

function resumeForJob(job) {
  if (resumeCache.has(job.id)) {
    return resumeCache.get(job.id);
  }

  const standard = selectResume(job.location, job.work_mode);
  let result = { ...standard, note: "standard resume" };

  if (
    String(process.env.TAILOR_RESUME || "true").trim().toLowerCase() !== "false" &&
    job.resume_plan
  ) {
    try {
      // The plan was written and checked by the Resume Tailoring step.
      const { renderPlan } = require("./resume-tailor");
      const tailored = renderPlan(job, job.resume_plan);

      result = {
        path: tailored.path,
        fileName: tailored.fileName,
        note: `tailored for this job: "${tailored.title}"`,
      };
    } catch (error) {
      console.warn(
        `Resume tailoring failed for ${job.title} (${error.message}) - attaching the standard resume.`,
      );
    }
  }

  console.log(`Resume: ${result.fileName} (${result.note})`);
  resumeCache.set(job.id, result);

  return result;
}

function formatPreview(preview, job, index, resumeNote) {
  return [
    "=".repeat(72),
    `EMAIL ${index}`,
    `Job:        ${job.title} — ${job.company} (${job.location})`,
    `Job URL:    ${job.job_url}`,
    `To:         ${preview.to}`,
    `Reply-To:   ${preview.replyTo || "(none)"}`,
    `Subject:    ${preview.subject}`,
    `Attachment: ${preview.attachmentFileName} (${Math.round(
      preview.attachmentBytes / 1024,
    )} KB)`,
    `Resume:     ${resumeNote || "standard resume"}`,
    "-".repeat(72),
    preview.body.replace(/\r\n/g, "\n"),
    "",
  ].join("\n");
}

function createSendKey(draft) {
  return [
    draft.job_id,
    draft.contact_id,
    normalizeEmail(draft.recipient_email),
  ].join("|");
}

function updateOutreachStatus(outreach, id, updates) {
  return outreach.map((item) => {
    if (item.id !== id) {
      return item;
    }

    return {
      ...item,
      ...updates,
    };
  });
}

async function main() {
  try {
    const state = getState();

    let outreach = state.outreach || [];
    const sent = state.sent || [];
    const jobs = state.jobs || [];
    const jobsById = new Map(jobs.map((job) => [job.id, job]));

    const approvedDrafts = outreach.filter(
      (draft) => {
        const job = jobsById.get(draft.job_id);
        return (
          draft.send_status === "approved" &&
          isJobEligibleForOutreach(job)
        );
      },
    );

    const sentKeys = new Set(sent.map((item) => item.send_key));
    const contactsById = new Map((state.contacts || []).map((contact) => [contact.id, contact]));

    // Bounce memory: addresses Gmail said don't exist are never mailed again.
    const bounced = new Set((state.bounced_emails || []).map(normalizeEmail));

    if (usesAppPassword()) {
      try {
        const fresh = await fetchBouncedAddresses(30);
        fresh.forEach((address) => bounced.add(address));
        console.log("Bounced addresses known: " + bounced.size);
      } catch (error) {
        console.warn("Could not read bounce notices: " + error.message);
      }
    }

    for (const draft of outreach) {
      if (draft.send_status !== "bounced" && bounced.has(normalizeEmail(draft.recipient_email))) {
        outreach = updateOutreachStatus(outreach, draft.id, { send_status: "bounced" });
      }
    }

    state.bounced_emails = [...bounced].sort();
    saveState({ ...state, outreach });

    // Recipient-level guard: never email the same person again (for any job)
    // until the cooldown has passed.
    const cooldownDays = getCooldownDays();
    const lastSentByEmail = buildLastSentByEmail(sent);

    console.log("Outreach records: " + outreach.length);

    console.log("Approved drafts: " + approvedDrafts.length);

    console.log("Already sent: " + sent.length);

    const dryRun = isDryRun();
    const dailyLimit = getDailyLimit();
    const sentInLast24h = countSentInLast24h(sent);
    let remainingToday = Math.max(0, dailyLimit - sentInLast24h);
    const previews = [];

    console.log(
      "Mode: " +
        (dryRun ? "DRY RUN (nothing will be sent)" : "LIVE (emails will be sent)"),
    );

    console.log(
      "Daily limit: " +
        dailyLimit +
        " (sent in last 24h: " +
        sentInLast24h +
        ", remaining: " +
        remainingToday +
        ")",
    );

    console.log(
      "Recipient cooldown: " +
        cooldownDays +
        " days (" +
        lastSentByEmail.size +
        " recipients already contacted)",
    );

    if (approvedDrafts.length === 0) {
      console.log("\nNo approved outreach available for sending.");

      if (dryRun) {
        fs.writeFileSync(
          PREVIEW_PATH,
          "No approved outreach available in this run.\n",
          "utf8",
        );
      }

      return;
    }

    for (const [index, draft] of approvedDrafts.entries()) {
      const sendKey = createSendKey(draft);

      if (sentKeys.has(sendKey)) {
        console.log(
          "\n[" +
            (index + 1) +
            "/" +
            approvedDrafts.length +
            "] Already sent - skipping",
        );

        continue;
      }

      const cooldown = checkRecipientCooldown(
        lastSentByEmail,
        draft.recipient_email,
        Date.now(),
        cooldownDays,
      );

      if (!cooldown.allowed) {
        console.log(
          "\n[" +
            (index + 1) +
            "/" +
            approvedDrafts.length +
            "] Recipient already emailed on " +
            cooldown.lastSentAt +
            " - skipping until " +
            cooldown.nextAllowedAt,
        );

        continue;
      }

      if (remainingToday <= 0) {
        console.log(
          "\nDaily limit of " +
            dailyLimit +
            " reached - remaining drafts wait for the next run.",
        );

        break;
      }

      // Never mail an address that bounced, has no mail server, or that the
      // contact's source page doesn't actually show.
      // (Tests that run offline set CAREER_OPS_SKIP_RECIPIENT_CHECK=true.)
      const check = process.env.CAREER_OPS_SKIP_RECIPIENT_CHECK === "true"
        ? { ok: true }
        : await verifyRecipient(
        draft.recipient_email,
        contactsById.get(draft.contact_id),
        { bounced },
      );

      if (!check.ok) {
        console.log(
          "\n[" + (index + 1) + "/" + approvedDrafts.length + "] Not sending to " +
            draft.recipient_email + " (" + check.reason + ")",
        );

        if (!dryRun) {
          outreach = updateOutreachStatus(outreach, draft.id, {
            send_status: check.reason === "BOUNCED_BEFORE" ? "bounced" : "blocked_unverified_email",
            block_reason: check.reason,
          });
          saveState({ ...state, outreach, sent });
        }

        continue;
      }

      console.log(
        "\n[" +
          (index + 1) +
          "/" +
          approvedDrafts.length +
          "] " +
          (dryRun ? "Previewing email to " : "Sending to ") +
          draft.recipient_email,
      );

      try {
        const job = jobsById.get(draft.job_id);
        const resume = resumeForJob(job);

        if (dryRun) {
          const preview = previewEmail({
            to: draft.recipient_email,
            subject: draft.subject,
            body: draft.body,
            resumePath: resume.path,
            resumeFileName: resume.fileName,
          });

          previews.push(
            formatPreview(preview, job, previews.length + 1, resume.note),
          );

          // Treat as "sent" within this run only, so the preview shows the
          // same cooldown/limit behaviour as a live run.
          lastSentByEmail.set(normalizeEmail(draft.recipient_email), Date.now());
          remainingToday -= 1;

          continue;
        }

        const result = await sendEmail({
          to: draft.recipient_email,
          subject: draft.subject,
          body: draft.body,
          resumePath: resume.path,
          resumeFileName: resume.fileName,
        });

        const sentAt = new Date().toISOString();

        const record = {
          send_key: sendKey,
          id: draft.id + ":sent",
          job_id: draft.job_id,
          contact_id: draft.contact_id,
          outreach_id: draft.id,
          recipient_email: draft.recipient_email,
          subject: draft.subject,
          gmail_message_id: result.id || null,
          gmail_thread_id: result.threadId || null,
          sent_at: sentAt,
          status: "sent",
        };

        sent.push(record);

        outreach = updateOutreachStatus(outreach, draft.id, {
          send_status: "sent",
          sent_at: sentAt,
          gmail_message_id: result.id || null,
          gmail_thread_id: result.threadId || null,
        });

        saveState({
          ...state,
          outreach,
          sent,
        });

        sentKeys.add(sendKey);

        remainingToday -= 1;

        lastSentByEmail.set(
          normalizeEmail(draft.recipient_email),
          new Date(sentAt).getTime(),
        );

        console.log("Sent successfully.");

        console.log("Message ID: " + (result.id || "unknown"));
      } catch (error) {
        console.error("Send failed: " + error.message);
      }
    }

    if (dryRun) {
      fs.writeFileSync(
        PREVIEW_PATH,
        previews.length
          ? previews.join("\n")
          : "No emails would be sent in this run (limits/cooldown).\n",
        "utf8",
      );

      console.log("\nDry run: " + previews.length + " email(s) previewed.");
      console.log("Preview saved to:\n" + PREVIEW_PATH);

      return;
    }

    console.log("\nTotal sent records: " + sent.length);

    console.log("Persistent job state updated.");
  } catch (error) {
    console.error("Gmail outreach failed:");

    console.error(error.message);

    process.exitCode = 1;
  }
}

main();
