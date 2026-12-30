import { ORPCError } from "@orpc/server";
import type { Log } from "@typebot.io/logs/schemas";
import prisma from "@typebot.io/prisma";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import { isWriteTypebotForbidden } from "@typebot.io/typebot/helpers/isWriteTypebotForbidden";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";

export const getResultLogsInputSchema = z.object({
  typebotId: z
    .string()
    .describe(
      "[Where to find my bot's ID?](../how-to#how-to-find-my-typebotid)",
    ),
  resultId: z.string(),
});

const hidePrivateLogContent = (log: Log): Log => ({
  ...log,
  // Logs saved before August 2023 hold the response in their description
  description: log.description.replace(
    /^(Webhook returned (?:error|success)):.*$/s,
    "$1",
  ),
  details: null,
});

export const handleGetResultLogs = async ({
  input: { typebotId, resultId },
  context: { user },
}: {
  input: z.infer<typeof getResultLogsInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const typebot = await prisma.typebot.findUnique({
    where: {
      id: typebotId,
    },
    select: {
      id: true,
      groups: true,
      workspace: {
        select: {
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
      collaborators: {
        where: { userId: user.id },
        select: {
          userId: true,
          type: true,
        },
      },
    },
  });
  if (!typebot || (await isReadTypebotForbidden(typebot, user)))
    throw new ORPCError("NOT_FOUND", { message: "Typebot not found" });
  const logs = await prisma.log.findMany({
    where: {
      result: {
        typebotId,
        id: resultId,
      },
    },
  });

  if (await isWriteTypebotForbidden(typebot, user))
    return { logs: logs.map(hidePrivateLogContent) };
  return { logs };
};
