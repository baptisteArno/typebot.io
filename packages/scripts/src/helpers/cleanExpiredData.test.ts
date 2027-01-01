import { Database } from "bun:sqlite";
import { describe, expect, it, mock } from "bun:test";

const chatSessionFindMany = mock(async () => [
  { id: "expired" },
  { id: "reactivated" },
]);
const chatSessionDeleteMany = mock(async () => ({ count: 1 }));
const sessionFindMany = mock(async () => [{ id: "expired-user-session" }]);
const sessionDeleteMany = mock(async () => ({ count: 1 }));
const verificationTokenFindMany = mock(async () => [
  { token: "expired-token" },
]);
const verificationTokenDeleteMany = mock(async () => ({ count: 1 }));
const db = new Database(":memory:");
db.run("CREATE TABLE RuntimeMediaIdCache(mediaId TEXT, expiresAt TEXT)");
const executeRaw = async (
  sql: TemplateStringsArray,
  ...values: (Date | number)[]
) =>
  db
    .query(sql.join("?"))
    .run(
      ...values.map((value) =>
        value instanceof Date ? value.toISOString() : value,
      ),
    ).changes;
const primaryClient = {
  chatSession: { findMany: chatSessionFindMany },
  session: { findMany: sessionFindMany },
  verificationToken: { findMany: verificationTokenFindMany },
};

mock.module("@typebot.io/prisma/withReadReplica", () => ({
  default: {
    $primary: () => primaryClient,
    $executeRaw: executeRaw,
    chatSession: { deleteMany: chatSessionDeleteMany },
    session: { deleteMany: sessionDeleteMany },
    verificationToken: { deleteMany: verificationTokenDeleteMany },
  },
}));

const { cleanExpiredData } = await import("./cleanExpiredData");

describe("cleanExpiredData", () => {
  it("uses fixed UTC cutoffs and rechecks expiration before deleting", async () => {
    const result = await cleanExpiredData(new Date("2026-09-30T16:00:00.000Z"));
    const chatSessionCutoff = new Date("2026-09-28T00:00:00.000Z");
    const authenticationCutoff = new Date("2026-09-27T00:00:00.000Z");

    expect(chatSessionFindMany).toHaveBeenCalledWith({
      where: { updatedAt: { lte: chatSessionCutoff } },
      select: { id: true },
      take: 80000,
    });
    expect(chatSessionDeleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["expired", "reactivated"] },
        updatedAt: { lte: chatSessionCutoff },
      },
    });
    expect(sessionDeleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["expired-user-session"] },
        expires: { lte: authenticationCutoff },
      },
    });
    expect(verificationTokenDeleteMany).toHaveBeenCalledWith({
      where: {
        token: { in: ["expired-token"] },
        expires: { lte: authenticationCutoff },
      },
    });
    expect(result).toEqual({
      totalDeletedChatSessions: 1,
      totalDeletedAppSessions: 1,
      totalDeletedVerificationTokens: 1,
      totalDeletedMediaIds: 0,
    });
  });

  it("deletes every media ID expired before the cleanup day and keeps the others", async () => {
    const addMediaId = db.prepare(
      "INSERT INTO RuntimeMediaIdCache VALUES (?, ?)",
    );
    for (let index = 0; index < 2500; index++)
      addMediaId.run(`expired-${index}`, "2026-09-29T23:59:59.000Z");
    addMediaId.run("expires-today", "2026-09-30T10:00:00.000Z");
    addMediaId.run("without-expiration", null);

    const result = await cleanExpiredData(new Date("2026-09-30T16:00:00.000Z"));

    expect(result.totalDeletedMediaIds).toBe(2500);
    expect(db.query("SELECT mediaId FROM RuntimeMediaIdCache").all()).toEqual([
      { mediaId: "expires-today" },
      { mediaId: "without-expiration" },
    ]);
  });
});
