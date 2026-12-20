import { env } from "./index";

const names = [
  "AUTH_SESSION_SECRET",
  "SHEETS_STATE_SECRET",
  "UPLOAD_SIGNING_SECRET",
  "WHATSAPP_MEDIA_SECRET",
  "WHATSAPP_VERIFY_TOKEN",
] as const;

export const getSigningSecret = (name: (typeof names)[number]) => {
  // Existing self-hosted installations have only ENCRYPTION_SECRET.
  // Once any rotation setting is present, never accept it for signatures.
  if (
    env.CREDENTIALS_PHASE === undefined &&
    env.CREDENTIALS_KEY_1 === undefined &&
    names.every((key) => env[key] === undefined) &&
    env.ENCRYPTION_SECRET &&
    Buffer.byteLength(env.ENCRYPTION_SECRET) === 32
  )
    return env.ENCRYPTION_SECRET;
  const value = env[name];
  if (
    !value ||
    !/^[a-f0-9]{64}$/.test(value) ||
    value === env.CREDENTIALS_KEY_1 ||
    value === env.ENCRYPTION_SECRET ||
    names.some((other) => other !== name && env[other] === value)
  )
    throw new Error("Missing or reused signing secret");
  return value;
};
