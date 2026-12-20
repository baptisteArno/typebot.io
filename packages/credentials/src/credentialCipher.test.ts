import { afterEach, expect, it, mock } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";

const original = randomBytes(16).toString("hex");
const current = randomBytes(32).toString("hex");
const settings: Record<string, string | undefined> = {
  ENCRYPTION_SECRET: original,
};
mock.module("@typebot.io/env", () => ({ env: settings }));
const { credentialCipher } = await import("./credentialCipher");
const { encrypt } = await import("./encrypt");
const { decrypt } = await import("./decrypt");

afterEach(() => {
  for (const key of Object.keys(settings)) delete settings[key];
  settings.ENCRYPTION_SECRET = original;
});

it("keeps the existing self-hosted format until rotation and reads both generations during rollout", async () => {
  const data = { label: "Montréal 🌎", extra: { preserved: true } };
  const before = await encrypt(data);
  expect(before.iv).toMatch(/^[a-f0-9]{24}$/);
  settings.CREDENTIALS_KEY_1 = current;
  settings.CREDENTIALS_PHASE = "prepare";
  const compatible = await encrypt(data);
  expect(compatible.iv).toHaveLength(24);
  settings.CREDENTIALS_PHASE = "active";
  const after = await encrypt(data);
  expect(after.iv).toMatch(/^k1\.[a-f0-9]{24}$/);
  expect((await encrypt(data)).iv).not.toBe(after.iv);
  for (const phase of ["prepare", "active"]) {
    settings.CREDENTIALS_PHASE = phase;
    for (const row of [before, compatible, after])
      expect(await decrypt(row.encryptedData, row.iv)).toEqual(data);
  }
  settings.CREDENTIALS_PHASE = "retired";
  settings.ENCRYPTION_SECRET = undefined;
  expect(await decrypt(after.encryptedData, after.iv)).toEqual(data);
  await expect(decrypt(before.encryptedData, before.iv)).rejects.toThrow();
});

it("preserves authenticated bytes when moving historical hex credentials to the new key", async () => {
  const payload = Buffer.from('{ "exact": 90071992547409935, "label": "é" }\n');
  const nonce = randomBytes(16);
  const writer = createCipheriv("aes-256-gcm", original, new Uint8Array(nonce));
  const data =
    writer.update(new Uint8Array(payload)).toString("hex") +
    writer.final().toString("hex");
  const iv = [nonce, writer.getAuthTag()]
    .map((bytes) => bytes.toString("hex"))
    .join(".");
  settings.CREDENTIALS_PHASE = "active";
  settings.CREDENTIALS_KEY_1 = current;
  const cipher = credentialCipher();
  settings.CREDENTIALS_PHASE = "prepare";
  await expect(credentialCipher().reencrypt(data, iv)).rejects.toThrow();
  settings.CREDENTIALS_PHASE = "active";
  const converted = await cipher.reencrypt(data, iv);
  if (!converted) throw new Error("Expected conversion");
  expect(
    await cipher.reencrypt(converted.encryptedData, converted.iv),
  ).toBeNull();
  const stored = await cipher.open(converted.encryptedData, converted.iv);
  expect(stored.version).toBe(1);
  expect(Buffer.from(stored.raw).equals(new Uint8Array(payload))).toBe(true);
  await expect(decrypt(data, iv.slice(0, -1))).rejects.toThrow();
  await expect(decrypt(data, `k1.${iv}`)).rejects.toThrow();
});

it("refuses ambiguous configuration, invalid formats and unauthenticated data", async () => {
  settings.CREDENTIALS_PHASE = "active";
  await expect(encrypt({})).rejects.toThrow();
  settings.CREDENTIALS_KEY_1 = Buffer.from(original).toString("hex");
  await expect(encrypt({})).rejects.toThrow();
  settings.CREDENTIALS_KEY_1 = current;
  const { encryptedData, iv } = await encrypt({ x: 1 });
  for (const invalid of ["", ".", iv.slice(3), iv.replace("k1.", "k2.")])
    await expect(decrypt(encryptedData, invalid)).rejects.toThrow();
  await expect(decrypt(`${encryptedData}!`, iv)).rejects.toThrow();
  settings.CREDENTIALS_KEY_1 = randomBytes(32).toString("hex");
  await expect(decrypt(encryptedData, iv)).rejects.toThrow();
});

it("separates signing purposes as soon as rotation starts", async () => {
  const { getSigningSecret } = await import("@typebot.io/env/getSigningSecret");
  expect(getSigningSecret("AUTH_SESSION_SECRET") === original).toBe(true);
  settings.CREDENTIALS_PHASE = "prepare";
  expect(() => getSigningSecret("AUTH_SESSION_SECRET")).toThrow();
  settings.CREDENTIALS_KEY_1 = current;
  settings.AUTH_SESSION_SECRET = current;
  expect(() => getSigningSecret("AUTH_SESSION_SECRET")).toThrow();
  const signing = randomBytes(32).toString("hex");
  settings.AUTH_SESSION_SECRET = signing;
  expect(getSigningSecret("AUTH_SESSION_SECRET") === signing).toBe(true);
  settings.SHEETS_STATE_SECRET = signing;
  expect(() => getSigningSecret("AUTH_SESSION_SECRET")).toThrow();
  settings.CREDENTIALS_PHASE = "unversioned";
  await expect(encrypt({})).rejects.toThrow();
});

it("preserves large PostgreSQL credentials while respecting MySQL TEXT capacity", async () => {
  settings.DATABASE_URL = "postgresql://localhost/synthetic";
  const value = { field: "x".repeat(50000) };
  const old = await encrypt(value);
  settings.CREDENTIALS_PHASE = "active";
  settings.CREDENTIALS_KEY_1 = current;
  const converted = await credentialCipher().reencrypt(
    old.encryptedData,
    old.iv,
  );
  if (!converted) throw new Error("Expected conversion");
  expect(await decrypt(converted.encryptedData, converted.iv)).toEqual(value);
  settings.DATABASE_URL = "mysql://localhost/synthetic";
  await expect(encrypt(value)).rejects.toThrow();
});

it("requests reconnection on a rejected Sheets grant without replaying the refresh token", async () => {
  settings.GOOGLE_SHEETS_CLIENT_ID = "test";
  settings.GOOGLE_SHEETS_CLIENT_SECRET = randomBytes(32).toString("hex");
  settings.DATABASE_URL = "mysql://localhost/synthetic";
  const { encryptedData, iv } = await encrypt({
    refresh_token: randomBytes(32).toString("hex"),
    expiry_date: 1,
  });
  const row = {
    data: encryptedData,
    iv,
    workspaceId: "workspace",
    type: "google sheets",
  };
  const query = mock()
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(1)
    .mockResolvedValue(0);
  let refreshReservationId = "reconnect";
  mock.module("@typebot.io/prisma", () => ({
    default: {
      $executeRaw: query,
      credentials: {
        findUnique: async () => ({ id: "id", ...row, refreshReservationId }),
      },
    },
  }));
  const post = mock(() => ({
    json: async () => {
      throw Object.assign(new Error("Rejected"), {
        response: Response.json({ error: "invalid_grant" }, { status: 400 }),
      });
    },
  }));
  mock.module("ky", () => ({ default: { post } }));
  const { getGoogleSheetsAccessToken, SheetsReconnectRequired } = await import(
    "./getGoogleSheetsAccessToken"
  );
  for (let attempt = 0; attempt < 2; attempt++)
    await expect(getGoogleSheetsAccessToken("id", row)).rejects.toBeInstanceOf(
      SheetsReconnectRequired,
    );
  expect(query.mock.calls[1][1]).toBe("reconnect");
  refreshReservationId = `${Date.now()}:${crypto.randomUUID()}`;
  const { RefreshConflict } = await import("./reserveRefresh");
  await expect(getGoogleSheetsAccessToken("id", row)).rejects.toBeInstanceOf(
    RefreshConflict,
  );
  refreshReservationId = `${Date.now() - 61_000}:${crypto.randomUUID()}`;
  await expect(getGoogleSheetsAccessToken("id", row)).rejects.toBeInstanceOf(
    SheetsReconnectRequired,
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(5);
});
