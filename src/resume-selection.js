const path = require("path");

const JOB_AGENT_DIR = path.resolve(__dirname, "..");
const ASSETS_DIR = path.join(JOB_AGENT_DIR, "assets");

const RESUMES = {
  gcc: {
    path: path.join(ASSETS_DIR, "Shoeb_Shaikh_resume_GCC.pdf"),
    fileName: "Shoeb_Shaikh_resume_GCC.pdf",
  },
  india: {
    path: path.join(ASSETS_DIR, "Shoeb_Shaikh_resume_India.pdf"),
    fileName: "Shoeb_Shaikh_resume_India.pdf",
  },
};

const GCC_LOCATION_TERMS = [
  "gcc",
  "united arab emirates",
  "uae",
  "emirates",
  "dubai",
  "abu dhabi",
  "sharjah",
  "saudi arabia",
  "ksa",
  "riyadh",
  "jeddah",
  "dammam",
  "khobar",
  "qatar",
  "doha",
  "oman",
  "muscat",
  "bahrain",
  "kuwait",
];

function selectResume(location) {
  const normalizedLocation = String(location || "").toLowerCase();

  const isGcc = GCC_LOCATION_TERMS.some((term) => {
    if (term === "uae" || term === "ksa") {
      return new RegExp(`\\b${term}\\b`, "i").test(normalizedLocation);
    }

    return normalizedLocation.includes(term);
  });

  return isGcc ? RESUMES.gcc : RESUMES.india;
}

module.exports = { selectResume };
