import { methodNotAllowed } from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import type { Result } from "@typebot.io/results/schemas/results";
import type { NextApiRequest, NextApiResponse } from "next";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "PATCH") {
    // Visitors call this without signing in: the other fields, such as the bot
    // that owns the result, are not theirs to change.
    const { variables, hasStarted, isCompleted } = (
      typeof req.body === "string" ? JSON.parse(req.body) : req.body
    ) as Result;
    const resultId = req.query.resultId as string;
    const result = await prisma.result.updateMany({
      where: { id: resultId },
      data: { variables, hasStarted, isCompleted },
    });
    return res.send(result);
  }
  return methodNotAllowed(res);
};

export default handler;
