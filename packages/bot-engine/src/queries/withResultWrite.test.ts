import { Database } from "bun:sqlite";
import { afterAll, expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";

const db = new Database(":memory:");
db.exec(`
  CREATE TABLE Workspace(id TEXT PRIMARY KEY, isSuspended INTEGER);
  CREATE TABLE Typebot(id TEXT PRIMARY KEY, workspaceId TEXT, isArchived INTEGER DEFAULT 0);
  CREATE TABLE Result(id TEXT PRIMARY KEY, typebotId TEXT, isArchived INTEGER DEFAULT 0);
  CREATE TABLE PublicTypebot(id TEXT PRIMARY KEY, typebotId TEXT);
  CREATE TABLE RuntimeMediaIdCache(publicTypebotId TEXT);
  INSERT INTO PublicTypebot VALUES ('first','bot'),('second','other');
  CREATE TABLE AnswerV2(resultId TEXT, content TEXT);
  INSERT INTO Workspace VALUES ('target',0),('safe',0);
  INSERT INTO Typebot(id,workspaceId) VALUES ('bot','target'),('other','safe');
`);
const tx = {
  $queryRaw: (strings: TemplateStringsArray, id: string) =>
    db.query(strings.join("?").replace("FOR SHARE", "")).all(id),
  result: {
    upsert: async ({ create }: { create: { id: string; typebotId: string } }) =>
      db.run("INSERT OR REPLACE INTO Result(id,typebotId) VALUES (?,?)", [
        create.id,
        create.typebotId,
      ]),
  },
  runtimeMediaIdCache: {
    upsert: ({ create }: { create: { publicTypebotId: string } }) =>
      db.run("INSERT INTO RuntimeMediaIdCache VALUES (?)", [
        create.publicTypebotId,
      ]),
  },
  answerV2: {
    createMany: ({ data }: { data: { resultId: string; content: string }[] }) =>
      db.run("INSERT INTO AnswerV2 VALUES (?,?)", [
        data[0].resultId,
        data[0].content,
      ]),
  },
};
mock.module("@typebot.io/prisma", () => ({
  default: {
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
  },
}));
const { insertMediaIdToCache } = await import(
  "../mediaCache/insertMediaIdToCache"
);
const cacheUpload = (publicTypebotId: string) =>
  insertMediaIdToCache({
    url: "https://example.invalid",
    provider: "WHATSAPP",
    mediaId: "image",
    publicTypebotId,
  });
const { saveAnswer } = await import("./saveAnswer");
const { upsertResult } = await import("./upsertResult");
const databaseUrl = process.env.DATABASE_URL;
afterAll(() => {
  if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
  else delete process.env.DATABASE_URL;
  db.close();
});

it("does not recreate results or leave orphan answers when a MySQL chat outlives deletion", async () => {
  process.env.DATABASE_URL = "mysql://local";
  const chat = (id: string, workspaceId: string) => {
    const state = sessionStateSchema.parse({
      version: "3",
      workspaceId,
      typebotsQueue: [
        {
          resultId: id,
          answers: [],
          typebot: {
            id,
            version: "6.1",
            groups: [],
            events: [
              { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
            ],
            edges: [],
            variables: [],
          },
        },
      ],
    });
    return {
      save: () =>
        upsertResult({
          resultId: id,
          typebot: state.typebotsQueue[0].typebot,
          hasStarted: true,
          isCompleted: false,
        }),
      answer: () =>
        saveAnswer({ state, answer: { blockId: "block", content: "answer" } }),
    };
  };
  const target = chat("bot", "target");
  const other = chat("other", "safe");
  await target.save();
  db.run("UPDATE Result SET isArchived = 1 WHERE id = 'bot'");
  await expect(target.answer()).rejects.toMatchObject({ code: "NOT_FOUND" });
  db.run("UPDATE Typebot SET isArchived = 1 WHERE id = 'bot'");
  await expect(target.save()).rejects.toMatchObject({ code: "NOT_FOUND" });
  db.run("UPDATE Typebot SET isArchived = 0");
  db.run("UPDATE Result SET isArchived = 0");
  db.run("UPDATE Workspace SET isSuspended = 1 WHERE id = 'target'");
  await cacheUpload("first");
  await expect(target.answer()).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(target.save()).rejects.toMatchObject({ code: "NOT_FOUND" });
  db.exec(
    "DELETE FROM Result; DELETE FROM Typebot WHERE id='bot'; DELETE FROM Workspace WHERE id='target'",
  );
  await cacheUpload("first");
  await expect(target.answer()).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(target.save()).rejects.toMatchObject({ code: "NOT_FOUND" });
  await cacheUpload("second");
  expect(
    db.query("SELECT publicTypebotId FROM RuntimeMediaIdCache").all(),
  ).toEqual([{ publicTypebotId: "second" }]);
  await other.save();
  await other.answer();
  expect(db.query("SELECT id FROM Result").all()).toEqual([{ id: "other" }]);
  expect(db.query("SELECT resultId FROM AnswerV2").all()).toEqual([
    { resultId: "other" },
  ]);
});
