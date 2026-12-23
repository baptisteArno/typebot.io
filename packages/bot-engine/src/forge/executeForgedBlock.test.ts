import { afterEach, describe, expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { forgedBlockSchema } from "@typebot.io/forge-repository/schemas";
import { blockBaseUrlError } from "@typebot.io/openai-block/shared/resolveCredentialsBaseUrl";
import { SessionStore } from "@typebot.io/runtime-session-store";

const credentialsFindUnique = mock();

mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: credentialsFindUnique,
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async (data: string) => {
    if (data === "unreadable")
      throw new Error("Cannot process stored credentials");
    return { apiKey: "sk-test" };
  },
}));

const { executeForgedBlock } = await import("./executeForgedBlock");

const previousRunAudioUrl = "https://files.example.com/previous-run.mp3";
const previousRunAssistantMessage = "Reply to the previous question";

afterEach(() => {
  credentialsFindUnique.mockReset();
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

    it(`clears the assistant message of a previous run instead of streaming when ${whyCredentialsAreMissing}`, async () => {
      const chatCompletionBlock = buildChatCompletionBlock({
        credentialsId,
      });

      const response = await executeForgedBlock(chatCompletionBlock, {
        state: buildStreamingStateAfterPreviousRun(chatCompletionBlock),
        sessionStore: new SessionStore(),
      });

      expect(response.clientSideActions).toBeUndefined();
      expect(
        response.newSessionState?.typebotsQueue[0].typebot.variables,
      ).toEqual([
        { id: "assistant-message", name: "Assistant message", value: null },
      ]);
      expect(response.newSetVariableHistory).toEqual([
        {
          resultId: "result",
          index: 0,
          blockIndex: 0,
          blockId: "chat",
          variableId: "assistant-message",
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

  it("clears the previous answer and skips streaming on decryption failure", async () => {
    credentialsFindUnique.mockResolvedValueOnce({
      type: "openai",
      workspaceId: "workspace",
      data: "unreadable",
      iv: "iv",
    });
    const block = buildChatCompletionBlock({ credentialsId: "openai-account" });
    const response = await executeForgedBlock(block, {
      state: buildStreamingStateAfterPreviousRun(block),
      sessionStore: new SessionStore(),
    });
    expect(response.clientSideActions).toBeUndefined();
    expect(
      response.newSessionState?.typebotsQueue[0].typebot.variables[0].value,
    ).toBeNull();
    expect(response.logs?.[0].status).toBe("error");
  });

  it("streams the assistant message when the selected OpenAI account belongs to the workspace", async () => {
    credentialsFindUnique.mockResolvedValueOnce({
      type: "openai",
      workspaceId: "workspace",
      data: "encrypted",
      iv: "iv",
    });
    const chatCompletionBlock = buildChatCompletionBlock({
      credentialsId: "openai-account",
    });

    const response = await executeForgedBlock(chatCompletionBlock, {
      state: buildStreamingStateAfterPreviousRun(chatCompletionBlock),
      sessionStore: new SessionStore(),
    });

    expect(response.clientSideActions).toEqual([
      { type: "stream", expectsDedicatedReply: true, stream: true },
    ]);
  });

  it("logs the reason and lets the chat continue instead of streaming when the block names another provider", async () => {
    credentialsFindUnique.mockResolvedValueOnce({
      type: "openai",
      workspaceId: "workspace",
      data: "encrypted",
      iv: "iv",
    });
    const chatCompletionBlock = buildChatCompletionBlock({
      credentialsId: "openai-account",
      baseUrl: "https://other-provider.example/v1",
    });

    const response = await executeForgedBlock(chatCompletionBlock, {
      state: buildStreamingStateAfterPreviousRun(chatCompletionBlock),
      sessionStore: new SessionStore(),
    });

    expect(response.clientSideActions).toEqual([]);
    expect(response.outgoingEdgeId).toBe("next");
    expect(response.logs).toEqual([
      { status: "error", description: blockBaseUrlError },
    ]);
    expect(
      response.newSessionState?.typebotsQueue[0].typebot.variables[0].value,
    ).toBeNull();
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

const buildChatCompletionBlock = ({
  credentialsId,
  baseUrl,
}: {
  credentialsId: string | undefined;
  baseUrl?: string;
}) =>
  forgedBlockSchema.parse({
    id: "chat",
    type: "openai",
    outgoingEdgeId: "next",
    options: {
      action: "Create chat completion",
      credentialsId,
      baseUrl,
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Bonjour" }],
      responseMapping: [
        { item: "Message content", variableId: "assistant-message" },
      ],
    },
  });

const buildStreamingStateAfterPreviousRun = (
  chatCompletionBlock: ReturnType<typeof buildChatCompletionBlock>,
) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    isStreamEnabled: true,
    setVariableIdsForHistory: ["assistant-message"],
    typebotsQueue: [
      {
        resultId: "result",
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [
            {
              id: "assistant-message-group",
              title: "Assistant message",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [
                chatCompletionBlock,
                {
                  id: "assistant-message-bubble",
                  type: "text",
                  content: {
                    richText: [
                      {
                        type: "p",
                        children: [{ text: "{{Assistant message}}" }],
                      },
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
            {
              id: "assistant-message",
              name: "Assistant message",
              value: previousRunAssistantMessage,
            },
          ],
        },
      },
    ],
  });
