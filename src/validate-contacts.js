const EMAIL_REGEX =
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_CONTACT_TYPES = [
  "recruiter",
  "talent_acquisition",
  "hiring_manager",
  "engineering_manager",
  "team_lead",
  "relevant_employee",
  "company_recruiting_contact",
];

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function validateContact(contact) {
  if (!contact.name) {
    return {
      valid: false,
      reason: "CONTACT_NAME_MISSING",
    };
  }

  if (!contact.company) {
    return {
      valid: false,
      reason: "COMPANY_MISSING",
    };
  }

  if (!contact.source_url) {
    return {
      valid: false,
      reason: "SOURCE_URL_MISSING",
    };
  }

  if (!contact.evidence) {
    return {
      valid: false,
      reason: "EVIDENCE_MISSING",
    };
  }

  const contactType =
    normalize(contact.contact_type);

  if (
    !ALLOWED_CONTACT_TYPES.includes(
      contactType
    )
  ) {
    return {
      valid: false,
      reason: "INVALID_CONTACT_TYPE",
    };
  }

  if (contact.email) {
    if (
      !EMAIL_REGEX.test(
        normalize(contact.email)
      )
    ) {
      return {
        valid: false,
        reason: "INVALID_EMAIL_FORMAT",
      };
    }

    if (
      contact.email_verified !== true
    ) {
      return {
        valid: false,
        reason: "EMAIL_NOT_VERIFIED",
      };
    }
  }

  if (
    !contact.email &&
    !contact.linkedin_url
  ) {
    return {
      valid: false,
      reason: "NO_CONTACT_METHOD",
    };
  }

  return {
    valid: true,
    reason: null,
  };
}

module.exports = {
  validateContact,
};