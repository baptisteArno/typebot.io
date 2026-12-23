import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { ActionHandler, FetcherHandler } from "@typebot.io/forge/types";
import * as kyModule from "@typebot.io/lib/ky";
import * as safeFetchModule from "@typebot.io/lib/safeFetch";
import handlers from "@typebot.io/openai-block/handlers";
import { blockBaseUrlError } from "@typebot.io/openai-block/shared/resolveCredentialsBaseUrl";
import { SessionStore } from "@typebot.io/runtime-session-store";

const accountBaseUrl = "https://account-provider.example/v1";
const blockBaseUrl = "https://block-provider.example/v1";

const messageMapping = [{ item: "Message", variableId: "saved" }];
const chatOptions = {
  model: "gpt-5",
  messages: [{ role: "user", content: "Hello" }],
  responseMapping: [{ item: "Message content", variableId: "saved" }],
};
const askModelOptions = {
  model: "gpt-5",
  message: "Hello",
  responseMapping: messageMapping,
};
const askAssistantOptions = {
  assistantId: "assistant",
  message: "Hello",
  responseMapping: messageMapping,
};

const serverActions = [
  { actionName: "Create chat completion", options: chatOptions },
  { actionName: "Ask Model", options: askModelOptions },
  { actionName: "Ask Assistant", options: askAssistantOptions },
  {
    actionName: "Generate variables",
    options: {
      model: "gpt-5",
      prompt: "Hello",
      variablesToExtract: [{ type: "string", variableId: "saved" }],
    },
  },
  {
    actionName: "Create speech",
    options: { input: "Hello", voice: "alloy", saveUrlInVariableId: "saved" },
  },
  {
    actionName: "Create transcription",
    options: {
      url: "https://files.example/audio.mp3",
      transcriptionVariableId: "saved",
    },
  },
];
const streamActions = [
  { actionName: "Create chat completion", options: chatOptions },
  { actionName: "Ask Model", options: askModelOptions },
  { actionName: "Ask Assistant", options: askAssistantOptions },
];
const fetcherIds = ["fetchAssistants", "fetchAssistantFunctions"];

let requestedOrigins: string[];
let restoreHttp: () => void;

beforeEach(() => {
  requestedOrigins = [];
  const safeFetch = spyOn(safeFetchModule, "safeFetch").mockImplementation(
    Object.assign(
      async (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : input);
        // The OpenAI SDK probes fetch with a data URL before an upload.
        if (url.protocol !== "data:") requestedOrigins.push(url.origin);
        return Response.json(
          { error: { message: "Rejected" } },
          { status: 400 },
        );
      },
      { preconnect: () => undefined },
    ),
  );
  const safeKyGet = spyOn(kyModule.safeKy, "get").mockImplementation(() =>
    Object.assign(
      Promise.resolve(
        new Response("audio", { headers: { "content-type": "audio/mpeg" } }),
      ),
      Object.create(null),
    ),
  );
  restoreHttp = () => {
    safeFetch.mockRestore();
    safeKyGet.mockRestore();
  };
});

afterEach(() => restoreHttp());

describe("a base URL set on the block, with none on the OpenAI account", () => {
  for (const { actionName, options } of serverActions)
    it(`is refused by ${actionName}`, async () => {
      const { logs, savedValues } = await runServer(actionName, {
        credentials: { apiKey: "sk-test" },
        options,
      });

      expect(requestedOrigins).toEqual([]);
      expect(logs).toEqual([blockBaseUrlError]);
      expect(savedValues).toEqual([{ id: "saved", value: null }]);
    });

  for (const { actionName, options } of streamActions)
    it(`is refused by the ${actionName} stream`, async () => {
      const response = await runStream(actionName, {
        credentials: { apiKey: "sk-test" },
        options,
      });

      expect(requestedOrigins).toEqual([]);
      expect(response?.stream).toBeUndefined();
      expect(response?.error?.description).toBe(blockBaseUrlError);
    });

  for (const fetcherId of fetcherIds)
    it(`is refused by ${fetcherId}`, async () => {
      const response = await runFetcher(fetcherId, { apiKey: "sk-test" });

      expect(requestedOrigins).toEqual([]);
      expect(response?.error?.description).toBe(blockBaseUrlError);
    });
});

describe("the base URL of the OpenAI account wins over the one of the block", () => {
  const credentials = { apiKey: "sk-test", baseUrl: accountBaseUrl };

  for (const { actionName, options } of serverActions)
    it(`in ${actionName}`, async () => {
      await runServer(actionName, { credentials, options }).catch(() => {});

      expectOnlyAccountProviderCalled();
    });

  for (const { actionName, options } of streamActions)
    it(`in the ${actionName} stream`, async () => {
      const response = await runStream(actionName, {
        credentials,
        options,
      }).catch(() => undefined);
      if (response?.stream) await new Response(response.stream).text();

      expectOnlyAccountProviderCalled();
    });

  for (const fetcherId of fetcherIds)
    it(`in ${fetcherId}`, async () => {
      await runFetcher(fetcherId, credentials);

      expectOnlyAccountProviderCalled();
    });
});

const expectOnlyAccountProviderCalled = () =>
  expect([...new Set(requestedOrigins)]).toEqual([
    new URL(accountBaseUrl).origin,
  ]);

type Credentials = { apiKey: string; baseUrl?: string };

const findActionHandler = (actionName: string) =>
  handlers.find(
    (handler) => handler.type === "action" && handler.actionName === actionName,
  ) as ActionHandler;

const runServer = async (
  actionName: string,
  { credentials, options }: { credentials: Credentials; options: object },
) => {
  const logs: unknown[] = [];
  const savedValues: { id: string; value: unknown }[] = [];
  await findActionHandler(actionName).server?.({
    credentials,
    options: Object.assign(Object.create(null), options, {
      baseUrl: blockBaseUrl,
    }),
    variables: {
      get: () => undefined,
      set: (variables) => {
        savedValues.push(...variables);
      },
      parse: (value) => value,
      list: () => [],
    },
    logs: {
      add: (log) => {
        logs.push(log);
      },
    },
    sessionStore: new SessionStore(),
    uploadTemporaryFile: async () => "https://files.example/speech.mp3",
  });
  return { logs, savedValues };
};

const runStream = async (
  actionName: string,
  { credentials, options }: { credentials: Credentials; options: object },
) =>
  findActionHandler(actionName).stream?.run({
    credentials,
    options: Object.assign(Object.create(null), options, {
      baseUrl: blockBaseUrl,
    }),
    variables: {
      get: () => undefined,
      set: async () => {},
      parse: (value) => value,
      list: () => [],
    },
    sessionStore: new SessionStore(),
  });

const runFetcher = async (fetcherId: string, credentials: Credentials) =>
  (
    handlers.find(
      (handler) => handler.type === "fetcher" && handler.id === fetcherId,
    ) as FetcherHandler
  ).fetch({
    credentials,
    options: { assistantId: "assistant", baseUrl: blockBaseUrl },
  });
