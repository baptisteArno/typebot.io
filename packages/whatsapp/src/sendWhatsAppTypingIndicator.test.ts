import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendWhatsAppTypingIndicator } from "./sendWhatsAppTypingIndicator";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  captureMessage: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureMessage: mocks.captureMessage,
  captureException: mocks.captureException,
}));

vi.mock("@typebot.io/env", () => ({
  env: { WHATSAPP_CLOUD_API_URL: "https://graph.facebook.com" },
}));

vi.mock("@typebot.io/lib/ky", async () => {
  const { default: kyOriginal } = await import("ky");
  return {
    ky: kyOriginal.create({
      fetch: (input, init) => mocks.fetch(input, init),
      retry: 0,
    }),
  };
});

const metaCredentials = {
  provider: "meta" as const,
  systemUserAccessToken: "system-user-token",
  phoneNumberId: "phone-number-id",
};

describe("sendWhatsAppTypingIndicator", () => {
  beforeEach(() => {
    mocks.fetch.mockReset();
    mocks.captureMessage.mockReset();
    mocks.captureException.mockReset();
  });

  it("marks the message as read with a typing indicator", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ success: true }));

    await sendWhatsAppTypingIndicator({
      messageId: "wamid.incoming",
      credentials: metaCredentials,
    });

    const request = mocks.fetch.mock.calls[0]?.[0];
    if (!(request instanceof Request)) throw new Error("Expected a Request");
    expect(request.url).toBe(
      "https://graph.facebook.com/v21.0/phone-number-id/messages",
    );
    expect(await request.json()).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.incoming",
      typing_indicator: { type: "text" },
    });
    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });

  it("reports Meta's error code and message as a warning", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json(
        {
          error: {
            message: "(#131009) Parameter value is not valid",
            type: "OAuthException",
            code: 131009,
            error_data: {
              messaging_product: "whatsapp",
              details: "Message ID is invalid",
            },
            fbtrace_id: "trace-id",
          },
        },
        { status: 400, statusText: "Bad Request" },
      ),
    );

    await expect(
      sendWhatsAppTypingIndicator({
        messageId: "wamid.incoming",
        credentials: metaCredentials,
      }),
    ).resolves.toBeUndefined();

    expect(mocks.captureException).not.toHaveBeenCalled();
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      "WhatsApp typing indicator failed: 131009 (#131009) Parameter value is not valid",
      expect.objectContaining({
        level: "warning",
        fingerprint: ["whatsapp-typing-indicator", "131009"],
        tags: {
          context: "whatsapp-typing-indicator",
          "meta.error_code": 131009,
          "http.status_code": 400,
        },
        contexts: {
          metaError: {
            code: 131009,
            subcode: undefined,
            type: "OAuthException",
            message: "(#131009) Parameter value is not valid",
            details: "Message ID is invalid",
            fbtraceId: "trace-id",
          },
        },
      }),
    );
  });

  it("keeps the raw body when the error isn't Meta-shaped", async () => {
    mocks.fetch.mockResolvedValue(
      new Response("upstream unavailable", {
        status: 502,
        statusText: "Bad Gateway",
      }),
    );

    await sendWhatsAppTypingIndicator({
      messageId: "wamid.incoming",
      credentials: metaCredentials,
    });

    expect(mocks.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining("502 Bad Gateway"),
      expect.objectContaining({
        level: "warning",
        fingerprint: ["whatsapp-typing-indicator", "502"],
        extra: expect.objectContaining({
          responseBody: "upstream unavailable",
        }),
      }),
    );
  });

  it("still reports the status when the error body can't be read", async () => {
    mocks.fetch.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error("connection reset"));
          },
        }),
        { status: 400, statusText: "Bad Request" },
      ),
    );

    await sendWhatsAppTypingIndicator({
      messageId: "wamid.incoming",
      credentials: metaCredentials,
    });

    expect(mocks.captureException).not.toHaveBeenCalled();
    expect(mocks.captureMessage).toHaveBeenCalledTimes(1);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining("400 Bad Request"),
      expect.objectContaining({
        level: "warning",
        fingerprint: ["whatsapp-typing-indicator", "400"],
      }),
    );
  });

  it("reports network failures without rejecting", async () => {
    mocks.fetch.mockRejectedValue(new TypeError("fetch failed"));

    await expect(
      sendWhatsAppTypingIndicator({
        messageId: "wamid.incoming",
        credentials: metaCredentials,
      }),
    ).resolves.toBeUndefined();

    expect(mocks.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining("fetch failed"),
      expect.objectContaining({
        level: "warning",
        fingerprint: ["whatsapp-typing-indicator", "TypeError"],
      }),
    );
  });

  it("sends nothing through 360dialog", async () => {
    await sendWhatsAppTypingIndicator({
      messageId: "wamid.incoming",
      credentials: { provider: "360dialog", apiKey: "api-key" },
    });

    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
