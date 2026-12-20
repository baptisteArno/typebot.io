import { expect, it, mock } from "bun:test";
import { randomBytes } from "node:crypto";

const settings = {
  DATABASE_URL: "postgresql://localhost/synthetic",
  CREDENTIALS_PHASE: "prepare",
  CREDENTIALS_KEY_1: randomBytes(32).toString("hex"),
  ENCRYPTION_SECRET: randomBytes(16).toString("hex"),
  GOOGLE_SHEETS_CLIENT_ID: "synthetic",
  GOOGLE_SHEETS_CLIENT_SECRET: randomBytes(32).toString("hex"),
};
mock.module("@typebot.io/env", () => ({ env: settings }));
mock.module("@typebot.io/forge-repository/definitions", () => ({
  forgedBlocks: {
    gmail: { auth: { type: "oauth", tokenUrl: "https://synthetic.invalid" } },
  },
}));
const post = mock(() => ({
  json: async () => ({
    access_token: "new",
    refresh_token: "replacement",
    expires_in: 3600,
  }),
}));
mock.module("ky", () => ({ default: { post } }));

const rows = new Map<string, Record<string, unknown>>();
const table = (owner: string) => ({
  findFirst: async () => rows.get(owner),
  updateMany: async ({
    where,
    data,
  }: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }) => {
    const row = rows.get(owner);
    if (
      !row ||
      !Object.entries(where).every(([key, value]) => row[key] === value)
    )
      return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  },
});
mock.module("@typebot.io/prisma", () => ({
  default: { credentials: table("workspace"), userCredentials: table("user") },
}));
const { encrypt } = await import("./encrypt");
const { decrypt } = await import("./decrypt");
const { decryptAndRefreshCredentialsData } = await import(
  "./decryptAndRefreshCredentials"
);
const { getGoogleSheetsAccessToken } = await import(
  "./getGoogleSheetsAccessToken"
);

const saveHistorical = async (
  owner: "workspace" | "user",
  type: string,
  value: object,
) => {
  settings.CREDENTIALS_PHASE = "prepare";
  const { encryptedData, iv } = await encrypt(value);
  settings.CREDENTIALS_PHASE = "active";
  const snapshot = { id: "shared", type, iv, data: encryptedData };
  rows.set(owner, {
    ...snapshot,
    [owner + "Id"]: owner,
    refreshReservationId: null,
  });
  return snapshot;
};

const readReplacement = async (owner: string) => {
  const row = rows.get(owner);
  if (!row || typeof row.iv !== "string" || typeof row.data !== "string")
    throw new Error("Missing row");
  expect(row.refreshReservationId).toBeNull();
  expect(row.iv.startsWith("k1.")).toBe(true);
  return decrypt(row.data, row.iv);
};

it("renews an expired token once, preserving custom clients for both owners", async () => {
  for (const owner of ["user", "workspace"] as const) {
    const key = owner === "user" ? "customClient" : "client";
    const original = {
      [key]: { id: "test", secret: randomBytes(16).toString("hex") },
      googleAccount: { sub: "subject", email: "owner@example.com" },
      refreshToken: "previous",
      expiryDate: 1,
    };
    const snapshot = await saveHistorical(owner, "gmail", original);
    const refresh = () =>
      decryptAndRefreshCredentialsData(
        snapshot,
        "gmail",
        owner === "user" ? { userId: owner } : { workspaceId: owner },
      );
    post.mockClear();
    const results = await Promise.all([refresh(), refresh()]);
    expect(results.filter(Boolean)).toEqual([{ accessToken: "new" }]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(await readReplacement(owner)).toMatchObject({
      customClient: original[key],
      googleAccount: original.googleAccount,
      accessToken: "new",
      refreshToken: "replacement",
    });
  }
});

it("stores the refreshed Sheets token under the active key and keeps metadata", async () => {
  const snapshot = await saveHistorical("workspace", "google sheets", {
    refresh_token: "previous",
    expiry_date: 1,
    scope: "synthetic",
  });
  const accessToken = await getGoogleSheetsAccessToken(snapshot.id, {
    ...snapshot,
    workspaceId: "workspace",
  });
  expect(accessToken).toBe("new");
  expect(await readReplacement("workspace")).toMatchObject({
    access_token: "new",
    refresh_token: "replacement",
    scope: "synthetic",
  });
});
