import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { splitUserTextMessageIntoBlocks } from "@typebot.io/ai/splitUserTextMessageIntoBlocks";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import { buildEmail } from "@typebot.io/gmail-block/helpers/buildEmail";
import { safeFetch } from "@typebot.io/lib/safeFetch";
import { splitUserTextMessageIntoOpenAIBlocks } from "@typebot.io/openai-block/helpers/splitUserTextMessageIntoOpenAIBlocks";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { executeFunction } from "@typebot.io/variables/executeFunction";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getOpenAIChatCompletionStream } from "./apiHandlers/legacy/getOpenAIChatCompletionStream";
import { createSpeechOpenAI } from "./blocks/integrations/legacy/openai/audio/createSpeechOpenAI";
import { executeChatCompletionOpenAIRequest } from "./blocks/integrations/legacy/openai/executeChatCompletionOpenAIRequest";

vi.mock("@typebot.io/prisma", () => ({ default: {} }));
vi.mock("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => ({ type: "openai", data: "encrypted", iv: "iv" }),
}));
vi.mock("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ apiKey: "fixture-key" }),
}));

const requests: string[] = [];
const server = createServer((request, response) => {
  requests.push(`${request.method} ${request.url}`);
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
let privateUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  privateUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  requests.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const apiKey = "fixture-key";
const messages = [{ role: "user", content: "Hello" }];

const state = sessionStateSchema.parse({
  version: "3",
  workspaceId: "workspace",
  typebotsQueue: [
    {
      resultId: "result",
      answers: [],
      typebot: {
        id: "bot",
        version: "6.1",
        groups: [],
        events: [
          { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
        ],
        edges: [],
        variables: [{ id: "url", name: "URL" }],
      },
    },
  ],
});

const runAction = async (
  blockId: keyof typeof forgedBlocks,
  actionName: string,
  { credentials, options }: { credentials: object; options: object },
  mode: "server" | "stream" = "server",
) => {
  const action = forgedBlocks[blockId].actions.find(
    (action) => action.name === actionName,
  );
  const run = action?.run as any;
  if (!run) throw new Error(`No ${actionName} action in ${blockId}`);
  const context = {
    credentials,
    options,
    variables: {
      get: () => undefined,
      set: () => {},
      parse: (value: string) => value,
      list: () => [],
    },
    logs: { add: () => {} },
    sessionStore: new SessionStore(),
  };
  if (mode === "server") return run.server(context);
  const { stream } = await run.stream.run(context);
  await new Response(stream).text();
};

const callers: [string, (url: string) => Promise<unknown>][] = [
  [
    "a script",
    (url) =>
      executeFunction({
        variables: [],
        body: `await fetch("${url}")`,
        sessionStore: new SessionStore(),
      }),
  ],
  [
    "an image in an AI message",
    (input) =>
      splitUserTextMessageIntoBlocks({ input, shouldDownloadImages: true }),
  ],
  [
    "the first OpenAI block",
    (baseUrl) =>
      executeChatCompletionOpenAIRequest({
        apiKey,
        baseUrl,
        apiVersion: undefined,
        model: "gpt-4o",
        messages: [{ role: "user", content: "Hello" }],
        temperature: undefined,
      }),
  ],
  [
    "the first OpenAI block when it streams",
    (baseUrl) =>
      getOpenAIChatCompletionStream(
        state,
        {
          task: "Create chat completion",
          credentialsId: "openai",
          baseUrl,
          model: "gpt-4o",
          messages: [],
        },
        [{ role: "user", content: "Hello" }],
        new SessionStore(),
      ),
  ],
  [
    "the speech of the first OpenAI block",
    (baseUrl) =>
      createSpeechOpenAI(
        {
          task: "Create speech",
          credentialsId: "openai",
          baseUrl,
          input: "Hello",
          voice: "alloy",
          model: "tts-1",
          saveUrlInVariableId: "url",
        },
        { state, sessionStore: new SessionStore() },
      ),
  ],
  [
    "an image in an OpenAI assistant message",
    (url) => splitUserTextMessageIntoOpenAIBlocks(url),
  ],
  ["a Gmail attachment", (url) => buildEmail({ attachmentUrls: [url] })],
  [
    "a Blink attachment",
    (url) =>
      runAction("blink", "Send Feed Event", {
        credentials: { apiKey },
        options: {
          categoryId: "category",
          userIds: ["user"],
          sections: [{ type: "Attachment", url }],
        },
      }),
  ],
  ...(["server", "stream"] as const).flatMap(
    (mode): [string, (url: string) => Promise<unknown>][] => [
      [
        `an OpenAI chat completion (${mode})`,
        (baseUrl) =>
          runAction(
            "openai",
            "Create chat completion",
            {
              credentials: { apiKey, baseUrl },
              options: { model: "gpt-4o", messages },
            },
            mode,
          ),
      ],
      [
        `a DeepSeek chat completion (${mode})`,
        (baseUrl) =>
          runAction(
            "deepseek",
            "Create chat completion",
            {
              credentials: { apiKey, baseUrl },
              options: { model: "deepseek-chat", messages },
            },
            mode,
          ),
      ],
      [
        `a Perplexity chat completion (${mode})`,
        (baseUrl) =>
          runAction(
            "perplexity",
            "Create chat completion",
            {
              credentials: { apiKey, baseUrl },
              options: { model: "sonar", messages },
            },
            mode,
          ),
      ],
      [
        `a Dify message (${mode})`,
        (apiEndpoint) =>
          runAction(
            "dify-ai",
            "Create Chat Message",
            {
              credentials: { apiKey, apiEndpoint },
              options: { query: "Hello" },
            },
            mode,
          ),
      ],
    ],
  ),
  [
    "an OpenAI assistant",
    (baseUrl) =>
      runAction("openai", "Ask Assistant", {
        credentials: { apiKey },
        options: { baseUrl, assistantId: "assistant", message: "Hello" },
      }),
  ],
  [
    "OpenAI speech",
    (baseUrl) =>
      runAction("openai", "Create speech", {
        credentials: { apiKey },
        options: {
          baseUrl,
          input: "Hello",
          voice: "alloy",
          saveUrlInVariableId: "url",
        },
      }),
  ],
  [
    "the audio of an OpenAI transcription",
    (url) =>
      runAction("openai", "Create transcription", {
        credentials: { apiKey },
        options: { url, transcriptionVariableId: "text" },
      }),
  ],
  [
    "a Dify knowledge base",
    (apiEndpoint) =>
      runAction("dify-ai", "Query Knowledge Base", {
        credentials: { knowledgeApiKey: apiKey, apiEndpoint },
        options: { datasetId: "dataset", query: "Hello", responseMapping: [] },
      }),
  ],
  [
    "a NocoDB record creation",
    (baseUrl) =>
      runAction("nocodb", "Create Record", {
        credentials: { apiKey, baseUrl },
        options: { tableId: "table", fields: [{ key: "Name", value: "A" }] },
      }),
  ],
  [
    "a NocoDB search",
    (baseUrl) =>
      runAction("nocodb", "Search Records", {
        credentials: { apiKey, baseUrl },
        options: { tableId: "table" },
      }),
  ],
  [
    "a NocoDB update",
    (baseUrl) =>
      runAction("nocodb", "Update Existing Record", {
        credentials: { apiKey, baseUrl },
        options: {
          tableId: "table",
          updates: [{ fieldName: "Name", value: "A" }],
          filter: {
            comparisons: [{ input: "Id", operator: "Equal to", value: "1" }],
          },
        },
      }),
  ],
  [
    "a PostHog event",
    (host) =>
      // It retries for several seconds, after a first request sent at once.
      Promise.race([
        runAction("posthog", "Capture", {
          credentials: { apiKey, host },
          options: { event: "event", isAnonymous: true, distinctId: "id" },
        }),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]),
  ],
];

it.each(callers)("doesn't let %s reach a private host", async (_name, call) => {
  // Most callers log the refusal, the others throw it.
  await call(privateUrl).catch(() => {});
  expect(requests).toEqual([]);
});

it("would notice a request to the private host", async () => {
  await expect(safeFetch(privateUrl)).rejects.toThrow("loopback");
  await fetch(privateUrl);
  expect(requests).toEqual(["GET /"]);
});
