import { createHash, randomBytes } from "node:crypto";

export const createResultKey = () => randomBytes(32).toString("base64url");

// The leading letter keeps an ID such as "12e45…" from being read as a number
// once it is saved in a variable.
export const getResultIdFromKey = (resultKey: string) =>
  `r${createHash("sha256").update(resultKey).digest("hex").slice(0, 32)}`;

export const isResultIdDerivedFromKey = (resultId: string) =>
  /^r[0-9a-f]{32}$/.test(resultId);
