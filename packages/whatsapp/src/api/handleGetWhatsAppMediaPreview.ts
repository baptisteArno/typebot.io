import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { verifyWhatsAppPreviewMediaSignature } from "../verifyWhatsAppPreviewMediaSignature";
import { downloadMediaOrThrowORPCError } from "./downloadMediaOrThrowORPCError";
import { whatsAppMediaFileNameSchema } from "./whatsAppMediaFileNameSchema";

export const getWhatsAppMediaPreviewInputSchema = z.object({
  typebotId: z.string(),
  mediaId: whatsAppMediaFileNameSchema,
  signature: z.string(),
});

export const handleGetWhatsAppMediaPreview = async ({
  input: { typebotId, mediaId, signature },
  context: { user },
}: {
  input: z.infer<typeof getWhatsAppMediaPreviewInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  if (!env.META_SYSTEM_USER_TOKEN)
    throw new ORPCError("BAD_REQUEST", {
      message: "Meta system user token is not set",
    });

  const mediaIdWithoutExtension = mediaId.split(".")[0];
  if (
    !verifyWhatsAppPreviewMediaSignature({
      typebotId,
      mediaId: mediaIdWithoutExtension,
      signature,
    })
  )
    throw new ORPCError("NOT_FOUND", { message: "Media not found" });

  const typebot = await prisma.typebot.findFirst({
    where: {
      id: typebotId,
    },
    select: {
      whatsAppCredentialsId: true,
      collaborators: { where: { userId: user.id }, select: { userId: true } },
      workspace: {
        select: {
          isSuspended: true,
          isPastDue: true,
          members: {
            select: {
              userId: true,
              role: true,
            },
          },
        },
      },
    },
  });

  if (!typebot || (await isReadTypebotForbidden(typebot, user)))
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  const { file, mimeType } = await downloadMediaOrThrowORPCError({
    mediaId: mediaIdWithoutExtension,
    credentials: {
      provider: "meta",
      systemUserAccessToken: env.META_SYSTEM_USER_TOKEN,
      phoneNumberId: env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID ?? "",
    },
  });

  return {
    headers: {
      "content-type": mimeType,
      "cache-control": "public, max-age=86400",
    },
    body: new Blob([new Uint8Array(file)], { type: mimeType }),
  };
};
