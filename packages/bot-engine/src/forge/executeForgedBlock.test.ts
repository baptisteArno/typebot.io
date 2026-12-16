import { describe, expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { forgedBlockSchema } from "@typebot.io/forge-repository/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";

mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: async () => null,
    },
  },
}));

const { executeForgedBlock } = await import("./executeForgedBlock");

const previousRunAudioUrl = "https://files.example.com/previous-run.mp3";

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
  ])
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
