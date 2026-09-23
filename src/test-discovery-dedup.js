const {
  deduplicateJobs,
} = require("./job-identity");

const sampleJobs = [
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
    company: "Example Company",
    job_url:
      "https://example.com/jobs/react-developer",
  },
];

const jobs =
  deduplicateJobs(sampleJobs);

console.log(
  JSON.stringify(
    jobs,
    null,
    2
  )
);

if (jobs.length !== 2) {
  console.error(
    "TEST FAILED"
  );

  process.exitCode = 1;
  return;
}

if (
  !jobs.every(
    (job) =>
      typeof job.id === "string" &&
      job.id.length === 16
  )
) {
  console.error(
    "TEST FAILED: Missing stable IDs"
  );

  process.exitCode = 1;
  return;
}

console.log(
  "\nTEST PASSED"
);