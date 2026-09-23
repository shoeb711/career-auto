const {
  createJobId,
  deduplicateJobs,
} = require("./job-identity");

const jobs = [
  {
    title: "Frontend Engineer",
    company: "Example Company",
    job_url:
      "https://example.com/jobs/frontend-engineer",
  },
  {
    title: "Frontend Engineer",
    company: "Example Company",
    job_url:
      "https://example.com/jobs/frontend-engineer?utm_source=linkedin",
  },
  {
    title: "React Developer",
    company: "Another Company",
    job_url:
      "https://example.com/jobs/react-developer",
  },
];

console.log("Generated IDs:");

for (const job of jobs) {
  console.log(
    createJobId(job)
  );
}

const uniqueJobs =
  deduplicateJobs(jobs);

console.log(
  "\nOriginal jobs:",
  jobs.length
);

console.log(
  "Unique jobs:",
  uniqueJobs.length
);

console.log(
  "\nUnique jobs:"
);

console.log(
  JSON.stringify(
    uniqueJobs,
    null,
    2
  )
);

if (uniqueJobs.length !== 2) {
  console.error(
    "\nTEST FAILED"
  );

  process.exitCode = 1;
  return;
}

console.log(
  "\nTEST PASSED"
);