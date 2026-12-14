import { ComparisonOperators } from "@typebot.io/conditions/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findPublicTypebotToStart } from "./findPublicTypebotToStart";
import { WhatsAppError } from "./WhatsAppError";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
}));

vi.mock("@typebot.io/prisma", () => ({
  default: { publicTypebot: { findMany: mocks.findMany } },
}));

const baseProps = {
  workspaceId: "workspace-id",
  credentialsId: "credentials-id",
};

const availability = {
  isArchived: false,
  isClosed: false,
  workspace: { isQuarantined: false, isSuspended: false },
};

const botWithoutCondition = {
  settings: { whatsApp: { isEnabled: true } },
  typebot: {
    id: "default-bot",
    publicId: "default-public-id",
    ...availability,
  },
};

const botStartingOnHello = {
  settings: {
    whatsApp: {
      isEnabled: true,
      startCondition: {
        comparisons: [
          {
            id: "comparison-id",
            comparisonOperator: ComparisonOperators.EQUAL,
            value: "hello",
          },
        ],
      },
    },
  },
  typebot: { id: "hello-bot", publicId: "hello-public-id", ...availability },
};

describe("findPublicTypebotToStart", () => {
  beforeEach(() => {
    mocks.findMany.mockReset();
  });

  it("only looks up bots published with these credentials", async () => {
    mocks.findMany.mockResolvedValue([botWithoutCondition]);

    await findPublicTypebotToStart({
      ...baseProps,
      incomingMessage: { type: "text", text: "hi" },
    });

    expect(mocks.findMany.mock.calls[0]?.[0].where).toEqual({
      typebot: {
        workspaceId: "workspace-id",
        whatsAppCredentialsId: "credentials-id",
      },
    });
  });

  it("refuses to look up bots without workspace or credentials", async () => {
    await expect(
      findPublicTypebotToStart({
        workspaceId: undefined,
        credentialsId: "credentials-id",
        incomingMessage: { type: "text", text: "hi" },
      }),
    ).rejects.toThrowError(WhatsAppError);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("prefers the bot whose start condition matches the message", async () => {
    mocks.findMany.mockResolvedValue([botWithoutCondition, botStartingOnHello]);

    const publicTypebot = await findPublicTypebotToStart({
      ...baseProps,
      incomingMessage: { type: "text", text: "hello" },
    });

    expect(publicTypebot.typebot.id).toBe("hello-bot");
  });

  it("falls back to the bot without start condition", async () => {
    mocks.findMany.mockResolvedValue([botStartingOnHello, botWithoutCondition]);

    const publicTypebot = await findPublicTypebotToStart({
      ...baseProps,
      incomingMessage: { type: "text", text: "something else" },
    });

    expect(publicTypebot.typebot.id).toBe("default-bot");
  });

  it("refuses a closed bot matching the message instead of routing to another bot", async () => {
    mocks.findMany.mockResolvedValue([
      botWithoutCondition,
      {
        ...botStartingOnHello,
        typebot: { ...botStartingOnHello.typebot, isClosed: true },
      },
    ]);

    await expect(
      findPublicTypebotToStart({
        ...baseProps,
        incomingMessage: { type: "text", text: "hello" },
      }),
    ).rejects.toThrowError("Typebot to start is unavailable");
  });

  it("refuses a bot of a suspended workspace", async () => {
    mocks.findMany.mockResolvedValue([
      {
        ...botWithoutCondition,
        typebot: {
          ...botWithoutCondition.typebot,
          workspace: { isQuarantined: false, isSuspended: true },
        },
      },
    ]);

    await expect(
      findPublicTypebotToStart({
        ...baseProps,
        incomingMessage: { type: "text", text: "hi" },
      }),
    ).rejects.toThrowError("Typebot to start is unavailable");
  });

  it("throws when no published bot has WhatsApp enabled", async () => {
    mocks.findMany.mockResolvedValue([
      {
        settings: { whatsApp: { isEnabled: false } },
        typebot: { id: "disabled-bot", publicId: "disabled-public-id" },
      },
      {
        settings: { whatsApp: { isEnabled: true } },
        typebot: { id: "unpublished-bot", publicId: null },
      },
    ]);

    await expect(
      findPublicTypebotToStart({
        ...baseProps,
        incomingMessage: { type: "text", text: "hi" },
      }),
    ).rejects.toThrowError(
      new WhatsAppError("No public typebot with WhatsApp integration found"),
    );
  });

  it("throws when the message matches no start condition", async () => {
    mocks.findMany.mockResolvedValue([botStartingOnHello]);

    await expect(
      findPublicTypebotToStart({
        ...baseProps,
        incomingMessage: { type: "text", text: "bye" },
      }),
    ).rejects.toThrowError(
      new WhatsAppError("Message did not matched any condition"),
    );
  });
});
