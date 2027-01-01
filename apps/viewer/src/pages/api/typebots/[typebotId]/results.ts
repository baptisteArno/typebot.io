import {
  badRequest,
  methodNotAllowed,
  notFound,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import type { ResultWithAnswers } from "@typebot.io/results/schemas/results";
import { isReadableBy } from "@typebot.io/typebot/helpers/isReadableBy";
import { isWritableBy } from "@typebot.io/typebot/helpers/isWritableBy";
import type { NextApiRequest, NextApiResponse } from "next";
import { findPublishedBotWithoutVersion } from "@/features/legacyBotEngine/findPublishedBotWithoutVersion";
import {
  createResultWriteKey,
  getResultIdFromWriteKey,
} from "@/features/results/resultWriteKey";
import { authenticateUser } from "@/helpers/authenticateUser";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "GET") {
    const user = await authenticateUser(req);
    if (!user) return res.status(401).json({ message: "Not authenticated" });
    const typebotId = req.query.typebotId as string;
    const limit = Number(req.query.limit);
    if (!Number.isInteger(limit))
      return badRequest(res, "limit must be an integer");
    const results = (await prisma.result.findMany({
      where: {
        typebot: {
          id: typebotId,
          ...isReadableBy(user.id),
        },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { answers: true },
    })) as unknown as ResultWithAnswers[];
    const writableTypebot = await prisma.typebot.findFirst({
      where: { id: typebotId, ...isWritableBy(user.id) },
      select: { id: true },
    });
    return res.send({
      results: writableTypebot
        ? results
        : results.map((result) => ({ ...result, lastChatSessionId: null })),
    });
  }
  if (req.method === "POST") {
    const typebotId = req.query.typebotId as string;
    const publishedBot = await findPublishedBotWithoutVersion(typebotId);
    if (!publishedBot) return notFound(res);
    if (publishedBot.typebot.workspace.isQuarantined)
      return res.send({ result: null, hasReachedLimit: true });
    const writeKey = createResultWriteKey();
    const result = await prisma.result.create({
      data: {
        id: getResultIdFromWriteKey(writeKey),
        typebotId,
        isCompleted: false,
        variables: [],
      },
    });
    res.send({ result, writeKey });
    return;
  }
  methodNotAllowed(res);
};

export default handler;
