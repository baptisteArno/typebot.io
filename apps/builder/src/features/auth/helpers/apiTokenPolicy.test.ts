import {
  getApiTokenIssuance,
  getApiTokenStatus,
  newSessionIdForApiTokens,
} from "@typebot.io/lib/apiTokenPolicy";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const issuedAt = new Date("2025-01-01T00:00:00.001Z");
const before = new Date(issuedAt.getTime() - 1);
const after = new Date(issuedAt.getTime() + 1);
const oldSession = { id: "preexisting", expires: new Date("2099-01-01") };

beforeEach(() => {
  vi.stubEnv("TYPEBOT_API_TOKEN_VALID_AFTER", undefined);
  vi.stubEnv("TYPEBOT_API_TOKEN_ISSUANCE_PAUSED", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("issuance keeps its default until a cutoff is configured", () => {
  expect(newSessionIdForApiTokens()).toBeUndefined();
  expect(getApiTokenIssuance(oldSession)).toBe("available");
  expect(getApiTokenIssuance(null)).toBe("signInRequired");
  expect(getApiTokenStatus(before)).toBe("active");
});

test("a pause does not change existing access and never stamps a session", () => {
  process.env.TYPEBOT_API_TOKEN_ISSUANCE_PAUSED = "true";
  expect(getApiTokenIssuance(oldSession)).toBe("paused");
  expect(getApiTokenStatus(before)).toBe("active");
  process.env.TYPEBOT_API_TOKEN_VALID_AFTER = issuedAt.toISOString();
  expect(newSessionIdForApiTokens()).toBeUndefined();
  expect(getApiTokenIssuance(oldSession)).toBe("paused");
  process.env.TYPEBOT_API_TOKEN_ISSUANCE_PAUSED = "false";
  expect(getApiTokenIssuance(oldSession)).toBe("signInRequired");
});

test("session renewal cannot stand in for a sign-in after the cutoff", () => {
  process.env.TYPEBOT_API_TOKEN_VALID_AFTER = issuedAt.toISOString();
  expect(getApiTokenIssuance(oldSession)).toBe("signInRequired");
  const session = { id: newSessionIdForApiTokens() };
  expect(getApiTokenIssuance(session)).toBe("available");
  process.env.TYPEBOT_API_TOKEN_VALID_AFTER = after.toISOString();
  expect(getApiTokenIssuance(session)).toBe("signInRequired");
});

test("status uses the inclusive server cutoff", () => {
  process.env.TYPEBOT_API_TOKEN_VALID_AFTER = issuedAt.toISOString();
  expect(getApiTokenStatus(before)).toBe("revoked");
  expect(getApiTokenStatus(issuedAt)).toBe("revoked");
  expect(getApiTokenStatus(after)).toBe("active");
});

test("invalid or future cutoff cannot authorize issuance", () => {
  for (const value of ["", "invalid", "2099-01-01T00:00:00.000Z"]) {
    process.env.TYPEBOT_API_TOKEN_VALID_AFTER = value;
    expect(newSessionIdForApiTokens()).toBeUndefined();
    expect(getApiTokenIssuance(oldSession)).toBe("paused");
  }
});
