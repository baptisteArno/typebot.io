import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import type { User } from "@typebot.io/user/schemas";

export const canUserReadTypebot = async (
  typebotId: string,
  user: Pick<User, "id" | "email">,
) => {
  const typebot = await prisma.typebot.findFirst({
    where: { id: typebotId },
    select: {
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
      collaborators: {
        where: { userId: user.id },
        select: { userId: true },
      },
    },
  });
  return typebot !== null && !(await isReadTypebotForbidden(typebot, user));
};
