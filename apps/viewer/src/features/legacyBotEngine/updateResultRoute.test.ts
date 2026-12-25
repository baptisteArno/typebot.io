import { beforeEach, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

const variables = [{ id: "name", name: "Name", value: "Jane" }];

let updates: { where: object; data: object }[];

mock.module("@typebot.io/prisma", () => ({
  default: {
    result: {
      updateMany: async (update: (typeof updates)[number]) => {
        updates.push(update);
        return { count: 1 };
      },
    },
  },
}));

const { default: handler } = await import(
  "@/pages/api/typebots/[typebotId]/results/[resultId]"
);

const patch = (body: unknown) =>
  handler(
    {
      method: "PATCH",
      query: { typebotId: "t", resultId: "result" },
      body,
    } as unknown as NextApiRequest,
    { send: () => undefined } as unknown as NextApiResponse,
  );

beforeEach(() => {
  updates = [];
});

it("saves the progress the bot page reports", async () => {
  await patch(JSON.stringify({ variables }));
  await patch({ hasStarted: true });
  await patch({ isCompleted: true });

  expect(updates).toEqual([
    { where: { id: "result" }, data: { variables } },
    { where: { id: "result" }, data: { hasStarted: true } },
    { where: { id: "result" }, data: { isCompleted: true } },
  ]);
});

it("ignores the fields a visitor must not change", async () => {
  await patch({
    isCompleted: true,
    id: "renamed",
    typebotId: "other-bot",
    lastChatSessionId: "other-session",
    isArchived: true,
  });

  expect(updates).toEqual([
    { where: { id: "result" }, data: { isCompleted: true } },
  ]);
});
