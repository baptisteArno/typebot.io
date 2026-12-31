import { expect, it, mock } from "bun:test";
import {
  type SessionState,
  sessionStateSchema,
} from "@typebot.io/chat-session/schemas";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import { SessionStore } from "@typebot.io/runtime-session-store";

let storedState: SessionState | undefined;

mock.module("isolated-vm", () => ({ default: {} }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async () => ({
        collaborators: [
          { userId: "reader", type: CollaborationType.READ },
          { userId: "editor", type: CollaborationType.WRITE },
          { userId: "removed", type: CollaborationType.WRITE },
        ],
        workspace: {
          isSuspended: false,
          isPastDue: false,
          members: [
            { userId: "reader", role: WorkspaceRole.GUEST },
            { userId: "editor", role: WorkspaceRole.GUEST },
          ],
        },
      }),
      count: async () => 1,
    },
    workspace: { findUnique: async () => ({ isSuspended: false }) },
    chatSession: {
      findUnique: async () => ({ id: "session", state: storedState }),
    },
  },
}));

const { walkFlowForward } = await import("../walkFlowForward");
const { getMessageStream } = await import("../apiHandlers/getMessageStream");

const savedVariable = { id: "mapping", variableId: "saved" };
const httpOptions = {
  webhook: { url: "https://93.184.216.34/webhook" },
  responseVariableMapping: [
    { ...savedVariable, bodyPath: "data.name" },
    { id: "incomplete", variableId: "unrelated" },
  ],
};
const blocksRequiringEditAccess = [
  {
    context: "HTTP request",
    block: { type: "Webhook", options: httpOptions },
  },
  {
    context: "HTTP request",
    block: {
      type: "Webhook",
      options: { ...httpOptions, isExecutedOnClient: true },
    },
  },
  { context: "Zapier", block: { type: "Zapier", options: httpOptions } },
  { context: "Make.com", block: { type: "Make.com", options: httpOptions } },
  { context: "Pabbly", block: { type: "Pabbly", options: httpOptions } },
  {
    context: "Google Sheets",
    block: {
      type: "Google Sheets",
      options: {
        action: "Get data from sheet",
        credentialsId: "credentials",
        spreadsheetId: "spreadsheet",
        sheetId: "sheet",
        cellsToExtract: [{ ...savedVariable, column: "Name" }],
      },
    },
  },
  {
    context: "OpenAI",
    block: {
      type: "OpenAI",
      options: {
        credentialsId: "credentials",
        task: "Create chat completion",
        model: "gpt-4o",
        messages: [],
        responseMapping: [
          { ...savedVariable, valueToExtract: "Message content" },
        ],
      },
    },
  },
  {
    context: "OpenAI",
    block: {
      type: "OpenAI",
      options: {
        credentialsId: "credentials",
        task: "Create speech",
        saveUrlInVariableId: "saved",
      },
    },
  },
  {
    context: "OpenAI",
    block: {
      type: "openai",
      options: {
        credentialsId: "credentials",
        action: "Create chat completion",
        model: "gpt-4o",
        messages: [],
        responseMapping: [{ item: "Message content", variableId: "saved" }],
      },
    },
  },
];
const scriptBlock = {
  id: "block",
  type: "Code",
  options: { content: "document.title = 'Changed'" },
};
const skipped = (context: string) => ({
  status: "info",
  context,
  description: "Skipped when you preview a bot you can't edit",
});
const end = {
  id: "end",
  type: "text",
  content: { richText: [{ type: "p", children: [{ text: "The end" }] }] },
};

const buildState = (
  blocks: unknown[],
  {
    resultId,
    ...session
  }: Pick<Partial<SessionState>, "previewUserId" | "isTemplatePreview"> & {
    resultId?: string;
  },
) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    currentBlockId: "block",
    ...session,
    typebotsQueue: [
      {
        resultId,
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [
            {
              id: "group",
              title: "Group",
              graphCoordinates: { x: 0, y: 0 },
              blocks,
            },
          ],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [
            { id: "saved", name: "Saved", value: "Previous run" },
            { id: "unrelated", name: "Unrelated", value: "Kept" },
          ],
        },
      },
    ],
  });

const play = async (
  block: unknown,
  session: Parameters<typeof buildState>[1],
) => {
  const state = buildState([block, end], session);
  const { messages, logs, clientSideActions, newSessionState } =
    await walkFlowForward(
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
    messageIds: messages.map(({ id }) => id),
    logs,
    actionTypes: clientSideActions?.map(({ type }) => type),
    values: Object.fromEntries(
      newSessionState.typebotsQueue[0].typebot.variables.map(
        ({ id, value }) => [id, value],
      ),
    ),
  };
};

it.each(
  blocksRequiringEditAccess,
)("skips $block.type for a reader and goes on: $block.options", async ({
  context,
  block,
}) => {
  expect(
    await play({ id: "block", ...block }, { previewUserId: "reader" }),
  ).toEqual({
    messageIds: ["end"],
    logs: [skipped(context)],
    actionTypes: [],
    values: { saved: null, unrelated: "Kept" },
  });
});

it.each([
  ["a reader", "reader"],
  ["someone who lost access to the bot", "former"],
  ["someone removed from the workspace", "removed"],
  ["a session without identity", undefined],
])("skips the scripts in the preview of %s", async (_, previewUserId) => {
  for (const isExecutedOnClient of [true, false])
    expect(
      await play(
        {
          ...scriptBlock,
          options: { ...scriptBlock.options, isExecutedOnClient },
        },
        { previewUserId },
      ),
    ).toEqual({
      messageIds: ["end"],
      logs: [skipped("Script")],
      actionTypes: [],
      values: { saved: "Previous run", unrelated: "Kept" },
    });
});

it.each([
  { name: "the preview of an editor", session: { previewUserId: "editor" } },
  {
    name: "the preview of a template",
    session: { isTemplatePreview: true as const },
  },
  { name: "a published bot", session: { resultId: "result" } },
])("runs the scripts of $name", async ({ session }) => {
  expect(await play(scriptBlock, session)).toMatchObject({
    messageIds: ["end"],
    logs: [],
    actionTypes: ["scriptToExecute"],
  });
});

it("does not stream the answer of an AI block to a reader", async () => {
  for (const type of ["OpenAI", "openai"]) {
    storedState = buildState(
      [{ id: "block", type, options: { credentialsId: "credentials" } }],
      { previewUserId: "reader" },
    );
    expect(
      await getMessageStream({ sessionId: "session", messages: [] }),
    ).toEqual({
      status: 403,
      message: "This block is skipped when you preview a bot you can't edit",
    });
  }
});
