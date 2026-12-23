import { ORPCError } from "@orpc/server";
import prisma from "@typebot.io/prisma";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { assertSeatAvailable } from "../helpers/assertSeatAvailable";
import { isAdminWriteWorkspaceForbidden } from "../helpers/isAdminWriteWorkspaceForbidden";
import { isReadWorkspaceFobidden } from "../helpers/isReadWorkspaceFobidden";

export const updateWorkspaceMemberInputSchema = z.object({
  workspaceId: z.string(),
  memberId: z.string(),
  role: z.nativeEnum(WorkspaceRole),
});

export const handleUpdateWorkspaceMember = async ({
  input: { workspaceId, memberId, role },
  context: { user },
}: {
  input: z.infer<typeof updateWorkspaceMemberInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const member = await prisma.$transaction(async (transaction) => {
    await lockWorkspace(transaction, workspaceId);
    const workspace = await transaction.workspace.findFirst({
      where: { id: workspaceId },
      select: {
        id: true,
        plan: true,
        customSeatsLimit: true,
        members: { select: { userId: true, role: true } },
      },
    });
    if (!workspace || isReadWorkspaceFobidden(workspace, user))
      throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });
    if (isAdminWriteWorkspaceForbidden(workspace, user))
      throw new ORPCError("FORBIDDEN", {
        message: "You are not allowed to change roles in this workspace",
      });

    const currentRole = workspace.members.find(
      (member) => member.userId === memberId,
    )?.role;
    if (!currentRole)
      throw new ORPCError("NOT_FOUND", { message: "Member not found" });

    if (currentRole === WorkspaceRole.GUEST && role !== WorkspaceRole.GUEST)
      await assertSeatAvailable(transaction, workspace);

    return transaction.memberInWorkspace.updateMany({
      where: {
        userId: memberId,
        workspace: {
          id: workspaceId,
          members: { some: { userId: user.id, role: WorkspaceRole.ADMIN } },
        },
      },
      data: { role },
    });
  });
  return { member };
};
