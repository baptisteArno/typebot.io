import { Database } from "bun:sqlite";
import { afterAll, beforeEach, expect, it, mock } from "bun:test";
import { Prisma } from "@prisma/client";

const db = new Database(":memory:");
db.exec(`CREATE TABLE PendingFileDeletion (
  id TEXT PRIMARY KEY, recheck INTEGER NOT NULL, nextAttemptAt INTEGER NOT NULL
)`);
const databaseUrl = process.env.DATABASE_URL;
beforeEach(() => {
  process.env.DATABASE_URL = "mysql://local";
  db.run("DELETE FROM PendingFileDeletion");
});
afterAll(() => {
  db.close();
  if (databaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = databaseUrl;
});

// Execute the MySQL statement with an intervening write at the last possible
// moment. Checking the rows only when the worker reads them would be too early.
let beforeWrite: () => void;
mock.module("@typebot.io/prisma", () => ({
  default: {
    $executeRaw: (...args: Parameters<typeof Prisma.sql>) => {
      const { sql, values } = Prisma.sql(...args);
      beforeWrite();
      return db.run(
        sql,
        values.map((value) => {
          if (value instanceof Date) return value.getTime();
          if (typeof value === "boolean") return Number(value);
          if (typeof value === "string") return value;
          throw new Error("Unexpected file deletion parameter");
        }),
      ).changes;
    },
  },
}));
const { recordFileDeletionAttempt } = await import(
  "./recordFileDeletionAttempt"
);

it("keeps a concurrent success at one hour even if an earlier worker fails", async () => {
  const job = { id: "first", recheck: false, nextAttemptAt: new Date(123) };
  db.run("INSERT INTO PendingFileDeletion VALUES ('first', 0, 123)");
  const deadline = Date.now() + 60 * 60_000;
  beforeWrite = () => {
    db.run(
      "UPDATE PendingFileDeletion SET recheck = 1, nextAttemptAt = ? WHERE id = 'first'",
      [deadline],
    );
  };
  expect(await recordFileDeletionAttempt([job], "failure")).toBe(0);
  expect(
    db.query("SELECT * FROM PendingFileDeletion WHERE id = 'first'").get(),
  ).toEqual({ id: "first", recheck: 1, nextAttemptAt: deadline });
});

it("only closes rows that still match their own deadline and phase", async () => {
  const jobs = [10, 20, 30].map((time) => ({
    id: String(time),
    recheck: true,
    nextAttemptAt: new Date(time),
  }));
  db.run(
    "INSERT INTO PendingFileDeletion VALUES ('10', 1, 10), ('20', 1, 20), ('30', 0, 30)",
  );
  beforeWrite = () => {
    // This new deadline is also present in the batch, under another ID.
    db.run("UPDATE PendingFileDeletion SET nextAttemptAt = 20 WHERE id = '10'");
  };
  expect(await recordFileDeletionAttempt(jobs, "success")).toBe(1);
  expect(
    db.query("SELECT id FROM PendingFileDeletion ORDER BY id").values(),
  ).toEqual([["10"], ["30"]]);
});
