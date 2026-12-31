import { ORPCError } from "@orpc/server";
import gentleRateLimiter from "@typebot.io/auth/lib/gentleRateLimiter";
import { sendWorkspaceMemberInvitationEmail } from "@typebot.io/emails/transactional/WorkspaceMemberInvitationEmail";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { assertSeatAvailable } from "../helpers/assertSeatAvailable";

export const createWorkspaceInvitationInputSchema = z.object({
  workspaceId: z.string(),
  email: z.string().email(),
  type: z.nativeEnum(WorkspaceRole),
});

export const handleCreateWorkspaceInvitation = async ({
  input: { workspaceId, email, type },
  context: { user },
}: {
  input: z.infer<typeof createWorkspaceInvitationInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  if (gentleRateLimiter) {
    const { success } = await gentleRateLimiter.limit(user.id);
    if (!success) throw new ORPCError("TOO_MANY_REQUESTS");
  }

  const existingUser = await prisma.user.findUnique({ where: { email } });
  const { workspace, createdMemberOrInvitation } = await prisma.$transaction(
    async (transaction) => {
      await lockWorkspace(transaction, workspaceId);
      const workspace = await transaction.workspace.findFirst({
        where: {
          id: workspaceId,
          members: { some: { userId: user.id, role: WorkspaceRole.ADMIN } },
        },
      });
      if (!workspace)
        throw new ORPCError("FORBIDDEN", {
          message:
            "You don't have permission to invite members to this workspace",
        });

      await assertSeatAvailable(transaction, workspace);

      if (existingUser) {
        await transaction.memberInWorkspace.create({
          data: {
            role: type,
            workspaceId,
            userId: existingUser.id,
          },
        });
        // Shares left by an earlier membership must not come back with it.
        await transaction.collaboratorsOnTypebots.deleteMany({
          where: { userId: existingUser.id, typebot: { workspaceId } },
        });

        return {
          workspace,
          createdMemberOrInvitation: {
            member: {
              userId: existingUser.id,
              name: existingUser.name,
              email: existingUser.email,
              role: type,
              workspaceId,
            },
          },
        };
      }

      return {
        workspace,
        createdMemberOrInvitation: {
          invitation: await transaction.workspaceInvitation.create({
            data: { email, type, workspaceId },
          }),
        },
      };
    },
  );

  await sendWorkspaceMemberInvitationEmail({
    workspaceName: workspace.name,
    guestEmail: email,
    url: `${env.NEXTAUTH_URL}/typebots?redirectPath=${encodeURIComponent(`/w/${workspace.id}/typebots`)}`,
    hostEmail: user.email ?? "",
  });

  return createdMemberOrInvitation;
};
