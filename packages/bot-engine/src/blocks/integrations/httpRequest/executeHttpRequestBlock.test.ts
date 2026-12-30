import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { HttpMethod } from "@typebot.io/blocks-integrations/httpRequest/constants";
import { httpBlockSchemas } from "@typebot.io/blocks-integrations/httpRequest/schema";
import {
  type SessionState,
  sessionStateSchema,
} from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { TimeoutError } from "ky";
import { ProxyAgent } from "undici";

const proxyUrl = "http://proxy-user:proxy-password@93.184.216.35:8080";

mock.module("@typebot.io/prisma", () => ({
  default: {
    webhook: {
      findUnique: mock(),
    },
    credentials: {
      findUnique: async () => ({
        type: "http proxy",
        data: "encrypted",
        iv: "iv",
        workspaceId: "workspace",
      }),
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ url: proxyUrl }),
}));

const { executeHttpRequest, executeHttpRequestBlock, webhookErrorDescription } =
  await import("./executeHttpRequestBlock");
const { filterPotentiallySensitiveLogs } = await import(
  "../../../logs/filterPotentiallySensitiveLogs"
);

const headerSecret = "header-secret-value";
const basicAuthUsername = "basic-auth-user";
const basicAuthPassword = "basic-auth-password";
const webhookUrl = "https://93.184.216.34/webhook";
const originalFetch = globalThis.fetch;

describe("executeHttpRequest", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("keeps headers and basic auth credentials out of timeout logs", async () => {
    replaceFetchWithError(new TimeoutError(new Request(webhookUrl)));

    const result = await executeHttpRequest(buildHttpRequest());

    expect(result.response.statusCode).toBe(408);
    assertWebhookErrorLogIsSafe(result.logs);
  });

  it("keeps headers and basic auth credentials out of generic failure logs", async () => {
    replaceFetchWithError(new Error("Network request failed"));
    const consoleErrorSpy = spyOn(console, "error").mockImplementation(
      () => undefined,
    );

    try {
      const result = await executeHttpRequest(buildHttpRequest());

      expect(result.response.statusCode).toBe(500);
      assertWebhookErrorLogIsSafe(result.logs);
      expect(consoleErrorSpy).not.toHaveBeenCalled();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

describe("executeHttpRequestBlock with proxy credentials", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("only gives the client the request it has to execute", async () => {
    const { clientSideActions } = await executeHttpRequestBlock(
      buildProxiedBlock({ isExecutedOnClient: true }),
      { state: buildState(), sessionStore: new SessionStore() },
    );

    expect(clientSideActions).toMatchObject([
      {
        type: "httpRequestToExecute",
        expectsDedicatedReply: true,
        httpRequestToExecute: {
          url: webhookUrl,
          method: HttpMethod.POST,
          headers: { "X-Source": "bot" },
          body: { event: "test" },
        },
      },
    ]);
    expect(JSON.stringify(clientSideActions)).not.toContain("proxy");
  });

  it.each([
    {
      executedBy: "the server",
      isExecutedOnClient: false,
      whatsApp: undefined,
    },
    {
      executedBy: "the server because WhatsApp has no client",
      isExecutedOnClient: true,
      whatsApp: { contact: { name: "John", phoneNumber: "+33600000000" } },
    },
  ])("goes through the proxy when executed by $executedBy", async ({
    isExecutedOnClient,
    whatsApp,
  }) => {
    let dispatcher: unknown;
    globalThis.fetch = Object.assign(
      async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        dispatcher = init && "dispatcher" in init ? init.dispatcher : undefined;
        return new Response("{}");
      },
      { preconnect: originalFetch.preconnect },
    );

    const { clientSideActions, logs } = await executeHttpRequestBlock(
      buildProxiedBlock({ isExecutedOnClient }),
      { state: buildState(whatsApp), sessionStore: new SessionStore() },
    );

    expect(clientSideActions).toBeUndefined();
    expect(logs?.at(0)?.status).toBe("success");
    expect(dispatcher).toBeInstanceOf(ProxyAgent);
  });
});

const buildProxiedBlock = ({
  isExecutedOnClient,
}: {
  isExecutedOnClient: boolean;
}) =>
  httpBlockSchemas.v6.parse({
    id: "http-request",
    type: "Webhook",
    options: {
      isExecutedOnClient,
      isCustomBody: true,
      proxyCredentialsId: "proxy-credentials",
      webhook: {
        url: webhookUrl,
        method: HttpMethod.POST,
        headers: [{ id: "source", key: "X-Source", value: "bot" }],
        body: '{"event":"test"}',
      },
    },
  });

const buildState = (whatsApp?: SessionState["whatsApp"]) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    typebotsQueue: [
      {
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [],
        },
      },
    ],
    whatsApp,
  });

const buildHttpRequest = () => ({
  url: webhookUrl,
  method: HttpMethod.POST,
  headers: {
    Authorization: `Bearer ${headerSecret}`,
    "X-Webhook-Secret": headerSecret,
  },
  basicAuth: {
    username: basicAuthUsername,
    password: basicAuthPassword,
  },
  body: { event: "test" },
  isJson: true,
});

const assertWebhookErrorLogIsSafe = (
  logs: Awaited<ReturnType<typeof executeHttpRequest>>["logs"],
) => {
  const log = logs?.at(0);
  if (!log?.details) throw new Error("Expected webhook error log details");

  expect(log.description).toBe(webhookErrorDescription);
  expect(filterPotentiallySensitiveLogs(log)).toBe(false);
  expect(log.details).toContain(webhookUrl);
  expect(log.details).not.toContain('"headers"');
  expect(log.details).not.toContain('"username"');
  expect(log.details).not.toContain('"password"');
  expect(log.details).not.toContain(headerSecret);
  expect(log.details).not.toContain(basicAuthUsername);
  expect(log.details).not.toContain(basicAuthPassword);
};

const replaceFetchWithError = (error: unknown) => {
  globalThis.fetch = Object.assign(
    async () => {
      throw error;
    },
    { preconnect: originalFetch.preconnect },
  );
};
