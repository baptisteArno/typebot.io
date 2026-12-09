import { ORPCError } from "@orpc/server";
import { downloadMedia } from "@typebot.io/whatsapp/downloadMedia";
import {
  InvalidWhatsAppMediaIdError,
  InvalidWhatsAppMediaResponseError,
  WhatsAppMediaNotFoundError,
} from "@typebot.io/whatsapp/whatsAppMediaErrors";

export const downloadMediaOrThrowORPCError = async (
  props: Parameters<typeof downloadMedia>[0],
) => {
  try {
    return await downloadMedia(props);
  } catch (error) {
    if (error instanceof InvalidWhatsAppMediaIdError)
      throw new ORPCError("BAD_REQUEST", { message: "Invalid media ID" });
    if (
      error instanceof WhatsAppMediaNotFoundError ||
      error instanceof InvalidWhatsAppMediaResponseError
    )
      throw new ORPCError("NOT_FOUND", { message: "Media not found" });
    throw error;
  }
};
