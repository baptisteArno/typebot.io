import prisma from "@typebot.io/prisma";

// The first bot engine only runs bots without a version. It runs in the
// browser, so the routes it calls can't ask for a session.
export const findPublishedBotWithoutVersion = (typebotId: string) =>
  prisma.publicTypebot.findFirst({
    where: {
      typebotId,
      version: null,
      typebot: { isArchived: false, workspace: { isSuspended: false } },
    },
    select: {
      id: true,
      typebotId: true,
      groups: true,
      edges: true,
      variables: true,
      typebot: { select: { workspaceId: true } },
    },
  });
