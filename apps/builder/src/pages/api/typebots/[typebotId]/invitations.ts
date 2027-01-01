import { sendGuestInvitationEmail } from "@typebot.io/emails/transactional/GuestInvitationEmail";
import { env } from "@typebot.io/env";
import {
  badRequest,
  forbidden,
  methodNotAllowed,
  notAuthenticated,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import { type CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";
import {
  canEditGuests,
  canReadTypebots,
  isUniqueConstraintError,
} from "@/helpers/databaseRules";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const user = await getAuthenticatedUser(req, res);
  if (!user) return notAuthenticated(res);
  const typebotId = req.query.typebotId as string | undefined;
  if (!typebotId) return badRequest(res);
  if (req.method === "GET") {
    const invitations = await prisma.invitation.findMany({
      where: { typebotId, typebot: canReadTypebots(typebotId, user) },
    });
    return res.send({
      invitations,
    });
  }
  if (req.method === "POST") {
    const typebot = await prisma.typebot.findFirst({
      where: canEditGuests(user, typebotId),
      include: { workspace: { select: { name: true } } },
    });
    if (!typebot || !typebot.workspaceId) return forbidden(res);
    const { email, type } =
      (req.body as
        | { email: string | undefined; type: CollaborationType | undefined }
        | undefined) ?? {};
    if (!email || !type) return badRequest(res);
    const existingUser = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: { id: true },
    });
    const { workspaceId } = typebot;
    try {
      const isInvited = await prisma.$transaction(async (transaction) => {
        await lockWorkspace(transaction, workspaceId);
        const typebotWithEditableGuests = await transaction.typebot.findFirst({
          where: canEditGuests(user, typebotId),
          select: { id: true },
        });
        if (!typebotWithEditableGuests) return false;
        if (!existingUser) {
          await transaction.invitation.create({
            data: { email: email.toLowerCase().trim(), type, typebotId },
          });
          return true;
        }
        const { count: joinedMembersCount } =
          await transaction.memberInWorkspace.createMany({
            data: [
              {
                role: WorkspaceRole.GUEST,
                userId: existingUser.id,
                workspaceId,
              },
            ],
            skipDuplicates: true,
          });
        // Shares left by an earlier membership must not come back with it.
        if (joinedMembersCount)
          await transaction.collaboratorsOnTypebots.deleteMany({
            where: { userId: existingUser.id, typebot: { workspaceId } },
          });
        await transaction.collaboratorsOnTypebots.create({
          data: { type, typebotId, userId: existingUser.id },
        });
        return true;
      });
      if (!isInvited) return forbidden(res);
    } catch (error) {
      if (existingUser && isUniqueConstraintError(error))
        return res.status(400).send({
          message: "User already has access to this typebot.",
        });
      throw error;
    }
    if (!env.NEXT_PUBLIC_E2E_TEST)
      await sendGuestInvitationEmail({
        hostEmail: user.email ?? "",
        url: `${env.NEXTAUTH_URL}/typebots?workspaceId=${typebot.workspaceId}`,
        guestEmail: email.toLowerCase(),
        typebotName: typebot.name,
        workspaceName: typebot.workspace?.name ?? "",
      });
    return res.send({
      message: "success",
    });
  }
  methodNotAllowed(res);
};

export default handler;
