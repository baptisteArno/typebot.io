import { HttpMethod } from "@typebot.io/blocks-integrations/httpRequest/constants";
import type { HttpRequestBlock } from "@typebot.io/blocks-integrations/httpRequest/schema";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";
import {
  migratePublicTypebot,
  migrateTypebot,
} from "@typebot.io/typebot/migrations/migrateTypebot";
import { expect, it, vi } from "vitest";
import { executeHttpRequestBlock } from "./executeHttpRequestBlock";

type SavedRequestFilter = {
  id: string | { in: string[] };
  typebotId?: string;
};

const savedRequest = {
  id: "saved-request",
  typebotId: "owner-bot",
  url: "https://example.com/hook",
  method: HttpMethod.GET,
  headers: [],
  queryParams: [],
  body: null,
};

const findSavedRequests = ({ id, typebotId }: SavedRequestFilter) =>
  [savedRequest].filter(
    (request) =>
      (typeof id === "string"
        ? id === request.id
        : id.in.includes(request.id)) &&
      (typebotId === undefined || typebotId === request.typebotId),
  );

vi.mock("@typebot.io/prisma", () => ({
  default: {
    webhook: {
      findUnique: async ({ where }: { where: SavedRequestFilter }) =>
        findSavedRequests(where)[0] ?? null,
      findMany: async ({ where }: { where: SavedRequestFilter }) =>
        findSavedRequests(where),
    },
  },
}));

const block = {
  id: "block",
  type: "Webhook",
  webhookId: "saved-request",
  outgoingEdgeId: "next-edge",
  options: { isExecutedOnClient: true },
} as HttpRequestBlock;

const executeInBot = (typebotId: string) =>
  executeHttpRequestBlock(block, {
    sessionStore: new SessionStore(),
    state: sessionStateSchema.parse({
      version: "3",
      workspaceId: "workspace",
      typebotsQueue: [
        {
          resultId: "result",
          answers: [],
          typebot: {
            id: typebotId,
            version: "5",
            groups: [],
            edges: [],
            events: null,
            variables: [],
          },
        },
      ],
    }),
  });

const versionThreeBot = {
  version: "3",
  groups: [
    {
      id: "group",
      title: "Group",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        { id: "start", type: "start", label: "Start" },
        { ...block, groupId: "group" },
      ],
    },
  ],
  edges: [],
  variables: [],
  events: null,
  settings: {},
  theme: {},
};

const migratedUrls = (typebot: { groups: { blocks: object[] }[] }) =>
  typebot.groups
    .flatMap((group) => group.blocks as HttpRequestBlock[])
    .filter((block) => block.type === "Webhook")
    .map((block) => block.options?.webhook?.url);

it("runs the saved request of the bot", async () => {
  const { clientSideActions } = await executeInBot("owner-bot");

  expect(clientSideActions?.[0]).toMatchObject({
    httpRequestToExecute: { url: savedRequest.url },
  });
});

it("skips the saved request of another bot", async () => {
  expect(await executeInBot("other-bot")).toEqual({
    outgoingEdgeId: "next-edge",
  });
});

it.each([
  ["owner-bot", savedRequest.url],
  ["other-bot", undefined],
])("migrates only the saved requests of the bot: %s", async (id, url) => {
  const draft = await migrateTypebot({ ...versionThreeBot, id } as any);
  const published = await migratePublicTypebot({
    ...versionThreeBot,
    id: "public-bot",
    typebotId: id,
  } as any);

  expect(migratedUrls(draft)).toEqual([url]);
  expect(migratedUrls(published)).toEqual([url]);
});
