import { getApiTokenLookup } from "@typebot.io/lib/apiToken";
import { findApiTokenOwner } from "@typebot.io/prisma/findApiTokenOwner";
import type { NextApiRequest } from "next";

export const authenticateUser = async (req: NextApiRequest) =>
  findApiTokenOwner(getApiTokenLookup(req.headers.authorization), {
    migrate: true,
  });
