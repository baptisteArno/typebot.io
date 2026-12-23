import { describe, expect, it, mock } from "bun:test";

mock.module("@typebot.io/prisma", () => ({ default: {} }));

const { builderChatRouter, chatRouter } = await import("./router");

const chatReplyProcedures = {
  startChat: chatRouter.startChatProcedure,
  continueChat: chatRouter.continueChatProcedure,
  startChatPreview: chatRouter.startChatPreviewProcedure,
  startTemplatePreviewChat: chatRouter.startTemplatePreviewChatProcedure,
  sendMessageV1: chatRouter.sendMessageV1Procedure,
  sendMessageV2: chatRouter.sendMessageV2Procedure,
  builderContinueChat: builderChatRouter.continueChatProcedure,
  builderStartChatPreview: builderChatRouter.startChatPreviewProcedure,
  builderStartTemplatePreviewChat:
    builderChatRouter.startTemplatePreviewChatProcedure,
};

describe("HTTP request to execute on the client", () => {
  it.each(
    Object.entries(chatReplyProcedures),
  )("%s only outputs the fields the client uses", async (_name, procedure) => {
    const httpRequestToExecute = {
      url: "https://example.com",
      method: "POST",
      headers: { "X-Source": "bot" },
      body: { event: "test" },
    };

    const output = await procedure["~orpc"].outputSchema?.[
      "~standard"
    ].validate({
      sessionId: "session",
      typebot: {
        id: "bot",
        version: "6.1",
        theme: {},
        settings: { metadata: {} },
      },
      messages: [],
      clientSideActions: [
        {
          type: "httpRequestToExecute",
          httpRequestToExecute: {
            ...httpRequestToExecute,
            serverOnlyField: "secret",
          },
        },
      ],
    });

    expect(output).toMatchObject({
      value: { clientSideActions: [{ httpRequestToExecute }] },
    });
    expect(JSON.stringify(output)).not.toContain("serverOnlyField");
  });
});
