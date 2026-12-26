import {
  initMiddleware,
  methodNotAllowed,
  notFound,
} from "@typebot.io/lib/api/utils";
import Cors from "cors";
import type { NextApiRequest, NextApiResponse } from "next";
import { findPublishedBotWithoutVersion } from "@/features/legacyBotEngine/findPublishedBotWithoutVersion";

const cors = initMiddleware(Cors());

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  await cors(req, res);
  if (req.method === "GET") {
    const typebotId = req.query.typebotId as string;
    const publishedBot = await findPublishedBotWithoutVersion(typebotId);
    if (!publishedBot) return notFound(res);
    const { typebot: _, ...typebot } = publishedBot;
    return res.send({ typebot });
  }
  methodNotAllowed(res);
};

export default handler;
