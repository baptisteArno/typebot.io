import { createHmac } from "node:crypto";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dialog360WebhookSecretHeaderName,
  WEBHOOK_SUCCESS_MESSAGE,
} from "../constants";
import { handleProductionWebhookRequest } from "./handleProductionWebhookRequest";

const mocks = vi.hoisted(() => ({
  findCredentials: vi.fn(),
  resumeWhatsAppFlow: vi.fn(),
  forwardWhatsAppWebhooks: vi.fn(),
  backgroundTasks: [] as Promise<void>[],
}));

vi.mock("@typebot.io/prisma", () => ({
  default: { credentials: { findUnique: mocks.findCredentials } },
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => mocks.backgroundTasks.push(task()),
}));
vi.mock("../resumeWhatsAppFlow", () => ({
  resumeWhatsAppFlow: mocks.resumeWhatsAppFlow,
}));
vi.mock("../getWhatsAppProductionSessionId", () => ({
  getWhatsAppProductionSessionId: async () => "session-id",
}));
vi.mock("../forwardWhatsAppWebhooks", () => ({
  forwardWhatsAppWebhooks: mocks.forwardWhatsAppWebhooks,
}));

const body = JSON.stringify({
  entry: [
    {
      changes: [
        {
          value: {
            metadata: { phone_number_id: "123" },
            contacts: [{ profile: { name: "Contact" } }],
            messages: [
              {
                from: "15550102030",
                timestamp: "1766500000",
                type: "text",
                text: { body: "Hello" },
              },
            ],
          },
        },
      ],
    },
  ],
});

const sign = (appSecret: string) => ({
  "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`,
});

const meta = { systemUserAccessToken: "token", phoneNumberId: "123" };
const dialog360 = { provider: "360dialog", apiKey: "key" };

const receiveWebhook = async ({
  storedData,
  storedRow,
  headers = {},
  workspaceId = "workspace",
}: {
  storedData?: object;
  storedRow?: { type?: string; data?: string };
  headers?: Record<string, string>;
  workspaceId?: string;
}) => {
  if (storedData) {
    const { encryptedData, iv } = await encrypt(storedData);
    mocks.findCredentials.mockResolvedValue({
      type: "whatsApp",
      workspaceId: "workspace",
      data: encryptedData,
      iv,
      ...storedRow,
    });
  } else mocks.findCredentials.mockResolvedValue(null);

  const response = await handleProductionWebhookRequest({
    input: {
      params: { workspaceId, credentialsId: "credentials" },
      headers,
      body,
    },
  }).catch((error) => error);
  await Promise.all(mocks.backgroundTasks);
  return response;
};

const expectProcessed = (response: unknown) => {
  expect(response).toBe(WEBHOOK_SUCCESS_MESSAGE);
  expect(mocks.resumeWhatsAppFlow).toHaveBeenCalledOnce();
  expect(mocks.forwardWhatsAppWebhooks).toHaveBeenCalledOnce();
};

const expectRefused = (response: unknown, code?: string) => {
  expect(response).toBeInstanceOf(Error);
  if (code) expect(response).toMatchObject({ code });
  expect(mocks.resumeWhatsAppFlow).not.toHaveBeenCalled();
  expect(mocks.forwardWhatsAppWebhooks).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.backgroundTasks.length = 0;
});

describe("handleProductionWebhookRequest", () => {
  it.each([
    ["do not exist", {}],
    [
      "belong to another workspace",
      { storedData: meta, workspaceId: "other-workspace" },
    ],
    [
      "are not WhatsApp credentials",
      { storedData: meta, storedRow: { type: "smtp" } },
    ],
  ])("answers NOT_FOUND when the credentials %s", async (_, request) => {
    expectRefused(await receiveWebhook(request), "NOT_FOUND");
  });

  it.each([
    ["parsed", { storedData: { provider: "unknown" } }],
    ["decrypted", { storedData: meta, storedRow: { data: "unreadable" } }],
  ])("refuses a webhook when the credentials cannot be %s", async (_, request) => {
    expectRefused(await receiveWebhook(request));
  });

  it.each([
    ["without provider", meta],
    ["with provider", { ...meta, provider: "meta" }],
  ])("checks the signature for Meta credentials %s", async (_, data) => {
    const storedData = { ...data, appSecret: "secret" };

    expectRefused(await receiveWebhook({ storedData }), "UNAUTHORIZED");
    expectRefused(
      await receiveWebhook({ storedData, headers: sign("other") }),
      "UNAUTHORIZED",
    );
    expectProcessed(
      await receiveWebhook({ storedData, headers: sign("secret") }),
    );
  });

  it("checks the secret header for 360dialog credentials", async () => {
    const storedData = { ...dialog360, webhookSecret: "secret" };

    expectRefused(await receiveWebhook({ storedData }), "UNAUTHORIZED");
    expectRefused(
      await receiveWebhook({
        storedData,
        headers: { [dialog360WebhookSecretHeaderName]: "other" },
      }),
      "UNAUTHORIZED",
    );
    expectProcessed(
      await receiveWebhook({
        storedData,
        headers: { [dialog360WebhookSecretHeaderName]: "secret" },
      }),
    );
  });

  it.each([
    ["Meta", meta],
    ["360dialog", dialog360],
  ])("keeps answering for %s credentials saved before the secret was mandatory", async (_, storedData) => {
    expectProcessed(await receiveWebhook({ storedData }));
  });
});
