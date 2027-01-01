import { getSeatsLimit } from "@typebot.io/billing/helpers/getSeatsLimit";
import { sendWorkspaceMemberInvitationEmail } from "@typebot.io/emails/transactional/WorkspaceMemberInvitationEmail";
import { env } from "@typebot.io/env";
import {
  forbidden,
  methodNotAllowed,
  notAuthenticated,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { Prisma } from "@typebot.io/prisma/types";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const user = await getAuthenticatedUser(req, res);
  if (!user) return notAuthenticated(res);
  if (req.method === "POST") {
    const data = req.body as Omit<
      Prisma.WorkspaceInvitation,
      "id" | "createdAt"
    >;
    const existingUser = await prisma.user.findUnique({
      where: { email: data.email },
    });
    const isAdministratedByUser = {
      id: data.workspaceId,
      members: { some: { userId: user.id, role: WorkspaceRole.ADMIN } },
    };
    const workspace = await prisma.workspace.findFirst({
      where: isAdministratedByUser,
    });
    if (!workspace) return forbidden(res);

    const [existingMembersCount, existingInvitationsCount] =
      await prisma.$transaction([
        prisma.memberInWorkspace.count({
          where: {
            workspaceId: workspace.id,
            role: { not: WorkspaceRole.GUEST },
          },
        }),
        prisma.workspaceInvitation.count({
          where: { workspaceId: workspace.id },
        }),
      ]);
    const seatsLimit = getSeatsLimit(workspace);
    if (
      seatsLimit !== "inf" &&
      seatsLimit <= existingMembersCount + existingInvitationsCount
    )
      return res.status(400).send("Seats limit reached");
    const createdMemberOrInvitation = await prisma.$transaction(
      async (transaction) => {
        await lockWorkspace(transaction, workspace.id);
        const administratedWorkspace = await transaction.workspace.findFirst({
          where: isAdministratedByUser,
          select: { id: true },
        });
        if (!administratedWorkspace) return;
        if (!existingUser)
          return {
            invitation: await transaction.workspaceInvitation.create({ data }),
          };
        await transaction.memberInWorkspace.create({
          data: {
            role: data.type,
            workspaceId: data.workspaceId,
            userId: existingUser.id,
          },
        });
        // Shares left by an earlier membership must not come back with it.
        await transaction.collaboratorsOnTypebots.deleteMany({
          where: {
            userId: existingUser.id,
            typebot: { workspaceId: workspace.id },
          },
        });
        return {
          member: {
            userId: existingUser.id,
            name: existingUser.name,
            email: existingUser.email,
            role: data.type,
            workspaceId: data.workspaceId,
          },
        };
      },
    );
    if (!createdMemberOrInvitation) return forbidden(res);
    if (!env.NEXT_PUBLIC_E2E_TEST)
      await sendWorkspaceMemberInvitationEmail({
        workspaceName: workspace.name,
        guestEmail: data.email,
        url: `${env.NEXTAUTH_URL}/typebots?workspaceId=${workspace.id}`,
        hostEmail: user.email ?? "",
      });
    return res.send(createdMemberOrInvitation);
  }
  methodNotAllowed(res);
};

export default handler;
