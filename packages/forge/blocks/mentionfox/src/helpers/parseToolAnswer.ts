type ToolAnswer = {
  text: string;
  data: unknown;
};

export const parseToolAnswer = (response: unknown): ToolAnswer => {
  if (!isObject(response))
    throw new Error("MentionFox sent an unreadable answer");
  if (isObject(response.error))
    throw new Error(
      typeof response.error.message === "string"
        ? response.error.message
        : "MentionFox returned an error",
    );
  const result = response.result;
  if (!isObject(result)) throw new Error("MentionFox sent an empty answer");
  const text = Array.isArray(result.content)
    ? result.content
        .map((part) =>
          isObject(part) && typeof part.text === "string" ? part.text : "",
        )
        .filter((part) => part !== "")
        .join("\n")
    : "";
  if (result.isError === true)
    throw new Error(text || "MentionFox could not run this action");
  return { text, data: parseJson(text) };
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
