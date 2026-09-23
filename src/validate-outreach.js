const fs = require("fs");
const path = require("path");

const {
  getState,
  saveState,
} = require("./job-state");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

const APPROVED_PATH =
  path.join(
    JOB_AGENT_DIR,
    "data",
    "approved-outreach.json"
  );

const REJECTED_PATH =
  path.join(
    JOB_AGENT_DIR,
    "data",
    "rejected-outreach.json"
  );

const EMAIL_REGEX =
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateDraft(draft) {
  if (!draft.job_id) {
    return {
      valid: false,
      reason: "JOB_ID_MISSING",
    };
  }

  if (!draft.contact_id) {
    return {
      valid: false,
      reason: "CONTACT_ID_MISSING",
    };
  }

  /*
   * Hermes may intentionally return this status
   * when a verified email does not exist.
   *
   * This is not a malformed draft.
   * It simply cannot enter the Gmail send queue.
   */
  if (
    draft.status ===
    "blocked_no_verified_email"
  ) {
    return {
      valid: false,
      reason:
        "NO_VERIFIED_EMAIL",
    };
  }

  if (!draft.recipient_email) {
    return {
      valid: false,
      reason:
        "RECIPIENT_EMAIL_MISSING",
    };
  }

  if (
    !EMAIL_REGEX.test(
      draft.recipient_email.trim()
    )
  ) {
    return {
      valid: false,
      reason: "INVALID_EMAIL",
    };
  }

  if (
    !draft.subject?.trim()
  ) {
    return {
      valid: false,
      reason:
        "SUBJECT_MISSING",
    };
  }

  if (
    !draft.body?.trim()
  ) {
    return {
      valid: false,
      reason: "BODY_MISSING",
    };
  }

  if (
    !draft.job_url?.trim()
  ) {
    return {
      valid: false,
      reason:
        "JOB_URL_MISSING",
    };
  }

  if (
    draft.status !== "draft"
  ) {
    return {
      valid: false,
      reason:
        "DRAFT_NOT_SENDABLE",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

function main() {
  try {
    const state =
      getState();

    const drafts =
      state.outreach || [];

    console.log(
      `Outreach drafts available: ${drafts.length}`
    );

    if (
      drafts.length === 0
    ) {
      console.log(
        "No outreach drafts available."
      );

      return;
    }

    const approved = [];
    const rejected = [];

    for (
      const draft of drafts
    ) {
      const result =
        validateDraft(
          draft
        );

      if (
        result.valid
      ) {
        const approvedDraft = {
          ...draft,
          send_status:
            "approved",
          validation_reason:
            null,
        };

        approved.push(
          approvedDraft
        );
      } else {
        const rejectedDraft = {
          ...draft,
          send_status:
            "rejected",
          rejection_reason:
            result.reason,
        };

        rejected.push(
          rejectedDraft
        );
      }
    }

    /*
     * Update persistent outreach state.
     *
     * Approved drafts become:
     *   send_status = approved
     *
     * Rejected drafts become:
     *   send_status = rejected
     */
    const updatedOutreach =
      drafts.map(
        (draft) => {
          const approvedDraft =
            approved.find(
              (item) =>
                item.id ===
                draft.id
            );

          if (
            approvedDraft
          ) {
            return approvedDraft;
          }

          const rejectedDraft =
            rejected.find(
              (item) =>
                item.id ===
                draft.id
            );

          if (
            rejectedDraft
          ) {
            return rejectedDraft;
          }

          return draft;
        }
      );

    saveState({
      ...state,
      outreach:
        updatedOutreach,
    });

    fs.writeFileSync(
      APPROVED_PATH,
      JSON.stringify(
        approved,
        null,
        2
      ),
      "utf8"
    );

    fs.writeFileSync(
      REJECTED_PATH,
      JSON.stringify(
        rejected,
        null,
        2
      ),
      "utf8"
    );

    console.log(
      `Drafts:    ${drafts.length}`
    );

    console.log(
      `Approved:  ${approved.length}`
    );

    console.log(
      `Rejected:  ${rejected.length}`
    );

    console.log(
      `\nApproved drafts saved to:`
    );

    console.log(
      APPROVED_PATH
    );

    console.log(
      `\nPersistent outreach state updated.`
    );
  } catch (error) {
    console.error(
      "Outreach validation failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();