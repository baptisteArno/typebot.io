export const WEBHOOK_SUCCESS_MESSAGE = "Message received" as const;
export const WHATSAPP_SESSION_ID_PREFIX = "wa-" as const;

export const dialog360BaseUrl = "https://waba-v2.360dialog.io";
export const dialog360AuthHeaderName = "D360-API-KEY";
export const dialog360WebhookSecretHeaderName = "x-typebot-webhook-secret";
export const whatsAppMediaIdPattern = /^\d+$/;
// Media URLs built by convertWhatsAppMessageToTypebotMessage: `<media ID>[.<extension>]`.
export const whatsAppMediaFileNamePattern = /^\d+(\.[A-Za-z0-9]+)?$/;
