const fs = require("fs");
const path = require("path");

const { validateJob } = require("./validate-jobs");

const filePath = path.join(
  __dirname,
  "..",
  "data",
  "test-valid-job.json"
);

const jobs = JSON.parse(
  fs.readFileSync(filePath, "utf8")
);

const windowEnd = new Date("2026-09-22T16:31:00+05:30");

const windowStart = new Date(
  windowEnd.getTime() - 72 * 60 * 60 * 1000
);

const result = validateJob(
  jobs[0],
  windowStart,
  windowEnd
);

console.log("Validation result:");
console.log(JSON.stringify(result, null, 2));

if (!result.valid) {
  console.error(
    `TEST FAILED: ${result.reason}`
  );

  process.exitCode = 1;
  return;
}

console.log("TEST PASSED");