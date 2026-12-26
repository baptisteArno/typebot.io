import { forbidden, methodNotAllowed } from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import type { Result } from "@typebot.io/results/schemas/results";
import type { NextApiRequest, NextApiResponse } from "next";
import { expiredConversationMessage } from "@/features/results/expiredConversationMessage";
import { getResultIdFromWriteKey } from "@/features/results/resultWriteKey";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "PATCH") {
    // Visitors call this without signing in: the other fields, such as the bot
    // that owns the result, are not theirs to change.
    const { writeKey, variables, hasStarted, isCompleted } = (
      typeof req.body === "string" ? JSON.parse(req.body) : req.body
    ) as Result & { writeKey?: string };
    const resultId = getResultIdFromWriteKey(writeKey);
    if (!resultId) return forbidden(res, expiredConversationMessage);
    const result = await prisma.result.updateMany({
      where: { id: resultId },
      data: { variables, hasStarted, isCompleted },
    });
    return res.send(result);
  }
  return methodNotAllowed(res);
};

export default handler;
