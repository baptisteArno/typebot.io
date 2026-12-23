import { createHmac } from "node:crypto";
import { getSigningSecret } from "@typebot.io/env/getSigningSecret";

// Session IDs give access to a session, so this one cannot be derived from the
// phone number alone.
export const getWhatsAppPreviewSessionId = (phoneNumber: string) =>
  `wa-preview-${createHmac("sha256", getSigningSecret("WHATSAPP_MEDIA_SECRET"))
    .update(`whatsapp-preview-session:${phoneNumber}`)
    .digest("hex")}`;
