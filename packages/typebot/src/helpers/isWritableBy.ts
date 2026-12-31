import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

export const isWritableBy = (userId: string) =>
  ({
    OR: [
      {
        workspace: {
          members: { some: { userId, role: { not: WorkspaceRole.GUEST } } },
        },
      },
      {
        collaborators: {
          some: { userId, type: { not: CollaborationType.READ } },
        },
        workspace: { members: { some: { userId } } },
      },
    ],
  }) satisfies Prisma.Prisma.TypebotWhereInput;
