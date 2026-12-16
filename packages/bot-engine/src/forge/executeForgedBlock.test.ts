import { afterEach, describe, expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { forgedBlockSchema } from "@typebot.io/forge-repository/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";

let workspaceOpenAIAccount: {
  workspaceId: string;
  data: string;
  iv: string;
} | null = null;

mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: async () => workspaceOpenAIAccount,
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ apiKey: "sk-test" }),
}));

const { executeForgedBlock } = await import("./executeForgedBlock");

const previousRunAudioUrl = "https://files.example.com/previous-run.mp3";
const previousRunAnswer = "Answer to the previous question";

afterEach(() => {
  workspaceOpenAIAccount = null;
});

describe("executeForgedBlock", () => {
  for (const { whyCredentialsAreMissing, credentialsId } of [
    {
      whyCredentialsAreMissing: "the selected OpenAI account was deleted",
      credentialsId: "deleted-openai-account",
    },
    {
      whyCredentialsAreMissing: "no OpenAI account is selected",
      credentialsId: undefined,
    },
  ]) {
    it(`clears the speech URL of a previous run when ${whyCredentialsAreMissing}`, async () => {
      const response = await executeForgedBlock(
        forgedBlockSchema.parse({
          id: "speech",
          type: "openai",
          outgoingEdgeId: "next",
          options: {
            action: "Create speech",
            credentialsId,
            input: "Bonjour",
            voice: "alloy",
            saveUrlInVariableId: "audio-url",
          },
        }),
        {
          state: buildStateAfterPreviousRun(),
          sessionStore: new SessionStore(),
        },
      );

      expect(
        response.newSessionState?.typebotsQueue[0].typebot.variables,
      ).toEqual([{ id: "audio-url", name: "Audio URL", value: null }]);
      expect(response.newSetVariableHistory).toEqual([
        {
          resultId: "result",
          index: 0,
          blockIndex: 0,
          blockId: "speech",
          variableId: "audio-url",
          value: null,
        },
      ]);
      expect(response.outgoingEdgeId).toBe("next");
      expect(response.logs).toEqual([
        {
          status: "error",
          description: "Could not find credentials for block openai",
        },
      ]);
    });

    it(`clears the streamed answer of a previous run instead of streaming when ${whyCredentialsAreMissing}`, async () => {
      const chatCompletionBlock = buildStreamedChatCompletionBlock({
        credentialsId,
      });

      const response = await executeForgedBlock(chatCompletionBlock, {
        state: buildStreamingStateAfterPreviousAnswer(chatCompletionBlock),
        sessionStore: new SessionStore(),
      });

      expect(response.clientSideActions).toBeUndefined();
      expect(
        response.newSessionState?.typebotsQueue[0].typebot.variables,
      ).toEqual([{ id: "answer", name: "Answer", value: null }]);
      expect(response.newSetVariableHistory).toEqual([
        {
          resultId: "result",
          index: 0,
          blockIndex: 0,
          blockId: "chat",
          variableId: "answer",
          value: null,
        },
      ]);
      expect(response.outgoingEdgeId).toBe("next");
      expect(response.logs).toEqual([
        {
          status: "error",
          description: "Could not find credentials for block openai",
        },
      ]);
    });
  }

  it("streams the answer when the selected OpenAI account is usable", async () => {
    workspaceOpenAIAccount = {
      workspaceId: "workspace",
      data: "encrypted",
      iv: "iv",
    };
    const chatCompletionBlock = buildStreamedChatCompletionBlock({
      credentialsId: "openai-account",
    });

    const response = await executeForgedBlock(chatCompletionBlock, {
      state: buildStreamingStateAfterPreviousAnswer(chatCompletionBlock),
      sessionStore: new SessionStore(),
    });

    expect(response.clientSideActions).toEqual([
      { type: "stream", expectsDedicatedReply: true, stream: true },
    ]);
  });
});

const buildStateAfterPreviousRun = () =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    setVariableIdsForHistory: ["audio-url"],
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
          variables: [
            { id: "audio-url", name: "Audio URL", value: previousRunAudioUrl },
          ],
        },
      },
    ],
  });

const buildStreamedChatCompletionBlock = ({
  credentialsId,
}: {
  credentialsId: string | undefined;
}) =>
  forgedBlockSchema.parse({
    id: "chat",
    type: "openai",
    outgoingEdgeId: "next",
    options: {
      action: "Create chat completion",
      credentialsId,
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Bonjour" }],
      responseMapping: [{ item: "Message content", variableId: "answer" }],
    },
  });

const buildStreamingStateAfterPreviousAnswer = (
  chatCompletionBlock: ReturnType<typeof buildStreamedChatCompletionBlock>,
) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    isStreamEnabled: true,
    setVariableIdsForHistory: ["answer"],
    typebotsQueue: [
      {
        resultId: "result",
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [
            {
              id: "answer-group",
              title: "Answer",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [
                chatCompletionBlock,
                {
                  id: "answer-bubble",
                  type: "text",
                  content: {
                    richText: [
                      { type: "p", children: [{ text: "{{Answer}}" }] },
                    ],
                  },
                },
              ],
            },
          ],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [
            { id: "answer", name: "Answer", value: previousRunAnswer },
          ],
        },
      },
    ],
  });
