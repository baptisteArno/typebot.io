import {
  type WhatsAppWebhookRequestBody,
  whatsAppWebhookRequestBodySchema,
} from "./schemas";

export const parseWhatsAppWebhookBody = (
  rawBody: string,
): WhatsAppWebhookRequestBody["entry"] | undefined => {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    console.warn("Invalid JSON body");
    return;
  }
  const parsed = whatsAppWebhookRequestBodySchema.safeParse(body);
  if (!parsed.success) {
    console.warn("Unknown body schema", JSON.stringify(body, null, 2));
    return;
  }
  return parsed.data.entry;
};
