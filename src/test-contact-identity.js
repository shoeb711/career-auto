const {
  createContactId,
  deduplicateContacts,
} = require("./contact-identity");

const contacts = [
  {
    job_id: "job-123",
    name: "Jane Doe",
    email: "jane@example.com",
    linkedin_url: null,
  },
  {
    job_id: "job-123",
    name: "Jane Doe",
    email: "jane@example.com",
    linkedin_url: null,
  },
  {
    job_id: "job-456",
    name: "John Doe",
    email: "john@example.com",
    linkedin_url: null,
  },
];

console.log("Generated IDs:");

for (const contact of contacts) {
  console.log(createContactId(contact));
}

const uniqueContacts =
  deduplicateContacts(contacts);

console.log(
  "\nOriginal contacts:",
  contacts.length
);

console.log(
  "Unique contacts:",
  uniqueContacts.length
);

if (uniqueContacts.length !== 2) {
  console.error("TEST FAILED");

  process.exitCode = 1;
  return;
}

if (
  !uniqueContacts.every(
    (contact) =>
      typeof contact.id === "string" &&
      contact.id.length === 16
  )
) {
  console.error(
    "TEST FAILED: Missing stable contact IDs"
  );

  process.exitCode = 1;
  return;
}

console.log("\nTEST PASSED");