const {
  validateContact,
} = require("./validate-contacts");

const validContact = {
  name: "Jane Doe",
  role: "Talent Acquisition Partner",
  company: "Example Company",
  email: "jane@example.com",
  linkedin_url: null,
  source_url:
    "https://example.com/team/jane-doe",
  contact_type:
    "talent_acquisition",
  email_verified: true,
  evidence:
    "Company website identifies Jane Doe as a Talent Acquisition Partner.",
};

const unverifiedEmail = {
  ...validContact,
  email_verified: false,
};

const guessedEmail = {
  ...validContact,
  email:
    "probably.jane@example.com",
  email_verified: false,
};

const linkedinOnly = {
  ...validContact,
  email: null,
  email_verified: false,
  linkedin_url:
    "https://www.linkedin.com/in/jane-doe",
};

const tests = [
  {
    name: "Valid verified contact",
    contact: validContact,
    expected: true,
  },
  {
    name: "Unverified email",
    contact: unverifiedEmail,
    expected: false,
  },
  {
    name: "Guessed/unverified email",
    contact: guessedEmail,
    expected: false,
  },
  {
    name: "LinkedIn-only contact",
    contact: linkedinOnly,
    expected: true,
  },
];

let failed = false;

for (const test of tests) {
  const result =
    validateContact(
      test.contact
    );

  console.log(
    `${test.name}:`,
    result
  );

  if (
    result.valid !==
    test.expected
  ) {
    failed = true;
  }
}

if (failed) {
  console.error(
    "\nTEST FAILED"
  );

  process.exitCode = 1;
  return;
}

console.log(
  "\nTEST PASSED"
);