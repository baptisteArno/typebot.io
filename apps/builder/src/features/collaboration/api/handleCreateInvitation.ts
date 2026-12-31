import { ORPCError } from "@orpc/server";
import dailyGuestInvitationRateLimiter from "@typebot.io/auth/lib/dailyGuestInvitationRateLimiter";
import gentleRateLimiter from "@typebot.io/auth/lib/gentleRateLimiter";
import { sendGuestInvitationEmail } from "@typebot.io/emails/transactional/GuestInvitationEmail";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import {
  canEditGuests,
  isUniqueConstraintError,
} from "@/helpers/databaseRules";

export const createInvitationInputSchema = z.object({
  typebotId: z.string(),
  email: z.string().email(),
  type: z.nativeEnum(CollaborationType),
});

export const handleCreateInvitation = async ({
  input: { typebotId, email, type },
  context: { user },
}: {
  input: z.infer<typeof createInvitationInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  if (gentleRateLimiter) {
    const { success } = await gentleRateLimiter.limit(user.id);
    if (!success) throw new ORPCError("TOO_MANY_REQUESTS");
  }
  const typebot = await prisma.typebot.findFirst({
    where: canEditGuests(user, typebotId),
    include: {
      workspace: { select: { isSuspended: true, name: true } },
    },
  });

  if (!typebot || !typebot.workspaceId || typebot.workspace.isSuspended)
    throw new ORPCError("FORBIDDEN", {
      message:
        "You don't have permission to invite collaborators to this typebot",
    });

  if (dailyGuestInvitationRateLimiter) {
    const { success } = await dailyGuestInvitationRateLimiter.limit(
      typebot.workspaceId,
    );
    if (!success)
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message: "Daily guest invitation limit reached",
      });
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { id: true },
  });

  const { workspaceId } = typebot;
  await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const typebotWithEditableGuests = await tx.typebot.findFirst({
      where: {
        AND: [
          canEditGuests(user, typebotId),
          { workspaceId, workspace: { isSuspended: false } },
        ],
      },
      select: { id: true },
    });
    if (!typebotWithEditableGuests)
      throw new ORPCError("FORBIDDEN", {
        message:
          "You don't have permission to invite collaborators to this typebot",
      });

    if (existingUser) {
      const { count: joinedMembersCount } =
        await tx.memberInWorkspace.createMany({
          data: [
            { role: WorkspaceRole.GUEST, userId: existingUser.id, workspaceId },
          ],
          skipDuplicates: true,
        });
      // Shares left by an earlier membership must not come back with it.
      if (joinedMembersCount)
        await tx.collaboratorsOnTypebots.deleteMany({
          where: { userId: existingUser.id, typebot: { workspaceId } },
        });
      try {
        await tx.collaboratorsOnTypebots.create({
          data: {
            type,
            typebotId,
            userId: existingUser.id,
          },
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ORPCError("BAD_REQUEST", {
            message: "User already has access to this typebot.",
          });
        }
        throw error;
      }
    } else {
      await tx.invitation.create({
        data: { email: email.toLowerCase().trim(), type, typebotId },
      });
    }
  });

  await sendGuestInvitationEmail({
    hostEmail: user.email ?? "",
    url: `${env.NEXTAUTH_URL}/typebots?workspaceId=${typebot.workspaceId}`,
    guestEmail: email.toLowerCase(),
    typebotName: typebot.name,
    workspaceName: typebot.workspace?.name ?? "",
  });

  return { message: "success" };
};
