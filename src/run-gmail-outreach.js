const { sendEmail } = require("./send-gmail");
const { getState, saveState } = require("./job-state");
const { selectResume } = require("./resume-selection");
const { isGccLocation } = require("./validate-jobs");
const {
  normalizeEmail,
  getCooldownDays,
  buildLastSentByEmail,
  checkRecipientCooldown,
} = require("./outreach-dedup");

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

    const outreach = state.outreach || [];
    const sent = state.sent || [];
    const jobs = state.jobs || [];
    const jobsById = new Map(jobs.map((job) => [job.id, job]));

    const approvedDrafts = outreach.filter(
      (draft) => {
        const job = jobsById.get(draft.job_id);
        return (
          draft.send_status === "approved" &&
          job &&
          isGccLocation(job.location, job.work_mode)
        );
      },
    );

    const sentKeys = new Set(sent.map((item) => item.send_key));

    // Recipient-level guard: never email the same person again (for any job)
    // until the cooldown has passed.
    const cooldownDays = getCooldownDays();
    const lastSentByEmail = buildLastSentByEmail(sent);

    console.log("Outreach records: " + outreach.length);

    console.log("Approved drafts: " + approvedDrafts.length);

    console.log("Already sent: " + sent.length);

    console.log(
      "Recipient cooldown: " +
        cooldownDays +
        " days (" +
        lastSentByEmail.size +
        " recipients already contacted)",
    );

    if (approvedDrafts.length === 0) {
      console.log("\nNo approved outreach available for sending.");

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

      console.log(
        "\n[" +
          (index + 1) +
          "/" +
          approvedDrafts.length +
          "] Sending to " +
          draft.recipient_email,
      );

      try {
        const job = jobsById.get(draft.job_id);
        const resume = selectResume(job.location, job.work_mode);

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

        const updatedOutreach = updateOutreachStatus(outreach, draft.id, {
          send_status: "sent",
          sent_at: sentAt,
          gmail_message_id: result.id || null,
          gmail_thread_id: result.threadId || null,
        });

        saveState({
          ...state,
          outreach: updatedOutreach,
          sent,
        });

        sentKeys.add(sendKey);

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

    console.log("\nTotal sent records: " + sent.length);

    console.log("Persistent job state updated.");
  } catch (error) {
    console.error("Gmail outreach failed:");

    console.error(error.message);

    process.exitCode = 1;
  }
}

main();
