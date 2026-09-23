const {
  sendEmail,
} = require("./send-gmail");

const {
  getState,
  saveState,
} = require("./job-state");

function createSendKey(
  draft
) {
  return [
    draft.job_id,
    draft.contact_id,
    draft.recipient_email
      .trim()
      .toLowerCase(),
  ].join("|");
}

function updateOutreachStatus(
  outreach,
  id,
  updates
) {
  return outreach.map(
    (item) => {
      if (
        item.id !== id
      ) {
        return item;
      }

      return {
        ...item,
        ...updates,
      };
    }
  );
}

async function main() {
  try {
    const state =
      getState();

    const outreach =
      state.outreach || [];

    const sent =
      state.sent || [];

    const approvedDrafts =
      outreach.filter(
        (draft) =>
          draft.send_status ===
          "approved"
      );

    const sentKeys =
      new Set(
        sent.map(
          (item) =>
            item.send_key
        )
      );

    console.log(
      `Outreach records: ${outreach.length}`
    );

    console.log(
      `Approved drafts: ${approvedDrafts.length}`
    );

    console.log(
      `Already sent: ${sent.length}`
    );

    if (
      approvedDrafts.length ===
      0
    ) {
      console.log(
        "\nNo approved outreach available for sending."
      );

      return;
    }

    for (
      const [index, draft]
      of approvedDrafts.entries()
    ) {
      const sendKey =
        createSendKey(
          draft
        );

      if (
        sentKeys.has(sendKey)
      ) {
        console.log(
          `\n[${index + 1}/${approvedDrafts.length}] Already sent — skipping`
        );

        continue;
      }

      console.log(
        `\n[${index + 1}/${approvedDrafts.length}] Sending to ${draft.recipient_email}`
      );

      try {
        const result =
          await sendEmail({
            to:
              draft.recipient_email,
            subject:
              draft.subject,
            body:
              draft.body,
          });

        const sentAt =
          new Date().toISOString();

        const record = {
          send_key:
            sendKey,

          id:
            `${draft.id}:sent`,

          job_id:
            draft.job_id,

          contact_id:
            draft.contact_id,

          outreach_id:
            draft.id,

          recipient_email:
            draft.recipient_email,

          subject:
            draft.subject,

          gmail_message_id:
            result.id || null,

          gmail_thread_id:
            result.threadId ||
            null,

          sent_at:
            sentAt,

          status:
            "sent",
        };

        /*
         * Persist the send record.
         */
        sent.push(
          record
        );

        /*
         * Mark the outreach itself as sent.
         */
        const updatedOutreach =
          updateOutreachStatus(
            outreach,
            draft.id,
            {
              send_status:
                "sent",

              sent_at:
                sentAt,

              gmail_message_id:
                result.id ||
                null,

              gmail_thread_id:
                result.threadId ||
                null,
            }
          );

        /*
         * Persist everything atomically
         * through the state file.
         */
        saveState({
          ...state,
          outreach:
            updatedOutreach,
          sent,
        });

        sentKeys.add(
          sendKey
        );

        console.log(
          "Sent successfully."
        );

        console.log(
          `Message ID: ${
            result.id ||
            "unknown"
          }`
        );
      } catch (error) {
        console.error(
          `Send failed: ${error.message}`
        );
      }
    }

    console.log(
      `\nTotal sent records: ${sent.length}`
    );

    console.log(
      "Persistent job state updated."
    );
  } catch (error) {
    console.error(
      "Gmail outreach failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();