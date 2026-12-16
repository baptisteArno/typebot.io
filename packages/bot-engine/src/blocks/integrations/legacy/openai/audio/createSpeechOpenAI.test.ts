import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { withSessionStore } from "@typebot.io/runtime-session-store";

process.env.SKIP_ENV_CHECK = "true";
mock.module("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => ({ data: "encrypted", iv: "iv" }),
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ apiKey: "sk-test" }),
}));
const { createSpeechOpenAI } = await import("./createSpeechOpenAI");

let requestCount = 0;
const speechServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () => {
    requestCount++;
    return new Response();
  },
});

afterEach(() => {
  requestCount = 0;
});

afterAll(() => {
  speechServer.stop();
});

test("keeps the chat going and clears the saved URL when speech generation fails", async () => {
  const response = await runCreateSpeech({ input: "Hello" });

  expect(requestCount).toBe(0);
  expect(response.outgoingEdgeId).toBe("next-edge");
  expect(response.logs).toEqual([
    {
      status: "error",
      context: "While generating speech",
      description: "Connection error.",
      details:
        "Access to loopback addresses (127.0.0.0/8) is not allowed for security reasons.",
    },
  ]);
  expect(
    response.newSessionState?.typebotsQueue[0]?.typebot.variables,
  ).toContainEqual({ id: "audio-url", name: "Audio URL", value: null });
});

test("doesn't generate speech for an input whose variables are empty", async () => {
  const response = await runCreateSpeech({ input: "{{Empty}}" });

  expect(response.logs).toEqual([
    {
      status: "error",
      description:
        "Make sure to enter an input, select a voice and select a variable to save the URL in",
    },
  ]);
  expect(
    response.newSessionState?.typebotsQueue[0]?.typebot.variables,
  ).toContainEqual({ id: "audio-url", name: "Audio URL", value: null });
});

const runCreateSpeech = ({ input }: { input: string }) =>
  withSessionStore("legacy-create-speech-test", (sessionStore) =>
    createSpeechOpenAI(
      {
        task: "Create speech",
        credentialsId: "openai",
        baseUrl: `http://127.0.0.1:${speechServer.port}/v1`,
        input,
        voice: "alloy",
        saveUrlInVariableId: "audio-url",
      },
      {
        state: createSessionState(),
        outgoingEdgeId: "next-edge",
        sessionStore,
      },
    ),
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
          variables: [
            {
              id: "audio-url",
              name: "Audio URL",
              value: "https://example.com/previous-run.mp3",
            },
            { id: "empty", name: "Empty" },
          ],
        },
      },
    ],
  });
