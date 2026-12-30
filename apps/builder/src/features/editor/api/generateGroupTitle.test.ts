import { describe, expect, it, mock } from "bun:test";
import { call } from "@orpc/server";
import { APICallError } from "ai";
import { MockLanguageModelV2 } from "ai/test";

process.env.SKIP_ENV_CHECK = "true";

const captureException = mock();

mock.module("@sentry/nextjs", () => ({
  setUser: mock(),
  addBreadcrumb: mock(),
  captureException,
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: { findUnique: mock(async () => ({ name: "Bot" })) },
    userCredentials: {
      findUnique: mock(async () => ({ data: "data", iv: "iv" })),
    },
  },
}));
mock.module("@typebot.io/typebot/helpers/isWriteTypebotForbidden", () => ({
  isWriteTypebotForbidden: async () => false,
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ apiKey: "user-key" }),
}));
mock.module("@typebot.io/forge-repository/definitions", () => ({
  forgedBlocks: {
    mistral: {
      actions: [
        {
          aiGenerate: {
            getModel: () =>
              new MockLanguageModelV2({
                doGenerate: async () => {
                  throw new APICallError({
                    message: "You need a subscription to access this API.",
                    url: "https://api.mistral.ai/v1/chat/completions",
                    requestBodyValues: {},
                    statusCode: 401,
                  });
                },
              }),
          },
        },
      ],
    },
  },
}));

const { generateGroupTitle } = await import("./generateGroupTitle");

describe("generateGroupTitle", () => {
  it("answers 400 with the provider's message when it rejects the user's key", async () => {
    await expect(
      call(
        generateGroupTitle,
        {
          credentialsId: "credentials-id",
          typebotId: "typebot-id",
          groupContent: "Hello",
          model: "mistral-small-latest",
        },
        {
          context: {
            authenticate: mock(async () => ({
              id: "user-id",
              email: "user@example.com",
              groupTitlesAutoGeneration: {
                isEnabled: true,
                provider: "mistral",
                credentialsId: "credentials-id",
              },
            })),
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "Your AI provider rejected the request: You need a subscription to access this API.",
    });
    expect(captureException).toHaveBeenCalledWith(expect.anything(), {
      level: "warning",
    });
  });
});
