import { createHash, randomBytes } from "node:crypto";

export const createResultWriteKey = () => randomBytes(32).toString("base64url");

/**
 * The ID of a result started by the old engine is the hash of its write
 * key. Only the visitor who started it receives the key, so knowing the ID is
 * not enough to write to the result.
 */
export const getResultIdFromWriteKey = (writeKey: unknown) =>
  typeof writeKey === "string" && writeKey
    ? createHash("sha256").update(writeKey).digest("hex")
    : undefined;
