import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { cardsBlockSchema } from "@typebot.io/blocks-inputs/cards/schema";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { InputBlock } from "@typebot.io/blocks-inputs/schema";
import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import { setVariableBlockSchema } from "@typebot.io/blocks-logic/setVariable/schema";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { forgedBlockSchema } from "@typebot.io/forge-repository/schemas";
import * as safeFetchModule from "@typebot.io/lib/safeFetch";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { fakeIsolatedVm } from "@typebot.io/variables/fakeIsolatedVm";

let storedState: unknown;

mock.module("isolated-vm", () => fakeIsolatedVm);
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: async () => ({
        type: "openai",
        workspaceId: "workspace",
        data: "encrypted",
        iv: "iv",
      }),
    },
    workspace: { findUnique: async () => ({ isSuspended: false }) },
    chatSession: {
      findUnique: async () => ({ id: "session", state: storedState }),
      updateMany: async ({ data }: { data: { state: unknown } }) => {
        storedState = data.state;
      },
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ apiKey: "sk-test" }),
}));

const { executeForgedBlock } = await import("./forge/executeForgedBlock");
const { getMessageStream } = await import("./apiHandlers/getMessageStream");
const { formatInputForChatResponse } = await import(
  "./formatInputForChatResponse"
);
const { parseHttpRequestAttributes } = await import(
  "./blocks/integrations/httpRequest/executeHttpRequestBlock"
);
const { saveDataInResponseVariableMapping } = await import(
  "./blocks/integrations/httpRequest/saveDataInResponseVariableMapping"
);
const { executeSetVariable } = await import(
  "./blocks/logic/setVariable/executeSetVariable"
);

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

const codeSettingFlag = "(setVariable('Flag', 'executed'), 'hello')";
const inlineCode = "{{='executed-' + 6*7 + {{User}}=}}";

let openAIRequests: { messages: { role: string; content: string }[] }[];
let restoreFetch: () => void;

beforeEach(() => {
  openAIRequests = [];
  const safeFetch = spyOn(safeFetchModule, "safeFetch").mockImplementation(
    Object.assign(
      async (_input: string | URL | Request, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body));
        openAIRequests.push(request);
        return createChatCompletionResponse(request);
      },
      { preconnect: () => undefined },
    ),
  );
  restoreFetch = () => safeFetch.mockRestore();
});

afterEach(() => restoreFetch());

describe("the visitor's text in the code of an AI function", () => {
  it("is given to the function as a value", async () => {
    const block = buildChatCompletionBlock();

    const { newSessionState, logs } = await executeForgedBlock(block, {
      state: buildState(codeSettingFlag),
      sessionStore: new SessionStore(),
    });

    expect(logs).toEqual([]);
    expect(getFunctionOutput()).toEqual({ received: codeSettingFlag });
    expect(getFlag(newSessionState)).toBeUndefined();
  });

  it("is given to the function as a value when the reply is streamed", async () => {
    storedState = buildState(codeSettingFlag, [buildChatCompletionBlock()]);

    const { stream } = await getMessageStream({
      sessionId: "session",
      messages: undefined,
    });
    await new Response(stream).text();

    expect(getFunctionOutput()).toEqual({ received: codeSettingFlag });
    expect(getFlag(sessionStateSchema.parse(storedState))).toBeUndefined();
  });
});

describe("inline code typed by the visitor", () => {
  it("is sent as it is in the messages of an AI block", async () => {
    await executeForgedBlock(buildChatCompletionBlock(), {
      state: buildState(`Hello ${inlineCode}`),
      sessionStore: new SessionStore(),
    });

    expect(openAIRequests[0].messages[0].content).toBe(
      `Visitor: Hello ${inlineCode}`,
    );
  });

  for (const type of [
    InputBlockType.TEXT,
    InputBlockType.NUMBER,
    InputBlockType.RATING,
  ] as const)
    it(`prefills the ${type} as it is`, async () => {
      const block: InputBlock = {
        id: "input",
        type,
        options: { variableId: "user" },
      };

      const { input } = await formatInputForChatResponse(block, {
        state: buildState(inlineCode),
        sessionStore: new SessionStore(),
      });

      expect(input).toMatchObject({ prefilledValue: inlineCode });
    });

  it("is sent as it is in the default body of an HTTP request", async () => {
    const request = await parseHttpRequestAttributes({
      httpRequest: { id: "request", url: "https://api.example.com" },
      isCustomBody: false,
      variables: buildState(inlineCode).typebotsQueue[0].typebot.variables,
      answers: [],
      sessionStore: new SessionStore(),
    });

    expect(request?.body).toMatchObject({ User: inlineCode });
  });

  it("is displayed as it is in a dynamic card", async () => {
    const { input } = await formatInputForChatResponse(
      cardsBlockSchema.parse({
        id: "cards",
        type: InputBlockType.CARDS,
        items: [{ id: "card", title: "{{Titles}}" }],
      }),
      {
        state: buildState([inlineCode], [], "Titles"),
        sessionStore: new SessionStore(),
      },
    );

    expect(input).toMatchObject({ items: [{ title: inlineCode }] });
  });
});

describe("the name of a variable typed by the visitor", () => {
  it("is sent as it is in the messages of an AI block", async () => {
    await executeForgedBlock(buildChatCompletionBlock(), {
      state: buildState("{{Flag}}"),
      sessionStore: new SessionStore(),
    });

    expect(openAIRequests[0].messages[0].content).toBe("Visitor: {{Flag}}");
  });

  it("is sent as it is when the reply is streamed", async () => {
    storedState = buildState("{{Flag}}", [buildChatCompletionBlock()]);

    const { stream } = await getMessageStream({
      sessionId: "session",
      messages: undefined,
    });
    await new Response(stream).text();

    expect(openAIRequests[0].messages[0].content).toBe("Visitor: {{Flag}}");
  });
});

describe("the visitor's text in a response mapping", () => {
  for (const { visitorText, savedValue } of [
    { visitorText: "0] && 'executed' || [0", savedValue: undefined },
    { visitorText: "1", savedValue: "second" },
  ])
    it(`reads the item ${visitorText}`, () => {
      const { newSessionState } = saveDataInResponseVariableMapping({
        state: buildState(visitorText),
        blockType: IntegrationBlockType.HTTP_REQUEST,
        blockId: "request",
        responseVariableMapping: [
          { variableId: "flag", bodyPath: "data.items[{{User}}]" },
        ],
        response: { statusCode: 200, data: { items: ["first", "second"] } },
        sessionStore: new SessionStore(),
      });

      expect(getFlag(newSessionState) ?? undefined).toBe(savedValue);
    });
});

describe("the result of inline code in a Set variable block executed by the browser", () => {
  for (const { expression, visitorText, value } of [
    {
      expression: "{{={{User}}=}}",
      visitorText: "globalThis.isExecuted = true",
      value: "globalThis.isExecuted = true",
    },
    {
      expression: "Hello {{={{User}}.toUpperCase()=}}!",
      visitorText: "Bob",
      value: "Hello BOB!",
    },
    {
      expression: "{{=return {{User}}.length=}} + 1",
      visitorText: "Bob",
      value: 4,
    },
    {
      expression: "Promise.reject({{={{User}}.length=}})",
      visitorText: "Bob",
      value: "Promise.reject(3)",
    },
    {
      expression: "Length: {{={{User}}.length=}}",
      visitorText: "Bob",
      value: "Length: 3",
    },
    {
      expression: "{{={{User}}.length=}}-letters",
      visitorText: "Bob",
      value: "3-letters",
    },
    {
      expression: "{{={{User}}.length=}} + 1",
      visitorText: "Bob",
      value: 4,
    },
  ])
    it(`is a value in ${expression}`, async () => {
      const { clientSideActions } = await executeSetVariable(
        setVariableBlockSchema.parse({
          id: "set",
          type: "Set variable",
          options: {
            variableId: "flag",
            expressionToEvaluate: expression,
            isExecutedOnClient: true,
          },
        }),
        {
          state: buildState(visitorText),
          sessionStore: new SessionStore(),
          setVariableHistory: [],
          visitedEdges: [],
        },
      );

      const action = clientSideActions?.[0];
      if (action?.type !== "setVariable") throw new Error("Expected a script");
      const { content } = action.setVariable.scriptToExecute;
      const run = AsyncFunction(
        content.includes("return ") ? content : `return ${content}`,
      );
      expect(await run()).toBe(value);
      expect(globalThis).not.toHaveProperty("isExecuted");
    });
});

const createChatCompletionResponse = ({
  messages,
  stream,
}: {
  messages: { role: string }[];
  stream?: boolean;
}) => {
  const isFunctionCalled = messages.at(-1)?.role === "tool";
  const message = isFunctionCalled
    ? { role: "assistant", content: "Done" }
    : {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            index: 0,
            id: "call",
            type: "function",
            function: { name: "record_message", arguments: "{}" },
          },
        ],
      };
  const completion = { id: "completion", created: 0, model: "gpt-test" };
  const finish_reason = isFunctionCalled ? "stop" : "tool_calls";
  if (!stream)
    return Response.json({
      ...completion,
      choices: [{ index: 0, message, finish_reason }],
    });
  return new Response(
    [
      { index: 0, delta: message, finish_reason: null },
      { index: 0, delta: {}, finish_reason },
    ]
      .map(
        (choice) =>
          `data: ${JSON.stringify({ ...completion, choices: [choice] })}\n\n`,
      )
      .concat("data: [DONE]\n\n")
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
};

const getFunctionOutput = () =>
  JSON.parse(openAIRequests.at(-1)?.messages.at(-1)?.content ?? "null");

const getFlag = (state: ReturnType<typeof buildState> | undefined) =>
  state?.typebotsQueue[0].typebot.variables.find(({ id }) => id === "flag")
    ?.value;

const buildChatCompletionBlock = () =>
  forgedBlockSchema.parse({
    id: "chat",
    type: "openai",
    options: {
      action: "Create chat completion",
      credentialsId: "openai-account",
      model: "gpt-test",
      messages: [{ role: "user", content: "Visitor: {{User}}" }],
      tools: [
        {
          type: "function",
          name: "record_message",
          code: "return { received: {{User}} };",
        },
      ],
    },
  });

const buildState = (
  value: string | string[],
  blocks: unknown[] = [],
  name = "User",
) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    currentBlockId: "chat",
    typebotsQueue: [
      {
        resultId: "result",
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
            { id: "user", name, value },
            { id: "flag", name: "Flag" },
          ],
        },
      },
    ],
  });
