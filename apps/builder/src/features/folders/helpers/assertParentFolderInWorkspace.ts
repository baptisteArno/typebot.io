import { ORPCError } from "@orpc/server";
import prisma from "@typebot.io/prisma";

export const assertParentFolderInWorkspace = async ({
  parentFolderId,
  workspaceId,
}: {
  parentFolderId: string | null | undefined;
  workspaceId: string;
}) => {
  if (parentFolderId === null || parentFolderId === undefined) return;
  const parentFolder = await prisma.dashboardFolder.findUnique({
    where: { id: parentFolderId, workspaceId },
    select: { id: true },
  });
  if (!parentFolder)
    throw new ORPCError("NOT_FOUND", { message: "Parent folder not found" });
};
