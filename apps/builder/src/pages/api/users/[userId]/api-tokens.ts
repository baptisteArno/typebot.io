import { env } from "@typebot.io/env";
import {
  forbidden,
  methodNotAllowed,
  notAuthenticated,
} from "@typebot.io/lib/api/utils";
import {
  generateApiToken,
  hashApiToken,
  isApiTokenIssuancePaused,
} from "@typebot.io/lib/apiToken";
import {
  getApiTokenIssuance,
  getApiTokenStatus,
} from "@typebot.io/lib/apiTokenPolicy";
import prisma from "@typebot.io/prisma";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";
import { isSameOriginRequest } from "@/features/auth/helpers/isSameOriginRequest";
import { auth } from "@/features/auth/lib/nextAuth";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const session = req.headers.authorization ? null : await auth(req, res);
  const user = req.headers.authorization
    ? await getAuthenticatedUser(req, res)
    : session?.user;
  const issuance = getApiTokenIssuance(session);
  if (!user) return notAuthenticated(res);
  if (req.method === "GET") {
    const apiTokens = await prisma.apiToken.findMany({
      where: { ownerId: user.id },
      select: {
        id: true,
        name: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return res.send({
      issuance,
      apiTokens: apiTokens.map((entry) => ({
        ...entry,
        status: getApiTokenStatus(entry.createdAt),
      })),
    });
  }
  if (req.method === "POST") {
    const evidence = new Headers();
    for (const header of ["sec-fetch-site", "origin", "referer"]) {
      const value = req.headers[header];
      if (typeof value === "string") evidence.set(header, value);
    }
    if (
      issuance !== "available" ||
      req.headers.authorization ||
      !isSameOriginRequest(evidence, env.NEXTAUTH_URL) ||
      isApiTokenIssuancePaused()
    )
      return forbidden(res);
    const token = generateApiToken();
    const data = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const apiToken = await prisma.apiToken.create({
      data: { name: data.name, ownerId: user.id, token: hashApiToken(token) },
    });
    return res.send({
      apiToken: {
        id: apiToken.id,
        name: apiToken.name,
        createdAt: apiToken.createdAt,
        token,
      },
    });
  }
  methodNotAllowed(res);
};

export default handler;
