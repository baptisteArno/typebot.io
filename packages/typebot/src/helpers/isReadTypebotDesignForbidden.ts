import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import { settingsSchema } from "@typebot.io/settings/schemas";
import { isReadTypebotForbidden } from "./isReadTypebotForbidden";

// Sharing a flow publicly opens its design (flow, theme and settings) to
// everyone, and nothing else: anything collected from respondents goes through
// `isReadTypebotForbidden`. The share ends with the bot: deleting a bot archives
// it without changing its settings.
export const isReadTypebotDesignForbidden = async (
  typebot: Parameters<typeof isReadTypebotForbidden>[0] &
    Pick<Prisma.Typebot, "workspaceId" | "settings" | "isArchived">,
  user?: Parameters<typeof isReadTypebotForbidden>[1],
) => {
  const isPubliclyShared =
    settingsSchema.parse(typebot.settings).publicShare?.isEnabled === true;
  if (!isPubliclyShared || typebot.isArchived)
    return isReadTypebotForbidden(typebot, user);
  if (!typebot.workspace.isSuspended) return false;
  // An in-flight save can restore publicShare after deletion was accepted.
  return Boolean(
    await prisma.pendingWorkspaceCleanup.findUnique({
      where: { workspaceId: typebot.workspaceId },
      select: { workspaceId: true },
    }),
  );
};
