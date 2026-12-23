import { ORPCError } from "@orpc/server";
import { startFromSchema } from "@typebot.io/chat-api/schemas";
import { env } from "@typebot.io/env";
import { createToastORPCError } from "@typebot.io/lib/createToastORPCError";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { canUserReadTypebot } from "../canUserReadTypebot";
import { getMetaDisplayPhoneNumber } from "../getMetaDisplayPhoneNumber";
import { createWhatsAppPreviewStartMessage } from "../whatsAppPreviewStartCode";

export const startWhatsAppPreviewInputSchema = z.object({
  to: z
    .string()
    .optional()
    .describe(
      "No longer supported: the preview starts on the phone that sends the message prefilled in `startUrl`.",
    ),
  typebotId: z.string(),
  startFrom: startFromSchema.optional(),
});

export const startWhatsAppPreviewOutputSchema = z.object({
  startUrl: z
    .string()
    .describe(
      "Opens WhatsApp with a prefilled message. The preview starts on the phone that sends it. Valid for 24 hours; sending the message again restarts the preview.",
    ),
});

export const handleStartWhatsAppPreview = async ({
  input: { to, typebotId, startFrom },
  context: { user },
}: {
  input: z.infer<typeof startWhatsAppPreviewInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  if (!env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID || !env.META_SYSTEM_USER_TOKEN)
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Missing WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID or META_SYSTEM_USER_TOKEN env variables",
    });

  if (to !== undefined)
    throw new ORPCError("BAD_REQUEST", {
      message:
        "WhatsApp previews now start from your phone. Reload the page and start the chat again. With the API, remove `to` and open the returned `startUrl`.",
    });

  if (!(await canUserReadTypebot(typebotId, user)))
    throw new ORPCError("NOT_FOUND", { message: "Typebot not found" });

  const previewPhoneNumber = await getMetaDisplayPhoneNumber({
    phoneNumberId: env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID,
    systemUserAccessToken: env.META_SYSTEM_USER_TOKEN,
  }).catch(async (error) => {
    throw await createToastORPCError(error);
  });

  const startMessage = await createWhatsAppPreviewStartMessage({
    userId: user.id,
    typebotId,
    startFrom,
  });

  return {
    startUrl: `https://wa.me/${previewPhoneNumber.replace(/\D/g, "")}?text=${encodeURIComponent(startMessage)}`,
  };
};
