const listKeys = ["records", "results", "items", "data", "filings", "raises"];

export const parseRecords = (answer: unknown): Record<string, unknown>[] => {
  if (Array.isArray(answer)) return answer.filter(isRecord);
  if (!isRecord(answer)) return [];
  for (const key of listKeys) {
    const value = answer[key];
    if (Array.isArray(value)) return value.filter(isRecord);
  }
  return [answer];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
