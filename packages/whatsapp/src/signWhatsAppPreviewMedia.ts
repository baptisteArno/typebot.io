import { createHmac } from "node:crypto";
import { env } from "@typebot.io/env";

// Proves a preview media ID came from a WhatsApp webhook received by Typebot, so the
// preview media endpoint never queries Graph with the system token for caller-chosen IDs.
export const signWhatsAppPreviewMedia = ({
  typebotId,
  mediaId,
}: {
  typebotId: string;
  mediaId: string;
}) =>
  createHmac("sha256", env.ENCRYPTION_SECRET)
    .update(`whatsapp-preview-media:${typebotId}:${mediaId}`)
    .digest("base64url");
