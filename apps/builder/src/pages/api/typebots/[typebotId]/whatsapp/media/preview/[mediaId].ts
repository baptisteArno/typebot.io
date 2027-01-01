import { env } from "@typebot.io/env";
import {
  methodNotAllowed,
  notAuthenticated,
  notFound,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import { downloadMedia } from "@typebot.io/whatsapp/downloadMedia";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "GET") {
    if (!env.META_SYSTEM_USER_TOKEN)
      return res
        .status(400)
        .json({ error: "Meta system user token is not set" });
    const user = await getAuthenticatedUser(req, res);
    if (!user) return notAuthenticated(res);

    const typebotId = req.query.typebotId as string;

    const typebot = await prisma.typebot.findFirst({
      where: {
        id: typebotId,
      },
      select: {
        whatsAppCredentialsId: true,
        collaborators: { select: { userId: true } },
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
      return notFound(res, "Typebot not found");

    const mediaIdWithExtension = req.query.mediaId as string;
    const mediaId = mediaIdWithExtension.split(".")[0];

    const { file, mimeType } = await downloadMedia({
      mediaId,
      credentials: {
        provider: "meta",
        systemUserAccessToken: env.META_SYSTEM_USER_TOKEN,
        phoneNumberId: env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID ?? "",
      },
    });

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");

    return res.send(file);
  }
  return methodNotAllowed(res);
};

export default handler;
