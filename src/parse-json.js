function extractJsonArray(text) {
  if (!text || typeof text !== "string") {
    throw new Error(
      "Hermes response is empty or invalid"
    );
  }

  const cleanedText = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start =
    cleanedText.indexOf("[");

  const end =
    cleanedText.lastIndexOf("]");

  if (
    start === -1 ||
    end === -1 ||
    end <= start
  ) {
    throw new Error(
      `No JSON array found in Hermes response.\n\nResponse preview:\n${cleanedText.slice(
        0,
        1000
      )}`
    );
  }

  const jsonText =
    cleanedText.slice(
      start,
      end + 1
    );

  try {
    const parsed =
      JSON.parse(jsonText);

    if (!Array.isArray(parsed)) {
      throw new Error(
        "Parsed JSON is not an array"
      );
    }

    return parsed;
  } catch (error) {
    throw new Error(
      `Failed to parse Hermes JSON array: ${error.message}\n\nJSON preview:\n${jsonText.slice(
        0,
        1000
      )}`
    );
  }
}

module.exports = {
  extractJsonArray,
};