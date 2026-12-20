import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { call } from "@orpc/server";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.example.com";
const post = mock();
const workspace = { findFirst: mock(), updateMany: mock() };
const personal = { findFirst: mock(), updateMany: mock() };
const findWorkspace = mock();
mock.module("@sentry/nextjs", () => ({
  setUser: mock(),
  addBreadcrumb: mock(),
  captureException: mock(),
}));
mock.module("@typebot.io/lib/ky", () => ({ ky: { post } }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: workspace,
    userCredentials: personal,
    workspace: { findFirst: findWorkspace },
  },
}));

const { credentialsRouter } = await import("./router");
const context = {
  authenticate: async () => ({
    id: "owner",
    email: "owner@example.com",
    groupTitlesAutoGeneration: null,
  }),
};
const read = (scope: "workspace" | "user") =>
  call(
    credentialsRouter.getCredentials,
    scope === "user"
      ? { scope, credentialsId: "row" }
      : { scope, credentialsId: "row", workspaceId: "ws" },
    { context },
  );
const reconnect = (scope: "workspace" | "user") =>
  call(
    credentialsRouter.updateOAuthCredentials,
    {
      ...(scope === "user" ? { scope } : { workspaceId: "ws" }),
      blockType: "gmail",
      code: "code",
      name: "Gmail",
      credentialsId: "row",
    },
    { context },
  );

const { encrypt } = await import("@typebot.io/credentials/encrypt");
const { decrypt } = await import("@typebot.io/credentials/decrypt");
const { decryptAndRefreshCredentialsData: refresh } = await import(
  "@typebot.io/credentials/decryptAndRefreshCredentials"
);
const oldClient = { id: "platform", secret: "previous" };
const own = { id: "custom", secret: "own" };
const expired = {
  accessToken: "expired",
  refreshToken: "refresh",
  expiryDate: 1,
};
const userId = "owner";
const originalId = process.env.GMAIL_CLIENT_ID;
const originalSecret = process.env.GMAIL_CLIENT_SECRET;

beforeEach(() => {
  process.env.GMAIL_CLIENT_ID = oldClient.id;
  process.env.GMAIL_CLIENT_SECRET = "current";
  findWorkspace
    .mockReset()
    .mockResolvedValue({ id: "ws", members: [{ userId, role: "ADMIN" }] });
  for (const table of [workspace, personal]) {
    table.findFirst.mockReset().mockResolvedValue(null);
    table.updateMany.mockReset().mockResolvedValue({ count: 1 });
  }
  post.mockReset().mockReturnValue({
    json: async () => ({ access_token: "new", expires_in: 3600 }),
  });
});

afterEach(() => {
  if (originalId === undefined) delete process.env.GMAIL_CLIENT_ID;
  else process.env.GMAIL_CLIENT_ID = originalId;
  if (originalSecret === undefined) delete process.env.GMAIL_CLIENT_SECRET;
  else process.env.GMAIL_CLIENT_SECRET = originalSecret;
});

const row = async (data: object) => {
  const { encryptedData, iv } = await encrypt(data);
  return { id: "row", type: "gmail", name: "Gmail", data: encryptedData, iv };
};

describe("Google OAuth connections", () => {
  for (const scope of ["user", "workspace"] as const) {
    const table = scope === "user" ? personal : workspace;
    const owner = scope === "user" ? { userId } : { workspaceId: "ws" };
    it(`rotates a cached default client in ${scope} without persisting or returning its secret`, async () => {
      const saved = await row({ ...expired, client: oldClient });
      table.findFirst.mockResolvedValue(saved);
      expect(await read(scope)).toEqual({ name: "Gmail", data: {} });
      expect(table.findFirst.mock.calls[0][0].where).toEqual({
        id: "row",
        ...owner,
      });
      expect(await refresh(saved, "gmail", owner)).toEqual({
        accessToken: "new",
      });
      expect(post.mock.calls[0][1].json).toMatchObject({
        client_id: "platform",
        client_secret: "current",
      });
      const { where, data } = table.updateMany.mock.calls[1][0];
      expect(where).toEqual({
        id: "row",
        type: "gmail",
        iv: saved.iv,
        data: saved.data,
        refreshReservationId: expect.any(String),
        ...owner,
      });
      expect(await decrypt(data.data, data.iv)).toEqual({
        accessToken: "new",
        refreshToken: "refresh",
        expiryDate: expect.any(Number),
      });
    });
    it(`keeps Sheets tokens out of the ${scope} editor`, async () => {
      table.findFirst.mockResolvedValue({
        type: "google sheets",
        name: "Sheets",
        data: "not needed",
        iv: "unused",
      });
      expect(await read(scope)).toEqual({ name: "Sheets", data: {} });
    });
    it(`refuses an unavailable ${scope} connection before exchanging the code`, async () => {
      await expect(reconnect(scope)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(post.mock.calls).toHaveLength(0);
    });
    it(`preserves the ${scope} connection when Gmail access is denied`, async () => {
      table.findFirst.mockResolvedValue({ iv: "before" });
      post.mockReturnValue({
        json: async () => ({
          access_token: "new",
          refresh_token: "replacement",
          expires_in: 3600,
          scope: "openid https://www.googleapis.com/auth/userinfo.email",
        }),
      });
      await expect(reconnect(scope)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(table.updateMany.mock.calls).toHaveLength(0);
    });
    it(`reconnects a ${scope} account without switching owners`, async () => {
      table.findFirst.mockResolvedValue({ iv: "before" });
      post.mockReturnValue({
        json: async () => ({
          access_token: "new",
          scope: "openid https://www.googleapis.com/auth/gmail.modify",
          refresh_token: "replacement",
          expires_in: 3600,
        }),
      });
      expect(await reconnect(scope)).toEqual({ credentialsId: "row" });
      const { where, data } = table.updateMany.mock.calls[0][0];
      expect(where).toEqual({
        id: "row",
        type: "gmail",
        iv: "before",
        ...owner,
      });
      expect(await decrypt(data.data, data.iv)).toEqual({
        accessToken: "new",
        refreshToken: "replacement",
        expiryDate: expect.any(Number),
      });
    });
  }
  for (const [format, saved] of Object.entries({
    client: { ...expired, client: own },
    customClient: { ...expired, customClient: own },
    nested: { credentials: expired, customClient: own },
  })) {
    it(`keeps the ${format} app through two refreshes without a platform client`, async () => {
      delete process.env.GMAIL_CLIENT_ID;
      delete process.env.GMAIL_CLIENT_SECRET;
      const record = await row(saved);
      personal.findFirst.mockResolvedValue(record);
      expect(await read("user")).toEqual({
        name: "Gmail",
        data: { client: { id: "custom" } },
      });
      for (let i = 0; i < 2; i++) {
        expect(await refresh(record, "gmail", { userId })).toEqual({
          accessToken: "new",
        });
        expect(post.mock.calls[i][1].json).toMatchObject({
          client_id: "custom",
          client_secret: "own",
        });
        const { data } = personal.updateMany.mock.calls[i * 2 + 1][0];
        const stored = await decrypt(data.data, data.iv);
        expect(stored).toMatchObject({
          customClient: own,
          refreshToken: "refresh",
        });
        Object.assign(record, await row({ ...stored, expiryDate: 1 }));
      }
    });
  }
  it("returns only the access token on a cache hit", async () => {
    const cached = await row({
      ...expired,
      expiryDate: Date.now() + 60000,
      client: oldClient,
    });
    expect(await refresh(cached, "gmail", { userId })).toEqual({
      accessToken: "expired",
    });
    expect(post.mock.calls).toHaveLength(0);
  });
  it("does not use a conflicting or mismatched connection", async () => {
    const record = await row({
      ...expired,
      client: own,
      customClient: oldClient,
    });
    expect(await refresh(record, "gmail", { userId })).toBeUndefined();
    expect(
      await refresh({ ...record, type: "smtp" }, "gmail", { userId }),
    ).toBeUndefined();
    expect(post.mock.calls).toHaveLength(0);
  });
  it("uses a concurrent refresh only for the same grant", async () => {
    personal.updateMany.mockResolvedValue({ count: 0 });
    const winner = {
      ...expired,
      accessToken: "concurrent",
      expiryDate: Date.now() + 60000,
    };
    personal.findFirst
      .mockResolvedValueOnce({ refreshReservationId: "pending" })
      .mockResolvedValue(await row(winner));
    expect(await refresh(await row(expired), "gmail", { userId })).toEqual({
      accessToken: "concurrent",
    });
    personal.findFirst.mockResolvedValue(
      await row({ ...winner, customClient: own }),
    );
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    personal.findFirst.mockResolvedValue(
      await row({ ...winner, refreshToken: "different" }),
    );
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    expect(post.mock.calls).toHaveLength(0);
  });

  it("persists a rotated refresh token from Google", async () => {
    post.mockReturnValue({
      json: async () => ({
        access_token: "new",
        refresh_token: "rotated",
        expires_in: 3600,
      }),
    });
    await refresh(await row(expired), "gmail", { userId });
    const { data } = personal.updateMany.mock.calls[1][0];
    expect(await decrypt(data.data, data.iv)).toMatchObject({
      refreshToken: "rotated",
    });
  });
  it("does not use stale tokens if another account replaced the row", async () => {
    personal.updateMany.mockResolvedValue({ count: 0 });
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
  });
  it("preserves the current account when Google rejects a refresh", async () => {
    post.mockReturnValue({ json: async () => ({ error: "invalid_grant" }) });
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    expect(personal.updateMany.mock.calls).toHaveLength(1);
    expect(personal.updateMany.mock.calls[0][0].data).toEqual({
      refreshReservationId: expect.any(String),
    });
  });
  it("refuses a guest before reading, creating or reconnecting credentials", async () => {
    findWorkspace.mockResolvedValue({
      id: "ws",
      members: [{ userId, role: "GUEST" }],
    });
    await expect(read("workspace")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(reconnect("workspace")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      call(
        credentialsRouter.createOAuthCredentials,
        {
          scope: "workspace",
          workspaceId: "ws",
          blockType: "gmail",
          code: "code",
          name: "Gmail",
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(post.mock.calls).toHaveLength(0);
    expect(workspace.findFirst.mock.calls).toHaveLength(0);
  });
});
