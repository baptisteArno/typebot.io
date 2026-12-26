import { beforeEach, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

const content = {
  id: "public-bot",
  typebotId: "bot",
  groups: [],
  edges: [],
  variables: [],
};
let version: string | null;

mock.module("@typebot.io/prisma", () => {
  const publishedBot = { ...content, settings: {}, theme: {} };
  return {
    default: {
      publicTypebot: {
        findUnique: async () => ({ ...publishedBot, version }),
        findFirst: async ({
          where,
          select,
        }: {
          where: { version: null };
          select: object;
        }) =>
          version === where.version
            ? Object.fromEntries(
                Object.entries({
                  ...publishedBot,
                  typebot: { workspaceId: "workspace" },
                }).filter(([key]) => key in select),
              )
            : null,
      },
    },
  };
});

const { default: handler } = await import(
  "@/pages/api/publicTypebots/[typebotId]"
);

const getPublicTypebot = async () => {
  const response: { status: number; body?: unknown } = { status: 200 };
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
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
      method: "GET",
      headers: {},
      query: { typebotId: "bot" },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

beforeEach(() => {
  version = null;
});

it("returns what the first engine needs to follow a link to another bot", async () => {
  expect(await getPublicTypebot()).toEqual({
    status: 200,
    body: { typebot: content },
  });
});

it("doesn't return a bot that runs in the current engine", async () => {
  version = "6.1";
  const response = await getPublicTypebot();
  expect(response.status).toBe(404);
  expect(JSON.stringify(response.body)).not.toContain("groups");
});
