import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { expect, it, vi } from "vitest";
import { startBotFlow } from "../../../startBotFlow";
import { walkFlowForward } from "../../../walkFlowForward";

vi.mock("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async ({ where }: { where: object }) =>
        JSON.stringify(where).includes('"editor"') ? { id: "bot" } : null,
    },
  },
}));

const buildState = (
  options: object,
  session: { previewUserId?: string; resultId?: string },
) => {
  const block = {
    id: "block",
    type: "Set variable",
    options: { variableId: "saved", ...options },
  };
  return sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    previewUserId: session.previewUserId,
    typebotsQueue: [
      {
        resultId: session.resultId,
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [
            {
              id: "group",
              title: "Group",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [block],
            },
          ],
          events: [
            {
              id: "start",
              type: "start",
              graphCoordinates: { x: 0, y: 0 },
              outgoingEdgeId: "edge",
            },
          ],
          edges: [
            {
              id: "edge",
              from: { eventId: "start" },
              to: { groupId: "group" },
            },
          ],
          variables: [
            { id: "saved", name: "Saved" },
            { id: "price", name: "Price", value: "21" },
          ],
        },
      },
    ],
  });
};

const play = async (...params: Parameters<typeof buildState>) => {
  const state = buildState(...params);
  const { logs, clientSideActions, newSessionState } = await walkFlowForward(
    { type: "group", group: state.typebotsQueue[0].typebot.groups[0] },
    {
      version: 2,
      state,
      sessionStore: new SessionStore(),
      setVariableHistory: [],
      textBubbleContentFormat: "markdown",
    },
  );
  return {
    value: newSessionState.typebotsQueue[0].typebot.variables.find(
      ({ id }) => id === "saved",
    )?.value,
    logs: logs?.map(({ description }) => description),
    actionTypes: clientSideActions?.map(({ type }) => type),
  };
};

const request = {
  isCode: true,
  expressionToEvaluate: "return await fetch('http://127.0.0.1:1')",
};
const calculation = { isCode: true, expressionToEvaluate: "{{Price}} * 2" };
const restrictedCodeDescription =
  "Its code failed. Requests and browser features are off when you preview a bot you can't edit";

it.each([
  ["a reader", "reader"],
  ["a session without identity", undefined],
])(
  "keeps the code from sending requests in the preview of %s",
  async (_, previewUserId) => {
    for (const isExecutedOnClient of [true, false])
      expect(
        await play({ ...request, isExecutedOnClient }, { previewUserId }),
      ).toEqual({
        value: null,
        logs: [restrictedCodeDescription],
        actionTypes: [],
      });
  },
);

it("still calculates in the preview of a reader, without their browser", async () => {
  for (const isExecutedOnClient of [true, false])
    expect(
      await play(
        { ...calculation, isExecutedOnClient },
        { previewUserId: "reader" },
      ),
    ).toEqual({ value: "42", logs: [], actionTypes: [] });
});

it("ends the preview of a reader when the browser code was its only step", async () => {
  const { input, newSessionState } = await startBotFlow({
    version: 2,
    message: { type: "text", text: "Hello" },
    state: buildState(
      { ...calculation, isExecutedOnClient: true },
      { previewUserId: "reader" },
    ),
    textBubbleContentFormat: "markdown",
    sessionStore: new SessionStore(),
  });

  expect(input).toBeUndefined();
  expect(newSessionState.currentBlockId).toBeUndefined();
});

it("still asks the browser of a reader for the moment of the day", async () => {
  expect(
    await play({ type: "Moment of the day" }, { previewUserId: "reader" }),
  ).toMatchObject({ logs: [], actionTypes: ["setVariable"] });
});

it.each([
  { name: "the preview of an editor", session: { previewUserId: "editor" } },
  { name: "a published bot", session: { resultId: "result" } },
])("runs the code of $name as set up", async ({ session }) => {
  const { logs } = await play(request, session);
  expect(logs).toHaveLength(1);
  expect(logs).not.toContain(restrictedCodeDescription);
  expect(
    await play({ ...request, isExecutedOnClient: true }, session),
  ).toMatchObject({ logs: [], actionTypes: ["setVariable"] });
});
