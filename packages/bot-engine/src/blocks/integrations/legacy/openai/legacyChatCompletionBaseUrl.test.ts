import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import * as safeFetchModule from "@typebot.io/lib/safeFetch";
import { blockBaseUrlError } from "@typebot.io/openai-block/shared/resolveCredentialsBaseUrl";
import { SessionStore } from "@typebot.io/runtime-session-store";

process.env.SKIP_ENV_CHECK = "true";

let storedCredentials: { apiKey: string; baseUrl?: string };
mock.module("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => ({ type: "openai", data: "encrypted", iv: "iv" }),
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => storedCredentials,
}));
const { createChatCompletionOpenAI } = await import(
  "./createChatCompletionOpenAI"
);
const { getOpenAIChatCompletionStream } = await import(
  "@typebot.io/legacy/getOpenAIChatCompletionStream"
);

let requestedOrigins: string[];
let restoreSafeFetch: () => void;

beforeEach(() => {
  requestedOrigins = [];
  const safeFetch = spyOn(safeFetchModule, "safeFetch").mockImplementation(
    Object.assign(
      async (input: string | URL | Request) => {
        requestedOrigins.push(
          new URL(input instanceof Request ? input.url : input).origin,
        );
        return Response.json(
          { error: { message: "Rejected" } },
          { status: 400 },
        );
      },
      { preconnect: () => undefined },
    ),
  );
  restoreSafeFetch = () => safeFetch.mockRestore();
});

afterEach(() => restoreSafeFetch());

test("refuses the base URL of the block when the OpenAI account has none", async () => {
  storedCredentials = { apiKey: "sk-test" };

  const response = await runChatCompletion();
  const stream = await runChatCompletionStream();

  expect(requestedOrigins).toEqual([]);
  expect(response).toEqual({
    outgoingEdgeId: "next-edge",
    logs: [{ status: "error", description: blockBaseUrlError }],
  });
  expect(stream).toBeUndefined();
});

test("sends the API key to the base URL of the OpenAI account only", async () => {
  storedCredentials = {
    apiKey: "sk-test",
    baseUrl: "https://account-provider.example/v1",
  };

  await runChatCompletion();
  await runChatCompletionStream().catch(() => {});

  expect(requestedOrigins).toEqual([
    "https://account-provider.example",
    "https://account-provider.example",
  ]);
});

const options = {
  task: "Create chat completion" as const,
  credentialsId: "openai",
  baseUrl: "https://block-provider.example/v1",
  model: "gpt-5",
  messages: [{ id: "message", role: "user" as const, content: "Hello" }],
};

const runChatCompletion = () =>
  createChatCompletionOpenAI(createSessionState(), {
    options,
    blockId: "openai",
    outgoingEdgeId: "next-edge",
    sessionStore: new SessionStore(),
  });

const runChatCompletionStream = () =>
  getOpenAIChatCompletionStream(
    createSessionState(),
    options,
    [{ role: "user", content: "Hello" }],
    new SessionStore(),
  );

const createSessionState = () =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    typebotsQueue: [
      {
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [],
        },
      },
    ],
  });
