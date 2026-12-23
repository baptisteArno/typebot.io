import { afterEach, describe, expect, it } from "bun:test";
import type { LogsStore, VariableStore } from "@typebot.io/forge/types";
import { createSpeechHandler } from "./createSpeechHandler";

const blockedLoopbackLog = {
  status: "error",
  context: "While generating speech",
  description: "Connection error.",
  details:
    "Access to loopback addresses (127.0.0.0/8) is not allowed for security reasons.",
};

const originalOpenAIBaseUrl = process.env.OPENAI_BASE_URL;
const speechServers: { stop: () => void }[] = [];

afterEach(() => {
  for (const server of speechServers.splice(0)) server.stop();
  if (originalOpenAIBaseUrl === undefined) delete process.env.OPENAI_BASE_URL;
  else process.env.OPENAI_BASE_URL = originalOpenAIBaseUrl;
});

describe("createSpeechHandler", () => {
  it("clears the saved URL and logs the reason when speech generation fails", async () => {
    const speechServer = startSpeechServer();

    const { variables, logs } = await runCreateSpeechHandler({
      baseUrl: speechServer.baseUrl,
    });

    expect(speechServer.getRequestCount()).toBe(0);
    expect(variables).toEqual([{ id: "audio-url", value: null }]);
    expect(logs).toEqual([blockedLoopbackLog]);
  });

  it("keeps the OPENAI_BASE_URL proxy of a self-hosted instance", async () => {
    const speechServer = startSpeechServer();
    process.env.OPENAI_BASE_URL = speechServer.baseUrl;

    const { logs } = await runCreateSpeechHandler({ baseUrl: undefined });

    expect(logs).toEqual([blockedLoopbackLog]);
  });
});

const startSpeechServer = () => {
  let requestCount = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => {
      requestCount++;
      return new Response();
    },
  });
  speechServers.push(server);
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
    getRequestCount: () => requestCount,
  };
};

const runCreateSpeechHandler = async ({
  baseUrl,
}: {
  baseUrl: string | undefined;
}) => {
  const variables: { id: string; value: unknown }[] = [];
  const logs: unknown[] = [];
  await createSpeechHandler.server?.({
    credentials: { apiKey: "sk-test", baseUrl },
    options: Object.assign(Object.create(null), {
      baseUrl,
      input: "Hello",
      voice: "alloy",
      saveUrlInVariableId: "audio-url",
    }),
    variables: createVariablesStore(variables),
    logs: createLogsStore(logs),
    sessionStore: Object.create(null),
    uploadTemporaryFile: async () => {
      throw new Error("Unexpected upload");
    },
  });
  return { variables, logs };
};

const createVariablesStore = (
  setVariables: { id: string; value: unknown }[],
): VariableStore => ({
  get: () => undefined,
  set: (variables) => {
    setVariables.push(...variables);
  },
  parse: (value) => value,
  list: () => [],
});

const createLogsStore = (logs: unknown[]): LogsStore => ({
  add: (log) => {
    logs.push(log);
  },
});
