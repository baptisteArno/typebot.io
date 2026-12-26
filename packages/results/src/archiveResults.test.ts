import { Database } from "bun:sqlite";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { Prisma } from "@prisma/client";
import { ARCHIVE_BATCH_SIZE, archiveResults } from "./archiveResults";

const db = new Database(":memory:");
// PostgreSQL statements name the schema of the table.
db.exec(`ATTACH ':memory:' AS public;
  CREATE TABLE public.Result (
    id TEXT PRIMARY KEY, typebotId TEXT NOT NULL, isArchived INTEGER,
    createdAt INTEGER NOT NULL, lastChatSessionId TEXT
  );
  CREATE TABLE public.Log (resultId TEXT NOT NULL);
  CREATE TABLE public.Answer (resultId TEXT NOT NULL);
  CREATE TABLE public.AnswerV2 (resultId TEXT NOT NULL);
  CREATE TABLE public.VisitedEdge (resultId TEXT NOT NULL);
  CREATE TABLE public.SetVariableHistoryItem (resultId TEXT NOT NULL)`);
const databaseUrl = process.env.DATABASE_URL;
afterAll(() => {
  db.close();
  if (databaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = databaseUrl;
});

const cutoff = new Date("2026-01-01T00:00:00Z");
const before = cutoff.getTime() - 1;
const activeIds = Array.from({ length: 60 }, (_, index) => `active${index}`);

const toSqlite = (...args: Parameters<typeof Prisma.sql>) => {
  const { sql, values } = Prisma.sql(...args);
  return {
    // The row identifier of PostgreSQL.
    sql: sql.replaceAll("ctid", "rowid"),
    values: values.map((value) => {
      if (value instanceof Date) return value.getTime();
      if (typeof value === "string" || typeof value === "number") return value;
      throw new Error("Unexpected parameter");
    }),
  };
};

const tx = {
  $queryRaw: async (...args: Parameters<typeof Prisma.sql>) => {
    const { sql, values } = toSqlite(...args);
    return db.query(sql).all(...values);
  },
  $executeRaw: async (...args: Parameters<typeof Prisma.sql>) => {
    const { sql, values } = toSqlite(...args);
    return db.run(sql, values).changes;
  },
  result: {
    findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({ id, lastChatSessionId: null })),
    updateMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      let count = 0;
      for (const id of where.id.in)
        count += db.run("UPDATE Result SET isArchived = 1 WHERE id = ?", [
          id,
        ]).changes;
      return { count };
    },
  },
};

const archiveEveryBatch = async (cutoff?: Date) => {
  const batches: string[][] = [];
  while (true) {
    // @ts-expect-error Only the client methods used here are implemented.
    const batch = await archiveResults(tx, "bot", "all", cutoff);
    batches.push(batch.resultIds);
    if (!batch.hasMore) return batches;
  }
};

describe.each([
  "mysql://local",
  "postgresql://local/typebot",
])("archiving all the results on %s", (url) => {
  beforeEach(() => {
    process.env.DATABASE_URL = url;
    db.run("DELETE FROM Result");
    const insert = db.query("INSERT INTO Result VALUES (?, ?, ?, ?, NULL)");
    activeIds.forEach((id, index) => {
      insert.run(id, "bot", index % 2 ? 0 : null, before);
    });
    insert.run("archived", "bot", 1, before);
    insert.run("other", "other-bot", 0, before);
    insert.run("arrived-later", "bot", 0, cutoff.getTime());
  });

  it("takes the active results of the bot created before the cutoff, by batches", async () => {
    const batches = await archiveEveryBatch(cutoff);
    expect(batches.map((ids) => ids.length)).toEqual([
      ARCHIVE_BATCH_SIZE,
      ARCHIVE_BATCH_SIZE,
      10,
    ]);
    expect(batches.flat().sort()).toEqual([...activeIds].sort());
  });

  it("takes every active result of the bot without a cutoff", async () => {
    const batches = await archiveEveryBatch();
    expect(batches.flat().sort()).toEqual(
      [...activeIds, "arrived-later"].sort(),
    );
  });
});

it.each([
  "mysql://local",
  "postgresql://local/typebot",
])("shares one batch limit across the logs and answers of a single result on %s", async (url) => {
  process.env.DATABASE_URL = url;
  db.run("DELETE FROM Log");
  db.run("DELETE FROM AnswerV2");
  db.run("DELETE FROM Result");
  db.run("INSERT INTO Result VALUES ('heavy', 'bot', 0, ?, NULL)", [before]);
  db.run("INSERT INTO Result VALUES ('other', 'other-bot', 0, ?, NULL)", [
    before,
  ]);
  db.run(`INSERT INTO Log
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
    SELECT 'heavy' FROM n`);
  db.run("INSERT INTO AnswerV2 SELECT resultId FROM Log");
  db.run("INSERT INTO Log VALUES ('other')");

  const steps = [];
  for (let step = 0; step < 3; step++) {
    // @ts-expect-error Only the client methods used here are implemented.
    const { resultIds, hasMore } = await archiveResults(tx, "bot", ["heavy"]);
    const remaining = db
      .query(`SELECT (SELECT COUNT(*) FROM Log WHERE resultId = 'heavy') AS logs,
        (SELECT COUNT(*) FROM AnswerV2 WHERE resultId = 'heavy') AS answers`)
      .get();
    steps.push({ resultIds, hasMore, remaining });
  }
  expect(steps).toEqual([
    { resultIds: [], hasMore: true, remaining: { logs: 1000, answers: 6000 } },
    { resultIds: [], hasMore: true, remaining: { logs: 0, answers: 2000 } },
    {
      resultIds: ["heavy"],
      hasMore: false,
      remaining: { logs: 0, answers: 0 },
    },
  ]);
  expect(db.query("SELECT resultId FROM Log").all()).toEqual([
    { resultId: "other" },
  ]);
});
