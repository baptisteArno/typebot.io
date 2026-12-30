import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

type Bot = {
  typebotId: string;
  version: string | null;
  isSuspended?: boolean;
  blocks: object[];
};

const inlineBlock = {
  id: "inline",
  type: "Webhook",
  options: { webhook: { url: "https://example.com/{{Order}}" } },
};
const publishedBots: Bot[] = [
  {
    typebotId: "bot",
    version: null,
    blocks: [
      inlineBlock,
      { id: "saved", type: "Webhook", webhookId: "own-request" },
      { id: "borrowed", type: "Webhook", webhookId: "other-request" },
    ],
  },
  { typebotId: "current-engine-bot", version: "6.1", blocks: [inlineBlock] },
  {
    typebotId: "suspended-bot",
    version: null,
    isSuspended: true,
    blocks: [inlineBlock],
  },
];
const savedRequests = [
  { id: "own-request", typebotId: "bot", url: "https://example.com/saved" },
  { id: "other-request", typebotId: "other", url: "https://example.com/other" },
];

let requestedUrls: (string | undefined)[];

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
const httpRequestBlock = await import(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock"
);
mock.module(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock",
  () => ({
    ...httpRequestBlock,
    executeHttpRequest: async ({ url }: { url?: string }) => {
      requestedUrls.push(url);
      return { response: { statusCode: 200, data: "Done" } };
    },
  }),
);
mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async ({
        where,
      }: {
        where: {
          typebotId: string;
          version: null;
          typebot: { workspace: { isSuspended: boolean } };
        };
      }) => {
        const bot = publishedBots.find(
          ({ typebotId, version, isSuspended = false }) =>
            typebotId === where.typebotId &&
            version === where.version &&
            isSuspended === where.typebot.workspace.isSuspended,
        );
        return (
          bot && {
            id: `public-${bot.typebotId}`,
            typebotId: bot.typebotId,
            edges: [],
            variables: [{ id: "order", name: "Order" }],
            groups: [{ id: "group", title: "Group", blocks: bot.blocks }],
          }
        );
      },
    },
    webhook: {
      findUnique: async ({
        where,
      }: {
        where: { id: string; typebotId: string };
      }) =>
        savedRequests.find(
          ({ id, typebotId }) =>
            id === where.id && typebotId === where.typebotId,
        ) ?? null,
    },
  },
}));

const { default: handler } = await import(
  "@/pages/api/typebots/[typebotId]/blocks/[blockId]/executeWebhook"
);

const runBlock = async (typebotId: string, blockId: string) => {
  const response: { status: number; body?: unknown } = { status: 200 };
  const send = (body: unknown) => {
    response.body = body;
  };
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
    status: (status: number) => {
      response.status = status;
      return res;
    },
    send,
    json: send,
  };
  await handler(
    {
      method: "POST",
      headers: {},
      query: { typebotId, blockId },
      body: {
        variables: [{ id: "order", name: "Order", value: "42" }],
        resultValues: { answers: [] },
        parentTypebotIds: [],
      },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

beforeEach(() => {
  requestedUrls = [];
});

describe("the webhook route of the first engine", () => {
  it.each([
    ["inline", "https://example.com/42"],
    ["saved", "https://example.com/saved"],
  ])(
    "runs the %s request of a published bot for a visitor",
    async (blockId, url) => {
      expect(await runBlock("bot", blockId)).toEqual({
        status: 200,
        body: { statusCode: 200, data: "Done" },
      });
      expect(requestedUrls).toEqual([url]);
    },
  );

  it.each([
    ["a bot that isn't published", "draft-bot", "inline"],
    ["a bot that runs in the current engine", "current-engine-bot", "inline"],
    ["a bot of a suspended workspace", "suspended-bot", "inline"],
    ["a request saved in another bot", "bot", "borrowed"],
    ["a block missing from the published bot", "bot", "draft-block"],
  ])("refuses %s", async (_, typebotId, blockId) => {
    expect((await runBlock(typebotId, blockId)).status).toBe(404);
    expect(requestedUrls).toEqual([]);
  });
});
