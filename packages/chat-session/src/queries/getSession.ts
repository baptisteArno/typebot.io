import * as Sentry from "@sentry/nextjs";
import prisma from "@typebot.io/prisma";
import { z } from "zod";
import { sessionStateSchema } from "../schemas";

export const getSession = async (sessionId: string) => {
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      state: true,
      createdAt: true,
      updatedAt: true,
      isReplying: true,
    },
  });
  if (!session) return null;
  const parsedState = z
    .preprocess((val) => {
      // Retrocompatibility with old sessions
      if (val && typeof val === "object" && Object.keys(val).length === 0)
        return null;
      return val;
    }, sessionStateSchema.nullable())
    .parse(session.state);
  if (parsedState && !parsedState.workspaceId) {
    const typebotId = parsedState.typebotsQueue[0]?.typebot.id;
    if (!typebotId) return null;
    const bot = await prisma.typebot.findFirst({
      where: { id: typebotId, isArchived: { not: true } },
      select: { id: true, workspaceId: true },
    });
    if (!bot || bot.id !== typebotId || !bot.workspaceId) return null;
    // V1 merged linked groups into the root bot, even when the active
    // bot had a different ID. Never grant a merged session another workspace.
    const raw = session.state;
    if (
      raw &&
      typeof raw === "object" &&
      !("version" in raw) &&
      "currentTypebotId" in raw &&
      raw.currentTypebotId !== typebotId
    ) {
      if (typeof raw.currentTypebotId !== "string" || !raw.currentTypebotId)
        return null;
      const active = await prisma.typebot.findFirst({
        where: {
          id: raw.currentTypebotId,
          workspaceId: bot.workspaceId,
          isArchived: { not: true },
        },
        select: { id: true, workspaceId: true },
      });
      if (
        active?.id !== raw.currentTypebotId ||
        active.workspaceId !== bot.workspaceId
      )
        return null;
    }
    parsedState.workspaceId = bot.workspaceId;
  }
  // Older Builder previews have neither previewUserId nor a result. Only
  // a template started by the server can run without a live workspace.
  if (parsedState && !parsedState.isTemplatePreview) {
    const workspace = await prisma.workspace.findUnique({
      where: { id: parsedState.workspaceId },
      select: { isSuspended: true },
    });
    if (!workspace || workspace.isSuspended) return null;
  }
  Sentry.setUser({ id: parsedState?.typebotsQueue[0].typebot.id });
  return {
    ...session,
    state: parsedState,
  };
};
