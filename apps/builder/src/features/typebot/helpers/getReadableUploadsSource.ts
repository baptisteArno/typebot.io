import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import type { User } from "@typebot.io/user/schemas";

// Imported JSON is caller content: its `id` only names a candidate source bot.
// Its uploads may be copied only when the user can read that bot, and the
// workspace always comes from the database, never from the JSON.
export const getReadableUploadsSource = async ({
  typebotId,
  user,
}: {
  typebotId: string | undefined;
  user: Pick<User, "id" | "email">;
}) => {
  if (!typebotId) return;
  const sourceTypebot = await prisma.typebot.findUnique({
    where: { id: typebotId },
    select: {
      id: true,
      workspaceId: true,
      settings: true,
      collaborators: {
        where: { userId: user.id },
        select: { userId: true },
      },
      workspace: {
        select: {
          isSuspended: true,
          isPastDue: true,
          members: {
            where: { userId: user.id },
            select: { userId: true, role: true },
          },
        },
      },
    },
  });
  if (!sourceTypebot || (await isReadTypebotForbidden(sourceTypebot, user)))
    return;
  return {
    workspaceId: sourceTypebot.workspaceId,
    typebotId: sourceTypebot.id,
  };
};
