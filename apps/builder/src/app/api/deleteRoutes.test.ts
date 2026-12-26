import { beforeEach, describe, expect, it, mock } from "bun:test";
import { Prisma } from "@prisma/client";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.DATABASE_URL = "postgresql://user:password@localhost:5432/typebot";
// Nx loads the local .env file, which can configure a storage.
delete process.env.S3_ENDPOINT;

const user = { id: "user-id", email: "user@example.com" };
const members = [{ userId: user.id, role: "ADMIN" }];
const workspace = { id: "workspace-id", members, customDomains: [] };

type Result = { id: string; typebotId: string; isArchived: boolean };
let results: Result[] = [];
let botArchived = false;
let msPerResult = 0;
let transactionTimeout = 5000;
type ResultWhere = { typebotId: string; id?: { in: string[] } };
const findActiveResults = ({ typebotId, id }: ResultWhere) =>
  results.filter(
    (result) =>
      result.typebotId === typebotId &&
      !result.isArchived &&
      (!id || id.in.includes(result.id)),
  );

const findWorkspace = async ({ where }: { where: { id: string } }) =>
  where.id === workspace.id ? workspace : null;
const prisma = {
  $queryRaw: async (...args: Parameters<typeof Prisma.sql>) => {
    const { sql, values } = Prisma.sql(...args);
    if (!sql.includes('"lastChatSessionId"'))
      return [{ ms: BigInt(Date.now()) }];
    return findActiveResults({ typebotId: String(values[0]) })
      .slice(0, Number(values.at(-1)))
      .map(({ id }) => ({ id, lastChatSessionId: null }));
  },
  $executeRaw: async (...args: Parameters<typeof Prisma.sql>) => {
    const { sql, values } = Prisma.sql(...args);
    // The Log delete has one parameter per result, followed by its row limit.
    const timeTaken = (values.length - 1) * msPerResult;
    if (
      sql.includes('"Log"') &&
      archivedIds().length &&
      timeTaken > transactionTimeout
    )
      throw new Prisma.PrismaClientKnownRequestError(
        "A query cannot be executed on an expired transaction.",
        {
          clientVersion: Prisma.prismaVersion.client,
          code: "P2028",
          meta: { operation: "query", timeout: transactionTimeout, timeTaken },
        },
      );
    return 0;
  },
  $transaction: (
    run: (tx: unknown) => unknown,
    options?: { timeout: number },
  ) => {
    transactionTimeout = options?.timeout ?? 5000;
    return run(prisma);
  },
  workspace: {
    findUnique: findWorkspace,
    findFirst: findWorkspace,
    updateMany: async () => ({ count: 1 }),
  },
  typebot: {
    findUnique: async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      workspaceId: workspace.id,
      isArchived: botArchived,
      collaborators: [],
      workspace,
    }),
    update: async ({ data }: { data: { isArchived: boolean } }) => {
      botArchived = data.isArchived;
    },
  },
  publicTypebot: { deleteMany: async () => ({ count: 1 }) },
  result: {
    findMany: async ({ where, take }: { where: ResultWhere; take: number }) =>
      findActiveResults(where)
        .slice(0, take)
        .map(({ id }) => ({ id, lastChatSessionId: null })),
    updateMany: async ({ where }: { where: ResultWhere }) => {
      const active = findActiveResults(where);
      for (const result of active) result.isArchived = true;
      return { count: active.length };
    },
  },
  dashboardFolder: {
    delete: async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      createdAt: new Date(),
      updatedAt: new Date(),
      name: "Folder",
      parentFolderId: null,
      workspaceId: workspace.id,
    }),
  },
  themeTemplate: { findFirst: async () => null },
};

mock.module("@typebot.io/prisma", () => ({ default: prisma }));
mock.module("@typebot.io/prisma/hasFileDeletionSchema", () => ({
  hasFileDeletionSchema: async () => false,
}));
mock.module("@typebot.io/auth/lib/nextAuth", () => ({
  auth: async () => ({ user }),
}));
// Next.js only provides a request scope inside its own server.
mock.module("next/server", () => ({ after: () => {} }));
// A Node.js addon that Bun can't load.
mock.module("isolated-vm", () => ({ default: {} }));

const restRoute = await import("./[[...rest]]/route");
const rpcRoute = await import("./orpc/[[...rest]]/route");

const sendDelete = async (path: string, init?: RequestInit) => {
  const request = new Request(`https://app.typebot.io/api${path}`, {
    method: "DELETE",
    ...init,
  });
  const nextUrl = new URL(request.url);
  const response = await restRoute.DELETE(
    // @ts-expect-error The route only reads the URL of the Next.js request.
    Object.assign(request, { nextUrl }),
    {
      params: Promise.resolve({
        rest: nextUrl.pathname.replace("/api/", "").split("/"),
      }),
    },
  );
  return { status: response.status, body: await response.text() };
};

const archivedIds = () =>
  results.filter((result) => result.isArchived).map(({ id }) => id);

const botResultIds = Array.from({ length: 250 }, (_, index) => `r${index}`);
const resultsPath = "/v1/typebots/bot/results";
const json = (body: unknown): RequestInit => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  botArchived = false;
  msPerResult = 0;
  results = [
    ...botResultIds.map((id) => ({ id, typebotId: "bot", isArchived: false })),
    { id: "other", typebotId: "other-bot", isArchived: false },
  ];
});

describe("DELETE /v1/typebots/{typebotId}", () => {
  it("finishes a large bot when a later batch exceeds the transaction timeout", async () => {
    msPerResult = 6000;
    expect((await sendDelete("/v1/typebots/bot")).status).toBe(200);
    expect(archivedIds()).toEqual(botResultIds);
    expect(botArchived).toBe(true);
  });

  it("can resume a stopped deletion without repeating completed batches", async () => {
    msPerResult = 20_000;
    const interrupted = await sendDelete("/v1/typebots/bot");
    expect(interrupted.status).toBe(500);
    expect(interrupted.body).toContain("Retry");
    expect(archivedIds()).toEqual(botResultIds.slice(0, 25));
    expect(botArchived).toBe(false);

    msPerResult = 0;
    expect((await sendDelete("/v1/typebots/bot")).status).toBe(200);
    expect(archivedIds()).toEqual(botResultIds);
    expect(botArchived).toBe(true);
  });
});

describe("DELETE /v1/typebots/{typebotId}/results", () => {
  it("keeps the original selection when a slow batch needs to be split", async () => {
    msPerResult = 1000;
    const selected = botResultIds.slice(10, 87);
    const response = await sendDelete(
      `${resultsPath}?resultIds=${selected.join(",")}`,
    );
    expect(response.status).toBe(200);
    expect(archivedIds()).toEqual(selected);
    expect(botArchived).toBe(false);
  });

  const selections: [string, string, RequestInit | undefined, string[]][] = [
    ["one ID in the query", "?resultIds=r3", undefined, ["r3"]],
    [
      "several IDs in the query",
      "?resultIds=r3,%20r7,",
      undefined,
      ["r3", "r7"],
    ],
    ["IDs in the body", "", json({ resultIds: "r3,r7" }), ["r3", "r7"]],
    [
      "the same IDs in both",
      "?resultIds=r3",
      json({ resultIds: "r3" }),
      ["r3"],
    ],
    ["IDs in the query and an empty object", "?resultIds=r3", json({}), ["r3"]],
    [
      "IDs in the query and an empty form",
      "?resultIds=r3",
      {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "",
      },
      ["r3"],
    ],
    [
      "more IDs than a batch holds",
      `?resultIds=${botResultIds.slice(0, 60).join(",")}`,
      undefined,
      botResultIds.slice(0, 60),
    ],
    ["the result of another bot", "?resultIds=other", undefined, []],
    ["an unknown ID", "?resultIds=undefined", undefined, []],
  ];
  it.each(selections)("deletes only %s", async (_, query, init, expected) => {
    expect((await sendDelete(`${resultsPath}${query}`, init)).status).toBe(200);
    expect(archivedIds()).toEqual(expected);
  });

  const rejections: [string, string, RequestInit?][] = [
    ["no parameter", ""],
    ["an empty resultIds", "?resultIds="],
    ["a resultIds without any ID", "?resultIds=,%20,"],
    ["a misspelled parameter", "?resultId=r3"],
    [
      "an unknown parameter next to deleteAll",
      "?deleteAll=true&before=2026-01-01",
    ],
    ["a repeated parameter", "?resultIds=r3&resultIds=r7"],
    ["an array parameter", "?resultIds[]=r3"],
    ["deleteAll=false", "?deleteAll=false"],
    ["resultIds with deleteAll", "?resultIds=r3&deleteAll=true"],
    [
      "resultIds in the query and deleteAll in the body",
      "?resultIds=r3",
      json({ deleteAll: true }),
    ],
    [
      "different IDs in the query and the body",
      "?resultIds=r3",
      json({ resultIds: "r7" }),
    ],
    ["an empty resultIds in the body", "", json({ resultIds: "" })],
    ["a null resultIds in the body", "", json({ resultIds: null })],
    ["an array body", "?resultIds=r3", json(["r7"])],
    ["malformed JSON", "", { ...json({}), body: '{"resultIds":' }],
    [
      "a text body",
      "",
      { headers: { "content-type": "text/plain" }, body: "r3" },
    ],
  ];
  it.each(
    rejections,
  )("rejects %s without deleting anything", async (_, query, init) => {
    expect((await sendDelete(`${resultsPath}${query}`, init)).status).toBe(400);
    expect(archivedIds()).toEqual([]);
  });

  it("explains how to delete every result when nothing is selected", async () => {
    const { body } = await sendDelete(resultsPath);
    expect(JSON.parse(body).message).toContain("deleteAll=true");
  });

  it.each([
    ["the query", "?deleteAll=true", undefined],
    ["the body", "", json({ deleteAll: true })],
  ])("deletes every result of the bot with deleteAll in %s", async (_, query, init) => {
    expect((await sendDelete(`${resultsPath}${query}`, init)).status).toBe(200);
    expect(archivedIds()).toEqual(botResultIds);
  });

  it.each([
    [{ typebotId: "bot", resultIds: "r3,r7" }, 200, ["r3", "r7"]],
    [{ typebotId: "bot", resultIds: "" }, 400, []],
    [{ typebotId: "bot" }, 400, []],
  ])("answers the builder sending %j", async (input, status, expected) => {
    const response = await rpcRoute.POST(
      new Request("https://app.typebot.io/api/orpc/results/deleteResults", {
        ...json({ json: input }),
        method: "POST",
      }),
    );
    expect(response.status).toBe(status);
    expect(archivedIds()).toEqual(expected);
  });
});

describe("DELETE routes scoped by workspaceId", () => {
  it.each([
    ["/v1/folders/folder-id", 200, '"id":"folder-id"'],
    ["/v1/themeTemplates/theme-id", 404, "Theme template not found"],
    ["/v1/custom-domains/example.com", 404, "Custom domain not found"],
  ])("%s reads workspaceId from the query and the body", async (path, status, text) => {
    for (const response of [
      await sendDelete(`${path}?workspaceId=workspace-id`),
      await sendDelete(path, json({ workspaceId: "workspace-id" })),
    ]) {
      expect(response.status).toBe(status);
      expect(response.body).toContain(text);
    }
    expect((await sendDelete(path)).status).toBe(400);
  });
});
