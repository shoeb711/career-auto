const fs = require("fs");
const path = require("path");

const {
  getState,
  saveState,
} = require("./job-state");

const {
  validateContact,
} = require("./validate-contacts");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

const VALIDATED_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "validated-contacts.json"
);

const REJECTED_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "rejected-contacts.json"
);

function saveJson(
  filePath,
  data
) {
  fs.writeFileSync(
    filePath,
    JSON.stringify(
      data,
      null,
      2
    ),
    "utf8"
  );
}

function main() {
  try {
    const state =
      getState();

    const contacts =
      state.contacts || [];

    console.log(
      `Contacts available for validation: ${contacts.length}`
    );

    if (contacts.length === 0) {
      console.log(
        "No contacts available."
      );

      return;
    }

    const validatedContacts = [];
    const rejectedContacts = [];

    for (const contact of contacts) {
      const result =
        validateContact(
          contact
        );

      if (result.valid) {
        const validatedContact = {
          ...contact,
          status: "validated",
          validation_reason: null,
        };

        validatedContacts.push(
          validatedContact
        );
      } else {
        const rejectedContact = {
          ...contact,
          status: "rejected",
          validation_reason:
            result.reason,
        };

        rejectedContacts.push(
          rejectedContact
        );
      }
    }

    /*
     * Update the persistent state.
     *
     * Important:
     * Preserve every contact while changing
     * only its validation status/reason.
     */
    const updatedContacts =
      contacts.map(
        (contact) => {
          const validated =
            validatedContacts.find(
              (item) =>
                item.id ===
                contact.id
            );

          if (validated) {
            return validated;
          }

          const rejected =
            rejectedContacts.find(
              (item) =>
                item.id ===
                contact.id
            );

          if (rejected) {
            return rejected;
          }

          return contact;
        }
      );

    saveState({
      ...state,
      contacts:
        updatedContacts,
    });

    saveJson(
      VALIDATED_PATH,
      validatedContacts
    );

    saveJson(
      REJECTED_PATH,
      rejectedContacts
    );

    console.log(
      `Valid contacts: ${validatedContacts.length}`
    );

    console.log(
      `Rejected contacts: ${rejectedContacts.length}`
    );

    console.log(
      `Validated contacts saved to:\n${VALIDATED_PATH}`
    );

    console.log(
      `Rejected contacts saved to:\n${REJECTED_PATH}`
    );
  } catch (error) {
    console.error(
      "Contact validation failed:"
    );

    console.error(
      error.message
    );

    process.exitCode = 1;
  }
}

main();