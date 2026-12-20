import { methodNotAllowed, notAuthenticated } from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const user = await getAuthenticatedUser(req, res);
  if (!user) return notAuthenticated(res);

  if (req.method === "DELETE") {
    const id = req.query.tokenId;
    if (typeof id !== "string") return res.status(400).end();
    const apiToken = await prisma.apiToken.delete({
      where: { id, ownerId: user.id },
      select: { id: true, name: true, createdAt: true, ownerId: true },
    });
    return res.send({ apiToken });
  }
  methodNotAllowed(res);
};

export default handler;
