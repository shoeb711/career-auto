const { extractJsonArray } = require("./parse-json");

const hermesResponse = `
Returning verified discoveries...

[
  {
    "title": "Test Job",
    "company": "Test Company"
  }
]
`;

const result = extractJsonArray(hermesResponse);

console.log(result);