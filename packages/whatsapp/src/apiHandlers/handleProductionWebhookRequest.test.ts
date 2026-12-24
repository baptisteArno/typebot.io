import { createHmac } from "node:crypto";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dialog360WebhookSecretHeaderName } from "../constants";
import type { getWhatsAppProductionSessionId } from "../getWhatsAppProductionSessionId";
import { handleProductionWebhookRequest } from "./handleProductionWebhookRequest";

const mocks = vi.hoisted(() => ({
  findCredentials: vi.fn(),
  resumeWhatsAppFlow: vi.fn(),
  backgroundTasks: [] as Promise<void>[],
}));

vi.mock("@typebot.io/env", () => ({
  env: { ENCRYPTION_SECRET: "a".repeat(32) },
}));
vi.mock("@typebot.io/prisma", () => ({
  default: { credentials: { findUnique: mocks.findCredentials } },
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => mocks.backgroundTasks.push(task()),
}));
vi.mock("../getWhatsAppProductionSessionId", () => ({
  getWhatsAppProductionSessionId: async (
    props: Parameters<typeof getWhatsAppProductionSessionId>[0],
  ) => Object.values(props).join("-"),
}));
vi.mock("../resumeWhatsAppFlow", () => ({
  resumeWhatsAppFlow: mocks.resumeWhatsAppFlow,
}));

// The spacing and the escaped character are lost if the body is parsed and
// serialized again before its signature is checked.
const messageBody = `{ "entry": [{ "changes": [{ "value": {
  "metadata": { "phone_number_id": "123" },
  "contacts": [{ "profile": { "name": "Zo\\u00e9" } }],
  "messages": [{
    "from": "15550102030",
    "timestamp": "1766500000",
    "type": "text",
    "text": { "body": "Hello" }
  }]
} }] }] }`;

const sign = (appSecret: string, body = messageBody) => ({
  "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`,
});

const meta = { systemUserAccessToken: "token", phoneNumberId: "123" };
const dialog360 = { provider: "360dialog", apiKey: "key" };

const receiveWebhook = async ({
  storedData,
  storedRow,
  headers,
  workspaceId = "workspace",
  body = messageBody,
}: {
  storedData?: object;
  storedRow?: { type?: string; data?: string };
  headers?: Record<string, string>;
  workspaceId?: string;
  body?: string;
}) => {
  if (storedData) {
    const { encryptedData, iv } = await encrypt(storedData);
    mocks.findCredentials.mockResolvedValue({
      id: "credentials",
      type: "whatsApp",
      workspaceId: "workspace",
      data: encryptedData,
      iv,
      ...storedRow,
    });
  } else mocks.findCredentials.mockResolvedValue(null);

  const response = await handleProductionWebhookRequest(
    new NextRequest("http://localhost/webhook", {
      method: "POST",
      headers,
      body,
    }),
    { workspaceId, credentialsId: "credentials" },
  );
  await Promise.all(mocks.backgroundTasks);
  return {
    status: response.status,
    message: await response.text(),
    startedSessions: mocks.resumeWhatsAppFlow.mock.calls.map(
      ([{ sessionId }]) => sessionId,
    ),
  };
};

const answered = {
  status: 200,
  message: "Message received",
  startedSessions: ["workspace-credentials-123-15550102030"],
};
const refusedSignature = {
  status: 401,
  message: "Invalid WhatsApp webhook signature",
  startedSessions: [],
};
const refusedSecret = {
  status: 401,
  message: "Invalid WhatsApp webhook secret",
  startedSessions: [],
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
  ])("answers 404 when the credentials %s", async (_, request) => {
    expect(await receiveWebhook(request)).toEqual({
      status: 404,
      message: "WhatsApp credentials not found",
      startedSessions: [],
    });
  });

  it.each([
    ["parsed", { storedData: { provider: "unknown" } }],
    ["decrypted", { storedData: meta, storedRow: { data: "unreadable" } }],
  ])("starts nothing when the credentials cannot be %s", async (_, request) => {
    await expect(receiveWebhook(request)).rejects.toThrow();
    expect(mocks.backgroundTasks).toHaveLength(0);
  });

  it.each([
    ["without provider", { ...meta, appSecret: "secret" }],
    ["with provider", { ...meta, provider: "meta", appSecret: "secret" }],
  ])("checks the signature for Meta credentials %s", async (_, storedData) => {
    expect(await receiveWebhook({ storedData })).toEqual(refusedSignature);
    expect(
      await receiveWebhook({ storedData, headers: sign("other") }),
    ).toEqual(refusedSignature);
    expect(
      await receiveWebhook({ storedData, headers: sign("secret") }),
    ).toEqual(answered);
  });

  it("checks the secret header for 360dialog credentials", async () => {
    const storedData = { ...dialog360, webhookSecret: "secret" };

    expect(await receiveWebhook({ storedData })).toEqual(refusedSecret);
    expect(
      await receiveWebhook({
        storedData,
        headers: { [dialog360WebhookSecretHeaderName]: "other" },
      }),
    ).toEqual(refusedSecret);
    expect(
      await receiveWebhook({
        storedData,
        headers: { [dialog360WebhookSecretHeaderName]: "secret" },
      }),
    ).toEqual(answered);
  });

  it.each([
    ["Meta", meta],
    ["360dialog", dialog360],
  ])(
    "keeps answering for %s credentials saved before the secret was mandatory",
    async (_, storedData) => {
      expect(await receiveWebhook({ storedData })).toEqual(answered);
    },
  );

  it.each([
    ["Meta", { ...meta, phoneNumberId: "456" }],
    [
      "Meta with a provider",
      { ...meta, provider: "meta", phoneNumberId: "456" },
    ],
    ["360dialog", { ...dialog360, dialogPhoneNumberId: "456" }],
  ])(
    "ignores a message for a number other than the one of %s credentials",
    async (_, storedData) => {
      expect(await receiveWebhook({ storedData })).toEqual({
        ...answered,
        startedSessions: [],
      });
    },
  );

  it("answers a message for the saved number of 360dialog credentials", async () => {
    expect(
      await receiveWebhook({
        storedData: { ...dialog360, dialogPhoneNumberId: "123" },
      }),
    ).toEqual(answered);
  });

  it("answers 200 to a verified sender whose payload is unknown", async () => {
    const body = JSON.stringify({ object: "unknown" });

    expect(
      await receiveWebhook({
        storedData: { ...meta, appSecret: "secret" },
        headers: sign("secret", body),
        body,
      }),
    ).toEqual({ ...answered, startedSessions: [] });
  });
});
