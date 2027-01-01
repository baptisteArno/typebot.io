import { beforeEach, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

const variables = [{ id: "name", name: "Name", value: "Jane" }];
const answer = { blockId: "block", groupId: "group", content: "Jane" };

let results: Record<string, Record<string, unknown>>;
let answers: Record<string, unknown>[];
let isQuarantined: boolean;

mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async ({
        where,
      }: {
        where: { typebotId: string; version: null };
      }) =>
        where.typebotId === "bot" && where.version === null
          ? { typebot: { workspace: { isQuarantined } } }
          : null,
    },
    result: {
      create: async ({ data }: { data: { id: string } }) => {
        results[data.id] = data;
        return data;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const result = results[where.id];
        if (!result) return { count: 0 };
        for (const [key, value] of Object.entries(data))
          if (value !== undefined) result[key] = value;
        return { count: 1 };
      },
    },
    answer: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { resultId_blockId_groupId: Record<string, string> };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const existing = answers.find((answer) =>
          Object.entries(where.resultId_blockId_groupId).every(
            ([key, value]) => answer[key] === value,
          ),
        );
        if (existing) return Object.assign(existing, update);
        answers.push(create);
        return create;
      },
    },
  },
}));

const { default: createResult } = await import(
  "@/pages/api/typebots/[typebotId]/results"
);
const { default: updateResult } = await import(
  "@/pages/api/typebots/[typebotId]/results/[resultId]"
);
const { default: saveAnswer } = await import(
  "@/pages/api/typebots/[typebotId]/results/[resultId]/answers"
);

const call = async (
  handler: typeof updateResult,
  method: string,
  body?: unknown,
  resultId = "r",
  typebotId = "bot",
) => {
  const response: { status: number; body?: any } = { status: 200 };
  const res = {
    status: (status: number) => {
      response.status = status;
      return res;
    },
    send: (body: unknown) => {
      response.body = body;
    },
    json: (body: unknown) => {
      response.body = body;
    },
  };
  await handler(
    {
      method,
      query: { typebotId, resultId },
      body,
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

const startResult = async (): Promise<{ id: string; writeKey: string }> => {
  const { body } = await call(createResult, "POST");
  return { id: body.result.id, writeKey: body.writeKey };
};

beforeEach(() => {
  results = {
    other: { id: "other", typebotId: "other-bot", isCompleted: false },
  };
  answers = [];
  isQuarantined = false;
});

it("starts no result in a bot the first engine doesn't run", async () => {
  const before = structuredClone(results);

  const { status } = await call(
    createResult,
    "POST",
    undefined,
    undefined,
    "draft-or-current-engine-bot",
  );

  expect(status).toBe(404);
  expect(results).toEqual(before);
});

it("closes the bots of a quarantined workspace", async () => {
  isQuarantined = true;
  const before = structuredClone(results);

  expect(await call(createResult, "POST")).toEqual({
    status: 200,
    body: { result: null, hasReachedLimit: true },
  });
  expect(results).toEqual(before);
});

it("saves the progress and answers of the visitor who started the result", async () => {
  const { id, writeKey } = await startResult();

  await call(updateResult, "PATCH", JSON.stringify({ writeKey, variables }));
  await call(updateResult, "PATCH", { writeKey, hasStarted: true });
  await call(updateResult, "PATCH", { writeKey, isCompleted: true });
  await call(saveAnswer, "PUT", { ...answer, writeKey, uploadedFiles: false });

  expect(results[id]).toMatchObject({
    typebotId: "bot",
    variables,
    hasStarted: true,
    isCompleted: true,
  });
  expect(answers).toEqual([{ ...answer, resultId: id }]);
});

it.each(["other", "started"])(
  "refuses to change the %s result from its ID alone",
  async (target) => {
    const resultId = target === "other" ? target : (await startResult()).id;
    const before = structuredClone(results);
    const refusal = {
      status: 403,
      body: {
        message:
          "This conversation has expired. Refresh the page to start again.",
      },
    };

    for (const writeKey of [undefined, "", null, 1]) {
      expect(
        await call(
          updateResult,
          "PATCH",
          { writeKey, isCompleted: true },
          resultId,
        ),
      ).toEqual(refusal);
      expect(
        await call(
          saveAnswer,
          "PUT",
          { ...answer, writeKey, resultId },
          resultId,
        ),
      ).toEqual(refusal);
    }
    await call(
      updateResult,
      "PATCH",
      { writeKey: resultId, isCompleted: true },
      resultId,
    );

    expect(results).toEqual(before);
    expect(answers).toEqual([]);
  },
);

it("writes only to the result of the key, whatever ID the request names", async () => {
  const mine = await startResult();
  const theirs = await startResult();

  await call(
    updateResult,
    "PATCH",
    { writeKey: mine.writeKey, isCompleted: true },
    theirs.id,
  );
  await call(
    saveAnswer,
    "PUT",
    { ...answer, writeKey: mine.writeKey, resultId: theirs.id },
    theirs.id,
  );

  expect(results[mine.id]?.isCompleted).toBe(true);
  expect(results[theirs.id]?.isCompleted).toBe(false);
  expect(answers).toEqual([{ ...answer, resultId: mine.id }]);
});

it("keeps the last answer when a visitor refreshes and answers again", async () => {
  const { id, writeKey } = await startResult();

  await call(saveAnswer, "PUT", { ...answer, writeKey });
  const response = await call(saveAnswer, "PUT", {
    ...answer,
    content: "Janet",
    writeKey,
  });

  expect(response.status).toBe(200);
  expect(answers).toEqual([{ ...answer, content: "Janet", resultId: id }]);
});

it("ignores the fields a visitor must not change", async () => {
  const { id, writeKey } = await startResult();

  await call(updateResult, "PATCH", {
    writeKey,
    isCompleted: true,
    id: "renamed",
    typebotId: "other-bot",
    lastChatSessionId: "other-session",
    isArchived: true,
  });

  expect(results[id]).toEqual({
    id,
    typebotId: "bot",
    variables: [],
    isCompleted: true,
  });
});
