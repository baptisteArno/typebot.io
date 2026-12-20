import * as Sentry from "@sentry/nextjs";
import prisma from "@typebot.io/prisma";
import { z } from "zod";
import { sessionStateSchema } from "../schemas";

export const getSession = async (sessionId: string) => {
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    select: { id: true, state: true, updatedAt: true, isReplying: true },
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
    const botIds = new Set(
      parsedState.typebotsQueue.map(({ typebot }) => typebot.id),
    );
    // V1 merges linked groups and keeps only edge IDs from its return queue.
    const raw = session.state;
    if (
      raw &&
      typeof raw === "object" &&
      !("version" in raw) &&
      "currentTypebotId" in raw
    ) {
      if (typeof raw.currentTypebotId !== "string" || !raw.currentTypebotId)
        return null;
      botIds.add(raw.currentTypebotId);
      const linked = legacyLinks.safeParse(raw);
      if (!linked.success) return null;
      for (const entry of linked.data.linkedTypebots.queue)
        botIds.add(entry.typebotId);
    }
    if (!botIds.size || botIds.has("")) return null;
    const bots = await prisma.typebot.findMany({
      where: { id: { in: [...botIds] }, isArchived: false },
      select: { id: true, workspaceId: true },
    });
    const workspaceId = bots[0]?.workspaceId;
    if (
      !workspaceId ||
      bots.length !== botIds.size ||
      bots.some((bot) => !botIds.has(bot.id) || bot.workspaceId !== workspaceId)
    )
      return null;
    parsedState.workspaceId = workspaceId;
  }
  Sentry.setUser({ id: parsedState?.typebotsQueue[0].typebot.id });
  return {
    ...session,
    state: parsedState,
  };
};

const legacyLinks = z.object({
  linkedTypebots: z.object({
    queue: z.array(z.object({ typebotId: z.string().min(1) })),
  }),
});
