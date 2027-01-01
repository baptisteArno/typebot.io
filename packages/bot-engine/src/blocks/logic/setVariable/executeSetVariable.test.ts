import { expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { fakeIsolatedVm } from "@typebot.io/variables/fakeIsolatedVm";

mock.module("isolated-vm", () => fakeIsolatedVm);
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async () => ({
        collaborators: [],
        workspace: {
          isSuspended: false,
          isPastDue: false,
          members: [{ userId: "editor", role: WorkspaceRole.MEMBER }],
        },
      }),
    },
  },
}));

const { walkFlowForward } = await import("../../../walkFlowForward");

const play = async (
  options: object,
  session: { previewUserId?: string; resultId?: string },
) => {
  const block = {
    id: "block",
    type: "Set variable",
    options: { variableId: "saved", ...options },
  };
  const state = sessionStateSchema.parse({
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
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [
            { id: "saved", name: "Saved" },
            { id: "price", name: "Price", value: "21" },
          ],
        },
      },
    ],
  });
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
])("keeps the code from sending requests in the preview of %s", async (_, previewUserId) => {
  for (const isExecutedOnClient of [true, false])
    expect(
      await play({ ...request, isExecutedOnClient }, { previewUserId }),
    ).toEqual({
      value: null,
      logs: [restrictedCodeDescription],
      actionTypes: [],
    });
});

it("still calculates in the preview of a reader, without their browser", async () => {
  for (const isExecutedOnClient of [true, false])
    expect(
      await play(
        { ...calculation, isExecutedOnClient },
        { previewUserId: "reader" },
      ),
    ).toEqual({ value: "42", logs: [], actionTypes: [] });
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
