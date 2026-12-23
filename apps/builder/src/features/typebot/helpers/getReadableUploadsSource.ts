import prisma from "@typebot.io/prisma";
import { isReadTypebotDesignForbidden } from "@typebot.io/typebot/helpers/isReadTypebotDesignForbidden";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";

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
  if (!typebotId || !isWellFormedTypebotId(typebotId)) return;
  const sourceTypebot = await prisma.typebot.findUnique({
    where: { id: typebotId, isArchived: false },
    select: {
      id: true,
      workspaceId: true,
      settings: true,
      isArchived: true,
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
  if (!sourceTypebot || (await isSourceReadForbidden(sourceTypebot, user)))
    return;
  return {
    workspaceId: sourceTypebot.workspaceId,
    typebotId: sourceTypebot.id,
  };
};

// Typebot IDs are short alphanumeric CUIDs. Anything else cannot name a stored
// bot, and some values (e.g. a NUL character) would make the query itself fail.
const isWellFormedTypebotId = (typebotId: string) =>
  /^[a-zA-Z0-9_-]{1,64}$/.test(typebotId);

// A source bot whose stored settings no longer parse is treated as unreadable:
// the import goes on without its files instead of failing.
const isSourceReadForbidden = async (
  ...args: Parameters<typeof isReadTypebotDesignForbidden>
) => {
  try {
    return await isReadTypebotDesignForbidden(...args);
  } catch (error) {
    if (error instanceof z.ZodError) return true;
    throw error;
  }
};
