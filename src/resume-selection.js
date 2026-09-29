const path = require("path");
const { isGccLocation } = require("./validate-jobs");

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

function selectResume(location, workMode) {
  return isGccLocation(location, workMode) ? RESUMES.gcc : RESUMES.india;
}

module.exports = { selectResume };
