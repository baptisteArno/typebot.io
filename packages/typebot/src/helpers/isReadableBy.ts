import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

/**
 * Inviting someone to a single bot also adds them to its workspace as a guest,
 * so a guest only reads the bots they collaborate on. Leaving the workspace
 * ends every share, even one that was not deleted.
 */
export const isReadableBy = (userId: string) =>
  ({
    OR: [
      {
        workspace: {
          members: { some: { userId, role: { not: WorkspaceRole.GUEST } } },
        },
      },
      {
        collaborators: { some: { userId } },
        workspace: { members: { some: { userId } } },
      },
    ],
  }) satisfies Prisma.Prisma.TypebotWhereInput;
