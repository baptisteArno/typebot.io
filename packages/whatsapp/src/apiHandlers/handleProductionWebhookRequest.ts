import * as Sentry from "@sentry/nextjs";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import { storedWhatsAppCredentialsDataSchema } from "@typebot.io/credentials/schemas";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { isDefined } from "@typebot.io/lib/utils";
import { after, type NextRequest } from "next/server";
import { dialog360WebhookSecretHeaderName } from "../constants";
import { extractErrorsFromEntry } from "../extractErrorsFromEntry";
import { getWhatsAppProductionSessionId } from "../getWhatsAppProductionSessionId";
import { groupIncomingWebhookEntriesPerUser } from "../groupIncomingWebhookEntriesPerUser";
import { parseWhatsAppWebhookBody } from "../parseWhatsAppWebhookBody";
import { resumeWhatsAppFlow } from "../resumeWhatsAppFlow";
import { verifyWhatsAppWebhookSecret } from "../verifyWhatsAppWebhookSecret";
import { verifyWhatsAppWebhookSignature } from "../verifyWhatsAppWebhookSignature";
import { WhatsAppError } from "../WhatsAppError";

export const handleProductionWebhookRequest = async (
  request: NextRequest,
  params: { workspaceId: string; credentialsId: string },
): Promise<Response> => {
  const credentials = await getCredentials(
    params.credentialsId,
    params.workspaceId,
  );
  if (credentials?.type !== "whatsApp")
    return new Response("WhatsApp credentials not found", { status: 404 });

  const credentialsData = storedWhatsAppCredentialsDataSchema.parse(
    await decrypt(credentials.data, credentials.iv),
  );
  const rawBody = await request.text();

  // Connections saved before the secret became mandatory stay accepted until
  // their owner adds one.
  if (credentialsData.provider === "360dialog") {
    if (
      credentialsData.webhookSecret &&
      !verifyWhatsAppWebhookSecret({
        expectedSecret: credentialsData.webhookSecret,
        receivedSecret:
          request.headers.get(dialog360WebhookSecretHeaderName) ?? undefined,
      })
    )
      return new Response("Invalid WhatsApp webhook secret", { status: 401 });
  } else if (
    credentialsData.appSecret &&
    !verifyWhatsAppWebhookSignature({
      appSecret: credentialsData.appSecret,
      rawBody,
      signature: request.headers.get("x-hub-signature-256") ?? undefined,
    })
  )
    return new Response("Invalid WhatsApp webhook signature", { status: 401 });

  // Past this point, we always return a 200 response to avoid WhatsApp retrying the request
  const response = new Response("Message received", { status: 200 });

  const entry = parseWhatsAppWebhookBody(rawBody);

  if (!entry) return response;

  const errors = extractErrorsFromEntry(entry);

  if (errors.length > 0) {
    console.warn("Incoming WhatsApp errors", errors);
    Sentry.captureMessage("Incoming WhatsApp errors", {
      extra: {
        errors,
      },
    });
  }

  const incomingMessagesDetails = groupIncomingWebhookEntriesPerUser(entry);
  if (incomingMessagesDetails.size === 0) return response;
  // Unknown for 360dialog connections whose API key was never replaced.
  const connectionPhoneNumberId =
    credentialsData.provider === "360dialog"
      ? credentialsData.dialogPhoneNumberId
      : credentialsData.phoneNumberId;

  // Allows us to process the event in the background and return the response right away
  // because WhatsApp expects a response in less than 3 seconds
  after(async () => {
    for (const [phoneNumberId, fromMap] of incomingMessagesDetails.entries()) {
      if (
        isDefined(connectionPhoneNumberId) &&
        phoneNumberId !== connectionPhoneNumberId
      ) {
        console.log("Phone number ID is not the connection phone number ID");
        continue;
      }
      for (const [from, parsedEntries] of fromMap.entries()) {
        try {
          await resumeWhatsAppFlow({
            receivedMessages: parsedEntries.map(
              (parsedEntry) => parsedEntry.receivedMessages,
            ),
            sessionId: await getWhatsAppProductionSessionId({
              workspaceId: params.workspaceId,
              credentialsId: params.credentialsId,
              phoneNumberId,
              from,
            }),
            credentialsId: params.credentialsId,
            workspaceId: params.workspaceId,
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
  });

  return response;
};

const safeJsonParse = (value: string | undefined): unknown => {
  if (!value) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};
