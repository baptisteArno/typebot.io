import {
  badRequest,
  forbidden,
  methodNotAllowed,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import { answerInputSchema } from "@typebot.io/results/schemas/answers";
import type { NextApiRequest, NextApiResponse } from "next";
import { expiredConversationMessage } from "@/features/results/expiredConversationMessage";
import { getResultIdFromWriteKey } from "@/features/results/resultWriteKey";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "PUT") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const resultId = getResultIdFromWriteKey(body.writeKey);
    if (!resultId) return forbidden(res, expiredConversationMessage);
    const answer = answerInputSchema.safeParse(body);
    if (!answer.success)
      return badRequest(res, "blockId, groupId and content are required");
    const { blockId, groupId } = answer.data;
    // A visitor who refreshes the page answers the same blocks again.
    const result = await prisma.answer.upsert({
      where: { resultId_blockId_groupId: { resultId, blockId, groupId } },
      create: { ...answer.data, resultId },
      update: answer.data,
    });
    return res.send(result);
  }
  return methodNotAllowed(res);
};

export default handler;
