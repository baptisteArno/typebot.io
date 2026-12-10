import * as Sentry from "@sentry/nextjs";
import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { HTTPError } from "ky";
import { z } from "zod";

type Props = {
  messageId: string;
  credentials: WhatsAppCredentials["data"];
};

const SENTRY_CONTEXT = "whatsapp-typing-indicator";

/**
 * Marks the message as read and shows "typing..." to the contact.
 * Never rejects: the indicator is cosmetic, so a failure is only reported.
 */
export const sendWhatsAppTypingIndicator = async ({
  messageId,
  credentials,
}: Props) => {
  // 360dialog support not implemented yet
  if (credentials.provider === "360dialog") return;

  try {
    await ky.post(
      `${env.WHATSAPP_CLOUD_API_URL}/v21.0/${credentials.phoneNumberId}/messages`,
      {
        headers: {
          Authorization: `Bearer ${credentials.systemUserAccessToken}`,
        },
        json: {
          messaging_product: "whatsapp",
          status: "read",
          message_id: messageId,
          typing_indicator: {
            type: "text",
          },
        },
        timeout: 5_000,
      },
    );
  } catch (err) {
    await reportTypingIndicatorFailure({
      err,
      messageId,
      phoneNumberId: credentials.phoneNumberId,
    });
  }
};

const reportTypingIndicatorFailure = async ({
  err,
  messageId,
  phoneNumberId,
}: {
  err: unknown;
  messageId: string;
  phoneNumberId: string;
}) => {
  const parsedError = await parseUnknownError({ err });
  const metaError = parseMetaGraphError(parsedError.details);
  const httpStatusCode =
    err instanceof HTTPError ? err.response.status : undefined;
  const errorName = err instanceof Error ? err.name : "UnknownError";
  Sentry.captureMessage(
    `WhatsApp typing indicator failed: ${
      metaError
        ? `${metaError.code} ${metaError.message}`
        : parsedError.description
    }`,
    {
      level: "warning",
      // One issue per Meta error code instead of one bucket for every 400.
      fingerprint: [
        SENTRY_CONTEXT,
        String(metaError?.code ?? httpStatusCode ?? errorName),
      ],
      tags: {
        context: SENTRY_CONTEXT,
        "meta.error_code": metaError?.code,
        "http.status_code": httpStatusCode,
      },
      contexts: metaError
        ? {
            metaError: {
              code: metaError.code,
              subcode: metaError.error_subcode,
              type: metaError.type,
              message: metaError.message,
              details: metaError.error_data?.details,
              fbtraceId: metaError.fbtrace_id,
            },
          }
        : undefined,
      extra: {
        messageId,
        phoneNumberId,
        responseBody: metaError ? undefined : parsedError.details,
      },
    },
  );
};

const metaGraphErrorResponseSchema = z.object({
  error: z.object({
    code: z.number(),
    message: z.string(),
    type: z.string().optional(),
    error_subcode: z.number().optional(),
    error_data: z.object({ details: z.string().optional() }).optional(),
    fbtrace_id: z.string().optional(),
  }),
});

const parseMetaGraphError = (responseBody: string | undefined) => {
  if (!responseBody) return;
  try {
    const parsedResponse = metaGraphErrorResponseSchema.safeParse(
      JSON.parse(responseBody),
    );
    return parsedResponse.success ? parsedResponse.data.error : undefined;
  } catch {
    return;
  }
};
