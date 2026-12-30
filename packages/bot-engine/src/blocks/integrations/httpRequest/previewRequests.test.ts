import {
  type HttpRequestBlock,
  httpBlockSchemas,
} from "@typebot.io/blocks-integrations/httpRequest/schema";
import {
  type SessionState,
  sessionStateSchema,
} from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { executeHttpRequestBlock } from "./executeHttpRequestBlock";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@typebot.io/prisma", () => ({
  default: { typebot: { findUnique } },
}));

const sendRequest = vi.fn(async () => new Response("{}"));

const createBlock = (options?: HttpRequestBlock["options"]) =>
  httpBlockSchemas.v6.parse({
    id: "block",
    type: "Webhook",
    outgoingEdgeId: "next-edge",
    options: {
      webhook: { url: "https://93.184.216.34/webhook" },
      responseVariableMapping: [
        { id: "mapping", variableId: "name", bodyPath: "data.name" },
      ],
      ...options,
    },
  });

const executeInSession = async (
  {
    resultId,
    previewUserId,
  }: Pick<SessionState, "previewUserId"> & { resultId?: string },
  block = createBlock(),
) => {
  const { newSessionState, ...response } = await executeHttpRequestBlock(
    block,
    {
      sessionStore: new SessionStore(),
      state: sessionStateSchema.parse({
        version: "3",
        workspaceId: "workspace",
        previewUserId,
        typebotsQueue: [
          {
            resultId,
            answers: [],
            typebot: {
              id: "bot",
              version: "6.1",
              groups: [],
              edges: [],
              events: [
                {
                  id: "start",
                  type: "start",
                  graphCoordinates: { x: 0, y: 0 },
                },
              ],
              variables: [{ id: "name", name: "Name", value: "Previous run" }],
            },
          },
        ],
      }),
    },
  );
  return {
    ...response,
    name: newSessionState?.typebotsQueue[0].typebot.variables[0].value,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", sendRequest);
  findUnique.mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("sends the request of a published bot", async () => {
  const { logs } = await executeInSession({ resultId: "result" });

  expect(logs?.[0].status).toBe("success");
  expect(sendRequest).toHaveBeenCalledTimes(1);
});

it("sends the request in the preview of someone who can edit the bot", async () => {
  findUnique.mockResolvedValue({ id: "bot" });
  const { logs } = await executeInSession({ previewUserId: "editor" });

  expect(logs?.[0].status).toBe("success");
  expect(sendRequest).toHaveBeenCalledTimes(1);
  expect(findUnique.mock.calls[0][0].where).toEqual({
    id: "bot",
    workspace: { isSuspended: false, isPastDue: false },
    OR: [
      {
        workspace: {
          members: { some: { userId: "editor", role: { not: "GUEST" } } },
        },
      },
      {
        collaborators: { some: { userId: "editor", type: { not: "READ" } } },
      },
    ],
  });
});

it.each([
  ["someone who can't edit the bot", "reader"],
  ["a session without identity", undefined],
])(
  "goes on without the request in the preview of %s",
  async (_, previewUserId) => {
    expect(await executeInSession({ previewUserId })).toMatchObject({
      outgoingEdgeId: "next-edge",
      name: null,
      logs: [
        {
          status: "info",
          description:
            "HTTP requests are not sent when you preview a bot you can't edit",
        },
      ],
    });
    expect(sendRequest).not.toHaveBeenCalled();
  },
);

it("does not give a reader's browser the request to execute", async () => {
  const { clientSideActions } = await executeInSession(
    { previewUserId: "reader" },
    createBlock({ isExecutedOnClient: true }),
  );

  expect(clientSideActions).toBeUndefined();
});
