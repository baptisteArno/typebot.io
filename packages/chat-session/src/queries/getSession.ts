import * as Sentry from "@sentry/nextjs";
import prisma from "@typebot.io/prisma";
import { isReadableBy } from "@typebot.io/typebot/helpers/isReadableBy";
import { z } from "zod";
import { type SessionState, sessionStateSchema } from "../schemas";

type StoredSession = NonNullable<Awaited<ReturnType<typeof findStoredSession>>>;

export const getSession = async (sessionId: string) => {
  const storedSession = await findStoredSession(sessionId);
  return storedSession ? parseUsableSession(storedSession) : null;
};

/**
 * Tells a missing session apart from a stored one that can't be used anymore,
 * such as when its bot or its workspace is gone.
 */
export const getSessionWithStoredCreatedAt = async (sessionId: string) => {
  const storedSession = await findStoredSession(sessionId);
  return {
    session: storedSession ? await parseUsableSession(storedSession) : null,
    storedCreatedAt: storedSession?.createdAt,
  };
};

const findStoredSession = (sessionId: string) =>
  prisma.chatSession.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      state: true,
      createdAt: true,
      updatedAt: true,
      isReplying: true,
    },
  });

const parseUsableSession = async (session: StoredSession) => {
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
  // Only a template started by the server can run without a live workspace.
  if (parsedState && !parsedState.isTemplatePreview) {
    const workspace = await prisma.workspace.findUnique({
      where: { id: parsedState.workspaceId },
      select: { isSuspended: true },
    });
    if (!workspace || workspace.isSuspended) return null;
    if (await isPreviewWithoutAccess(parsedState)) return null;
  }
  Sentry.setUser({ id: parsedState?.typebotsQueue[0].typebot.id });
  return {
    ...session,
    state: parsedState,
  };
};

// A saved preview runs with the credentials of the workspace, so it stops as
// soon as the person who started it can't read one of its bots anymore. A linked
// bot returns to its parent without loading it again. Previews saved before
// `previewUserId` existed can't be checked, so they have to be started again.
const isPreviewWithoutAccess = async ({
  typebotsQueue,
  previewUserId,
}: SessionState) => {
  const isPreview = !typebotsQueue[0]?.resultId;
  if (!isPreview) return false;
  if (!previewUserId) return true;
  const typebotIds = [
    ...new Set(typebotsQueue.map(({ typebot }) => typebot.id)),
  ];
  const readableBotsCount = await prisma.typebot.count({
    where: { id: { in: typebotIds }, ...isReadableBy(previewUserId) },
  });
  return readableBotsCount !== typebotIds.length;
};
