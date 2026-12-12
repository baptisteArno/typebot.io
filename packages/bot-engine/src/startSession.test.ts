import { describe, expect, it, mock } from "bun:test";
import { SessionStore } from "@typebot.io/runtime-session-store";

const findPublicTypebotMock = mock();

mock.module("@typebot.io/env", () => ({
  env: {
    ...process.env,
    NEXT_PUBLIC_VIEWER_URL: ["https://typebot.co"],
  },
}));

mock.module("@typebot.io/prisma", () => ({
  default: {
    customDomain: {
      findFirst: async ({ where }: { where: { name: { in: string[] } } }) =>
        where.name.in.some((hostname) => hostname === "bots.example.com")
          ? { name: "bots.example.com" }
          : null,
    },
  },
}));

mock.module("./queries/findPublicTypebot", () => ({
  findPublicTypebot: findPublicTypebotMock,
}));

const { startSession } = await import("./startSession");

const startLiveSession = (requestHost: { host: string }) =>
  startSession({
    version: 2,
    sessionStore: new SessionStore(),
    startParams: {
      type: "live",
      requestHost,
      publicId: "foreign-bot",
      isOnlyRegistering: false,
      isStreamEnabled: false,
      textBubbleContentFormat: "richText",
    },
  }).then(
    () => undefined,
    (error: { code?: string; status?: number; message?: string }) => ({
      code: error.code,
      status: error.status,
      message: error.message,
    }),
  );

describe("startSession on a custom domain", () => {
  it("answers for a bot of another domain exactly like for a missing bot", async () => {
    findPublicTypebotMock.mockResolvedValue(null);
    const missingBotError = await startLiveSession({
      host: "bots.example.com",
    });

    findPublicTypebotMock.mockResolvedValue({
      id: "public-typebot-id",
      typebotId: "typebot-id",
      lastActivityAt: new Date(),
      typebot: {
        customDomain: "chat.other-company.com",
        isArchived: false,
        isClosed: false,
        workspace: { isQuarantined: false, isSuspended: false },
      },
    });
    const foreignBotError = await startLiveSession({
      host: "bots.example.com",
    });

    expect(missingBotError).toEqual({
      code: "NOT_FOUND",
      status: 404,
      message: "Typebot not found",
    });
    expect(foreignBotError).toEqual(missingBotError);
  });
});
