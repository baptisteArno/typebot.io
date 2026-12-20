import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  createGoogleSheetsOAuthState,
  googleSheetsOAuthStateCookieName,
  parseGoogleSheetsOAuthState,
} from "./googleSheetsOAuthState";

const settings = vi.hoisted(() => ({
  NEXTAUTH_URL: "https://builder.example.test",
  SHEETS_STATE_SECRET: "",
}));
vi.mock("@typebot.io/env", () => ({ env: settings }));
afterEach(() => vi.useRealTimers());

const issue = () =>
  createGoogleSheetsOAuthState({
    userId: "owner",
    input: {
      workspaceId: "workspace",
      redirectUrl: "https://other.example.test/return",
    },
  });

it("binds the signed state to the initiating browser, account and workspace", () => {
  settings.SHEETS_STATE_SECRET = randomBytes(32).toString("hex");
  const { state, cookie } = issue();
  const payload = parseGoogleSheetsOAuthState(state);
  expect(payload).toMatchObject({
    userId: "owner",
    workspaceId: "workspace",
    redirectPath: "/typebots",
  });
  expect(cookie).toContain(
    googleSheetsOAuthStateCookieName + "=" + payload.nonce,
  );
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  settings.SHEETS_STATE_SECRET = randomBytes(32).toString("hex");
  expect(() => parseGoogleSheetsOAuthState(state)).toThrow(
    "Invalid OAuth state",
  );
});

it("requires a fresh authorization after expiry or an unsigned legacy redirect", () => {
  vi.useFakeTimers();
  settings.SHEETS_STATE_SECRET = randomBytes(32).toString("hex");
  const { state } = issue();
  const unsigned = Buffer.from(
    JSON.stringify({ workspaceId: "workspace" }),
  ).toString("base64");
  expect(() => parseGoogleSheetsOAuthState(unsigned)).toThrow(
    "Invalid OAuth state",
  );
  vi.advanceTimersByTime(601_000);
  expect(() => parseGoogleSheetsOAuthState(state)).toThrow(
    "Invalid OAuth state",
  );
});
