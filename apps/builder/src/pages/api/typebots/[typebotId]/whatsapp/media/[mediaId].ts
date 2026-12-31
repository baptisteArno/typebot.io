import { decrypt } from "@typebot.io/credentials/decrypt";
import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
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
            credentials: {
              where: {
                type: "whatsApp",
              },
            },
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
    const credentialsId = typebot.whatsAppCredentialsId;

    const credentials = typebot.workspace.credentials.find(
      (credential) => credential.id === credentialsId,
    );

    if (!credentials) return notFound(res, "Credentials not found");

    const credentialsData = (await decrypt(
      credentials.data,
      credentials.iv,
    )) as WhatsAppCredentials["data"];

    const { file, mimeType } = await downloadMedia({
      mediaId,
      credentials: credentialsData,
    });

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");

    return res.send(file);
  }
  return methodNotAllowed(res);
};

export default handler;
