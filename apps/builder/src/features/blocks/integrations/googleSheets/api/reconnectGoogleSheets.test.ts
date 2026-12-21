import { beforeEach, describe, expect, it, mock } from "bun:test";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.GOOGLE_SHEETS_CLIENT_ID = "test-client";

process.env.GOOGLE_SHEETS_CLIENT_SECRET = "fixture";

const user = { id: "admin", email: "admin@example.com" };
mock.module("@typebot.io/auth/lib/nextAuth", () => ({
  auth: async () => ({ user }),
}));
const findFirst = mock();
const update = mock();
const getToken = mock();
const getTokenInfo = mock();
const decrypt = mock();
const encrypt = mock();
const credentials = { findFirst, update };
const get = mock();
mock.module("next/headers", () => ({ cookies: async () => ({ get }) }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials,
    $transaction: (run: (tx: unknown) => unknown) =>
      run({ credentials, $queryRaw: async () => [{ id: "sheets" }] }),
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({ decrypt }));
mock.module("@typebot.io/credentials/encrypt", () => ({ encrypt }));
mock.module("google-auth-library", () => ({
  OAuth2Client: class {
    generateAuthUrl({ state }: { state: string }) {
      return `https://accounts.example.com/consent?state=${state}`;
    }
    getToken = getToken;
    getTokenInfo = getTokenInfo;
  },
}));

const { POST } = await import(
  "@/app/api/credentials/google-sheets/reconnect/route"
);
const { googleSheetsScopes } = await import("./createGoogleSheetsClient");
const { parseGoogleSheetsOAuthState } = await import(
  "./googleSheetsOAuthState"
);
const { handleHandleCallback } = await import("./handleHandleCallback");

const workspaceId = "workspace";
const row = {
  id: "sheets",
  workspaceId,
  workspace: { members: [{ userId: user.id, role: "ADMIN" }] },
  name: "original@example.com",
  type: "google sheets",
  iv: "iv",
  data: "encrypted",
  refreshReservationId: "reconnect",
};
const info = {
  email: row.name,
  sub: "owner",
  aud: "test-client",
  email_verified: "true",
  scopes: googleSheetsScopes,
};
const start = (email = row.name, site = "same-origin", redirectUrl = "") =>
  POST(
    new Request(
      "https://app.typebot.io/api/credentials/google-sheets/reconnect",
      {
        method: "POST",
        headers: { "sec-fetch-site": site },
        body: new URLSearchParams({
          workspaceId,
          credentialsId: row.id,
          email,
          redirectUrl,
        }),
      },
    ),
  );

let state: string;
const callback = (
  input: { code?: string; error?: string; state?: string } = { code: "test" },
) => handleHandleCallback({ input: { state, ...input }, context: { user } });

describe("Google Sheets reconnection", () => {
  beforeEach(async () => {
    findFirst.mockReset().mockResolvedValue(row);
    update.mockClear();
    decrypt.mockResolvedValue({});
    encrypt.mockResolvedValue({ encryptedData: "replacement", iv: "new" });
    getToken.mockReset().mockResolvedValue({
      tokens: { access_token: "access", refresh_token: "refresh" },
    });
    getTokenInfo.mockResolvedValue(info);
    const response = await start();
    expect(response.status).toBe(200);
    const { consentUrl } = await response.json();
    state = new URL(consentUrl).searchParams.get("state") ?? "";
    const { nonce } = parseGoogleSheetsOAuthState(state);
    expect(response.headers.get("set-cookie")).toContain(`=${nonce};`);
    get.mockReturnValue({ value: nonce });
  });

  it("refuses cross-site requests, the wrong address and non-admins before consent", async () => {
    expect((await start(row.name, "cross-site")).status).toBe(403);
    expect((await start("wrong@example.com")).status).toBe(400);
    findFirst.mockResolvedValue({ ...row, workspace: { members: [] } });
    expect((await start()).status).toBe(404);
  });

  it("keeps only the settings origin when returning from Google", async () => {
    const response = await start(
      row.name,
      "same-origin",
      `https://app.typebot.io/w/${workspaceId}/settings/credentials?from=create&folderId=folder&stripe=PRO`,
    );
    const { consentUrl } = await response.json();
    state = new URL(consentUrl).searchParams.get("state") ?? "";
    get.mockReturnValue({ value: parseGoogleSheetsOAuthState(state).nonce });
    expect((await callback()).headers.location).toBe(
      `/w/${workspaceId}/settings/credentials?from=create&folderId=folder&sheetsReconnect=connected`,
    );
  });

  it("binds a legacy connection in place and releases the old refresh reservation", async () => {
    const { headers } = await callback();
    expect(headers.location).toBe(
      `/w/${workspaceId}/settings/credentials?sheetsReconnect=connected`,
    );
    expect(headers["set-cookie"]).toContain("Max-Age=0");
    expect(encrypt).toHaveBeenCalledWith(
      expect.objectContaining({ googleSubject: info.sub }),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: row.id, workspaceId, type: row.type },
      data: { data: "replacement", iv: "new", refreshReservationId: null },
    });
  });

  it("rejects a stripped intent, wrong browser, or cancelled consent before exchange", async () => {
    await expect(
      callback({ code: "test", state: state.replace(/^reconnect\./, "") }),
    ).rejects.toThrow();
    expect(
      (await callback({ error: "access_denied" })).headers.location,
    ).toEndWith("=cancelled");
    get.mockReturnValue({ value: "different" });
    await expect(callback()).rejects.toThrow();
    expect(getToken).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("checks admin rights, scope and the connection snapshot before exchanging a code", async () => {
    for (const change of [
      { workspace: { members: [{ userId: user.id, role: "MEMBER" }] } },
      { workspaceId: "other" },
      { type: "gmail" },
      { iv: "newer" },
    ]) {
      findFirst.mockResolvedValue({ ...row, ...change });
      expect((await callback()).headers.location).toEndWith(
        "iv" in change ? "=connection-changed" : "=failed",
      );
    }
    expect(getToken).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("requires the original verified account, client, scopes and a refresh token", async () => {
    for (const change of [
      { email: "other@example.com" },
      { email_verified: "false" },
      { sub: undefined },
      { aud: "other-client" },
      { scopes: [] },
    ]) {
      getTokenInfo.mockResolvedValueOnce({ ...info, ...change });
      expect((await callback()).headers.location).toEndWith(
        "email" in change ? "=original-account-required" : "=failed",
      );
    }
    getToken.mockResolvedValueOnce({ tokens: { access_token: "short-lived" } });
    expect((await callback()).headers.location).toEndWith("=failed");
    decrypt.mockResolvedValue({ googleSubject: "previous-owner" });
    expect((await callback()).headers.location).toEndWith(
      "=original-account-required",
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("checks again under lock if access or credentials changed during consent", async () => {
    for (const change of [
      { refreshReservationId: "refresh-in-progress" },
      { workspace: { members: [] } },
      { data: "already-reconnected" },
    ]) {
      findFirst
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...row, ...change });
      expect((await callback()).headers.location).toEndWith(
        "workspace" in change ? "=failed" : "=connection-changed",
      );
    }
    expect(getToken).toHaveBeenCalledTimes(3);
    expect(update).not.toHaveBeenCalled();
  });
});
