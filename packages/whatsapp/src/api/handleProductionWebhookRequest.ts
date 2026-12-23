import { ORPCError } from "@orpc/server";
import * as Sentry from "@sentry/nextjs";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import { storedWhatsAppCredentialsDataSchema } from "@typebot.io/credentials/schemas";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { isDefined } from "@typebot.io/lib/utils";
import { after } from "next/server";
import { z } from "zod";
import {
  dialog360WebhookSecretHeaderName,
  WEBHOOK_SUCCESS_MESSAGE,
} from "../constants";
import { extractErrorsFromEntry } from "../extractErrorsFromEntry";
import { forwardWhatsAppWebhooks } from "../forwardWhatsAppWebhooks";
import { getWhatsAppProductionSessionId } from "../getWhatsAppProductionSessionId";
import { groupIncomingWebhookEntriesPerUser } from "../groupIncomingWebhookEntriesPerUser";
import { resumeWhatsAppFlow } from "../resumeWhatsAppFlow";
import { whatsAppWebhookRequestBodySchema } from "../schemas";
import { verifyWhatsAppWebhookSecret } from "../verifyWhatsAppWebhookSecret";
import { verifyWhatsAppWebhookSignature } from "../verifyWhatsAppWebhookSignature";
import { WhatsAppError } from "../WhatsAppError";

export const productionWebhookRequestInputSchema = z.object({
  params: z.object({
    workspaceId: z.string(),
    credentialsId: z.string(),
  }),
  headers: z.object({
    [dialog360WebhookSecretHeaderName]: z.string().optional(),
    "x-hub-signature-256": z.string().optional(),
  }),
  body: z.string(),
});

export const handleProductionWebhookRequest = async ({
  input: {
    params: { workspaceId, credentialsId },
    headers,
    body,
  },
}: {
  input: z.infer<typeof productionWebhookRequestInputSchema>;
}) => {
  const credentialsData = await getWhatsAppCredentialsData({
    credentialsId,
    workspaceId,
  });

  // Connections saved before the secret became mandatory stay accepted until
  // their owner adds one.
  if (credentialsData.provider === "360dialog") {
    if (
      credentialsData.webhookSecret &&
      !verifyWhatsAppWebhookSecret({
        expectedSecret: credentialsData.webhookSecret,
        receivedSecret: headers[dialog360WebhookSecretHeaderName],
      })
    )
      throw new ORPCError("UNAUTHORIZED", {
        message: "Invalid WhatsApp webhook secret",
      });
  } else if (
    credentialsData.appSecret &&
    !verifyWhatsAppWebhookSignature({
      appSecret: credentialsData.appSecret,
      rawBody: body,
      signature: headers["x-hub-signature-256"],
    })
  )
    throw new ORPCError("UNAUTHORIZED", {
      message: "Invalid WhatsApp webhook signature",
    });

  const { entry, rawPayload } = parseWebhookBody(body);

  if (!entry) return WEBHOOK_SUCCESS_MESSAGE;

  const errors = extractErrorsFromEntry(entry);

  if (errors.length > 0) {
    console.warn("Incoming WhatsApp errors", errors);
  }

  const incomingMessagesDetails = groupIncomingWebhookEntriesPerUser(entry);
  // Unknown for 360dialog connections whose API key was never replaced.
  const connectionPhoneNumberId =
    credentialsData.provider === "360dialog"
      ? credentialsData.dialogPhoneNumberId
      : credentialsData.phoneNumberId;

  // Allows us to process the event in the background and return the response right away
  // because WhatsApp expects a response in less than 3 seconds
  after(async () => {
    const [forwardingResult, resumingResult] = await Promise.allSettled([
      forwardWhatsAppWebhooks({
        entry,
        rawPayload,
        workspaceId,
        credentialsId,
      }),
      (async () => {
        for (const [
          phoneNumberId,
          fromMap,
        ] of incomingMessagesDetails.entries()) {
          if (
            isDefined(connectionPhoneNumberId) &&
            phoneNumberId !== connectionPhoneNumberId
          ) {
            console.log(
              "Phone number ID is not the connection phone number ID",
            );
            continue;
          }
          for (const [from, parsedEntries] of fromMap.entries()) {
            try {
              await resumeWhatsAppFlow({
                receivedMessages: parsedEntries.map(
                  (parsedEntry) => parsedEntry.receivedMessages,
                ),
                sessionId: await getWhatsAppProductionSessionId({
                  workspaceId,
                  credentialsId,
                  phoneNumberId,
                  from,
                }),
                credentialsId,
                credentialsData,
                workspaceId,
                contact: {
                  name: parsedEntries[0].contactName,
                  phoneNumber: parsedEntries[0].contactPhoneNumber,
                },
                referral: parsedEntries[0].referral,
              });
            } catch (err) {
              if (err instanceof WhatsAppError) {
                console.log("Known WA error", err.message, err.details);
              } else {
                console.log("Sending unknown error to Sentry");
                const parsedError = await parseUnknownError({ err });
                console.log(parsedError);
                const details = safeJsonParse(parsedError.details);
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
            }
          }
        }
      })(),
    ]);

    if (forwardingResult.status === "rejected") {
      Sentry.captureException(forwardingResult.reason);
    }
    if (resumingResult.status === "rejected") {
      Sentry.captureException(resumingResult.reason);
    }
  });

  return WEBHOOK_SUCCESS_MESSAGE;
};

const getWhatsAppCredentialsData = async ({
  credentialsId,
  workspaceId,
}: {
  credentialsId: string;
  workspaceId: string;
}) => {
  const credentials = await getCredentials(credentialsId, workspaceId);
  if (credentials?.type !== "whatsApp")
    throw new ORPCError("NOT_FOUND", {
      message: "WhatsApp credentials not found",
    });

  return storedWhatsAppCredentialsDataSchema.parse(
    await decrypt(credentials.data, credentials.iv),
  );
};

const parseWebhookBody = (body: string) => {
  try {
    const rawPayload = z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(body));
    const { entry } = whatsAppWebhookRequestBodySchema.parse(rawPayload);
    return { entry, rawPayload };
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Invalid WhatsApp webhook payload",
    });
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
