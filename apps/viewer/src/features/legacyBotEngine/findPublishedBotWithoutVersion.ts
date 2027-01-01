import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import { isOpenTypebot } from "@/helpers/isOpenTypebot";

// The first bot engine only runs bots without a version. It runs in the
// browser, so the routes it calls can't ask for a session.
export const isPublishedWithoutVersion = {
  version: null,
  typebot: isOpenTypebot,
} satisfies Prisma.Prisma.PublicTypebotWhereInput;

export const findPublishedBotWithoutVersion = (typebotId: string) =>
  prisma.publicTypebot.findFirst({
    where: { typebotId, ...isPublishedWithoutVersion },
    select: {
      id: true,
      typebotId: true,
      groups: true,
      edges: true,
      variables: true,
      typebot: {
        select: {
          workspaceId: true,
          workspace: { select: { isQuarantined: true } },
        },
      },
    },
  });
