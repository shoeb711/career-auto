const { validateJob } = require("./validate-jobs");

const windowEnd = new Date(
  "2026-09-22T12:00:00.000Z"
);

const windowStart = new Date(
  windowEnd.getTime() -
    72 * 60 * 60 * 1000
);

const validJob = {
  title: "Frontend Engineer",
  company: "Example Company",
  location: "Dubai, UAE",
  work_mode: "On-site",
  employment_type: "Full-time",
  description:
    "Build React applications.",
  skills: ["React", "JavaScript"],
  posted_date: "2026-09-22",
  posting_date_verified: true,
};

const oldJob = {
  ...validJob,
  posted_date: "2026-09-10",
};

const unknownDateJob = {
  ...validJob,
  posted_date: null,
  posting_date_verified: false,
};

const internshipJob = {
  ...validJob,
  employment_type: "Internship",
};

const locationJob = {
  ...validJob,
  location: "Dubai, United Arab Emirates",
  work_mode: "On-site",
};

console.log("VALID JOB:");
console.log(
  validateJob(
    validJob,
    windowStart,
    windowEnd
  )
);

console.log("\nOLD JOB:");
console.log(
  validateJob(
    oldJob,
    windowStart,
    windowEnd
  )
);

console.log("\nUNKNOWN DATE JOB:");
console.log(
  validateJob(
    unknownDateJob,
    windowStart,
    windowEnd
  )
);

console.log("\nINTERNSHIP:");
console.log(
  validateJob(
    internshipJob,
    windowStart,
    windowEnd
  )
);

console.log("\nWRONG LOCATION:");
console.log(
  validateJob(
    locationJob,
    windowStart,
    windowEnd
  )
);
