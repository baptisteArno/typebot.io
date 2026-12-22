import { ORPCError } from "@orpc/server";
import { parseUploadPathSegment } from "@typebot.io/lib/s3/createUploadFilePath";
import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";

export const getResultFilePrefix = async (
  user: { id: string; email: string | null },
  typebotId: string,
  resultId: string,
  fileName: string,
  blockId?: string,
) => {
  try {
    // Older uploads kept the respondent's original filename.
    if (
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      fileName.includes("/") ||
      fileName.includes("\\") ||
      [...fileName].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    )
      throw new Error();
    for (const segment of [
      typebotId,
      resultId,
      ...(blockId === undefined ? [] : [blockId]),
    ])
      if (parseUploadPathSegment(segment) !== segment) throw new Error();
  } catch {
    throw new ORPCError("NOT_FOUND", { message: "File not found" });
  }
  const typebot = await prisma.typebot.findFirst({
    where: {
      id: typebotId,
      isArchived: false,
    },
    select: {
      id: true,
      results: {
        where: {
          id: resultId,
          OR: [{ isArchived: false }, { isArchived: null }],
        },
        select: { id: true },
      },
      collaborators: {
        where: { userId: user.id },
        select: {
          userId: true,
        },
      },
      workspace: {
        select: {
          id: true,
          isSuspended: true,
          isPastDue: true,
          members: {
            where: { userId: user.id },
            select: {
              userId: true,
              role: true,
            },
          },
        },
      },
    },
  });

  if (
    !typebot?.workspace ||
    typebot.id !== typebotId ||
    typebot.results[0]?.id !== resultId ||
    (await isReadTypebotForbidden(typebot, user))
  )
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  return `private/workspaces/${typebot.workspace.id}/typebots/${typebotId}/results/${resultId}/`;
};
