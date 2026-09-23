const fs = require("fs");
const path = require("path");

const {
  validateContact,
} = require("./validate-contacts");

const JOB_AGENT_DIR =
  path.resolve(__dirname, "..");

const INPUT_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "contacts.json"
);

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

function loadContacts() {
  const content = fs.readFileSync(
    INPUT_PATH,
    "utf8"
  );

  const contacts = JSON.parse(content);

  if (!Array.isArray(contacts)) {
    throw new Error(
      "contacts.json must contain an array"
    );
  }

  return contacts;
}

function validateContacts(contacts) {
  const validatedContacts = [];
  const rejectedContacts = [];

  for (const contact of contacts) {
    const result =
      validateContact(contact);

    if (result.valid) {
      validatedContacts.push({
        ...contact,
        status: "validated",
      });
    } else {
      rejectedContacts.push({
        ...contact,
        status: "rejected",
        rejection_reason:
          result.reason,
      });
    }
  }

  return {
    validatedContacts,
    rejectedContacts,
  };
}

function saveResults(
  validatedContacts,
  rejectedContacts
) {
  fs.writeFileSync(
    VALIDATED_PATH,
    JSON.stringify(
      validatedContacts,
      null,
      2
    ),
    "utf8"
  );

  fs.writeFileSync(
    REJECTED_PATH,
    JSON.stringify(
      rejectedContacts,
      null,
      2
    ),
    "utf8"
  );
}

function main() {
  try {
    const contacts =
      loadContacts();

    const {
      validatedContacts,
      rejectedContacts,
    } = validateContacts(
      contacts
    );

    saveResults(
      validatedContacts,
      rejectedContacts
    );

    console.log(
      "\n========== CONTACT VALIDATION ==========\n"
    );

    console.log(
      `Discovered contacts : ${contacts.length}`
    );

    console.log(
      `Validated contacts  : ${validatedContacts.length}`
    );

    console.log(
      `Rejected contacts   : ${rejectedContacts.length}`
    );

    console.log(
      "\n---------- Rejection Reasons ----------\n"
    );

    const reasons = {};

    for (const contact of rejectedContacts) {
      const reason =
        contact.rejection_reason ||
        "UNKNOWN";

      reasons[reason] =
        (reasons[reason] || 0) + 1;
    }

    for (const [reason, count] of Object.entries(
      reasons
    )) {
      console.log(
        `${reason}: ${count}`
      );
    }

    console.log(
      "\nValidated contacts saved to:"
    );

    console.log(
      VALIDATED_PATH
    );

    console.log(
      "\nRejected contacts saved to:"
    );

    console.log(
      REJECTED_PATH
    );

    console.log(
      "\n========================================\n"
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