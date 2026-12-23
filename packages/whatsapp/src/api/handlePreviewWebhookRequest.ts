import { ORPCError } from "@orpc/server";
import * as Sentry from "@sentry/nextjs";
import { env } from "@typebot.io/env";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { after } from "next/server";
import { z } from "zod";
import { WEBHOOK_SUCCESS_MESSAGE } from "../constants";
import { extractErrorsFromEntry } from "../extractErrorsFromEntry";
import { getWhatsAppPreviewSessionId } from "../getWhatsAppPreviewSessionId";
import { groupIncomingWebhookEntriesPerUser } from "../groupIncomingWebhookEntriesPerUser";
import { resumeWhatsAppFlow } from "../resumeWhatsAppFlow";
import { whatsAppWebhookRequestBodySchema } from "../schemas";
import { sendWhatsAppMessage } from "../sendWhatsAppMessage";
import { verifyWhatsAppWebhookSignature } from "../verifyWhatsAppWebhookSignature";
import { WhatsAppError } from "../WhatsAppError";
import {
  findWhatsAppPreviewToStart,
  parseWhatsAppPreviewStartCode,
} from "../whatsAppPreviewStartCode";

export const previewWebhookRequestInputSchema = z.object({
  headers: z.object({
    "x-hub-signature-256": z.string().optional(),
  }),
  body: z.string(),
});

export const handlePreviewWebhookRequest = async ({
  input: { headers, body },
}: {
  input: z.infer<typeof previewWebhookRequestInputSchema>;
}) => {
  if (
    env.WHATSAPP_PREVIEW_APP_SECRET &&
    !verifyWhatsAppWebhookSignature({
      appSecret: env.WHATSAPP_PREVIEW_APP_SECRET,
      rawBody: body,
      signature: headers["x-hub-signature-256"],
    })
  )
    throw new ORPCError("UNAUTHORIZED", {
      message: "Invalid WhatsApp webhook signature",
    });

  const { entry } = parseWebhookBody(body);

  if (!env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID) {
    console.error("WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID is not defined");
    return WEBHOOK_SUCCESS_MESSAGE;
  }
  const errors = extractErrorsFromEntry(entry);

  if (errors.length > 0) {
    console.warn("Incoming WhatsApp errors", errors);
  }

  const incomingMessagesDetails = groupIncomingWebhookEntriesPerUser(entry);
  if (incomingMessagesDetails.size === 0) return WEBHOOK_SUCCESS_MESSAGE;

  after(async () => {
    for (const [phoneNumberId, fromMap] of incomingMessagesDetails.entries()) {
      if (phoneNumberId !== env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID) {
        console.log("Phone number ID is not the preview phone number ID");
        continue;
      }
      for (const [from, parsedEntries] of fromMap.entries()) {
        try {
          const receivedMessages = parsedEntries.map(
            (parsedEntry) => parsedEntry.receivedMessages,
          );
          const startCode = parseWhatsAppPreviewStartCode(receivedMessages);
          const previewToStart = startCode
            ? await findWhatsAppPreviewToStart(startCode)
            : undefined;
          if (startCode && !previewToStart) {
            await sendUnusableStartCodeMessage(from);
            continue;
          }
          await resumeWhatsAppFlow({
            receivedMessages,
            previewToStart,
            sessionId: getWhatsAppPreviewSessionId(from),
            contact: {
              name: parsedEntries[0].contactName,
              phoneNumber: parsedEntries[0].contactPhoneNumber,
            },
          }).catch(async (error) => {
            if (previewToStart && error instanceof ORPCError)
              await sendUnusableStartCodeMessage(from);
            throw error;
          });
        } catch (err) {
          await handleUnknownError(err);
        }
      }
    }
  });
  return WEBHOOK_SUCCESS_MESSAGE;
};

const sendUnusableStartCodeMessage = async (to: string) => {
  if (!env.META_SYSTEM_USER_TOKEN || !env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID)
    return;
  await sendWhatsAppMessage({
    to,
    message: {
      type: "text",
      text: {
        body: "This preview link no longer works. Open your bot in Typebot and start the chat again.",
      },
    },
    credentials: {
      provider: "meta",
      phoneNumberId: env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID,
      systemUserAccessToken: env.META_SYSTEM_USER_TOKEN,
    },
  });
};

const parseWebhookBody = (body: string) => {
  try {
    return whatsAppWebhookRequestBodySchema.parse(JSON.parse(body));
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Invalid WhatsApp webhook payload",
    });
  }
};

const handleUnknownError = async (err: unknown) => {
  if (err instanceof WhatsAppError) {
    console.warn(err.message, err.details);
  } else {
    console.log("Sending unkown error to Sentry");
    const details = safeJsonParse((await parseUnknownError({ err })).details);
    console.log("details", details);
    Sentry.addBreadcrumb({
      data:
        typeof details === "object" && details
          ? details
          : {
              details,
            },
    });
    Sentry.captureException(err);
  }
};

const safeJsonParse = (value: string | undefined): unknown => {
  if (!value) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};
