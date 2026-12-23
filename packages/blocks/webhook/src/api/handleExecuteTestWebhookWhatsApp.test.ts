import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { expect, it, vi } from "vitest";
import { handleExecuteTestWebhookWhatsApp } from "./handleExecuteTestWebhookWhatsApp";

vi.mock("@typebot.io/env", () => ({
  env: {
    NEXT_PUBLIC_PARTYKIT_HOST: "localhost:1999",
    ENCRYPTION_SECRET: "12345678901234567890123456789012",
    WEBHOOK_RELAY_SECRET: "synthetic-webhook-secret-for-unit-tests",
  },
}));
vi.mock("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async ({
        select,
      }: {
        select: {
          workspace: { select: { members: { where: { userId: string } } } };
        };
      }) => ({
        version: "6",
        groups: [
          {
            id: "group",
            title: "Webhook",
            graphCoordinates: { x: 0, y: 0 },
            blocks: [{ id: "webhook", type: LogicBlockType.WEBHOOK }],
          },
        ],
        workspace: {
          isSuspended: false,
          isPastDue: false,
          members: [
            {
              userId: select.workspace.select.members.where.userId,
              role: WorkspaceRole.MEMBER,
            },
          ],
        },
        collaborators: [],
      }),
    },
  },
}));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async (id: string) => ({
    id,
    state: {
      previewUserId: "tester",
      whatsApp: { contact: { name: "Jane", phoneNumber: "33612345678" } },
      typebotsQueue: [{ typebot: { id: "bot" }, answers: [] }],
      currentBlockId: "webhook",
      pendingWebhook: {
        room: "room",
        blockId: "webhook",
        nonce: "nonce",
        expiresAt: Date.now() + 60_000,
      },
    },
  }),
}));
vi.mock("@typebot.io/whatsapp/resumeWhatsAppFlow", () => ({
  resumeWhatsAppFlow: async () => {},
}));

const executeTestWebhook = (userId: string) =>
  handleExecuteTestWebhookWhatsApp({
    input: {
      params: { typebotId: "bot", blockId: "webhook", phone: "33612345678" },
      body: { answer: "accepted" },
    },
    context: { user: { id: userId, email: `${userId}@example.com` } },
  });

it("resumes the WhatsApp preview its own tester started", async () => {
  await expect(executeTestWebhook("tester")).resolves.toEqual({
    message: "OK",
  });
});

it("refuses a teammate who did not start the WhatsApp preview", async () => {
  await expect(executeTestWebhook("teammate")).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringContaining("Start it from your own account"),
  });
});
