import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import {
  badRequest,
  methodNotAllowed,
  notAuthenticated,
  notFound,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import { OAuth2Client } from "google-auth-library";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";
import { getAuthorizedGoogleSheetsOAuthResources } from "@/features/blocks/integrations/googleSheets/api/getAuthorizedGoogleSheetsOAuthResources";
import {
  clearGoogleSheetsOAuthStateCookie,
  googleSheetsOAuthStateCookieName,
  parseGoogleSheetsOAuthState,
} from "@/features/blocks/integrations/googleSheets/api/googleSheetsOAuthState";
import { googleSheetsScopes } from "./consent-url";

class SheetsBlockChanged extends Error {}

const conflict = (res: NextApiResponse) =>
  res.status(409).json({
    message: "This typebot changed. Restart the Google Sheets connection.",
  });

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const user = await getAuthenticatedUser(req, res);
  if (!user) return notAuthenticated(res);
  if (req.method !== "GET") return methodNotAllowed(res);
  if (typeof req.query.state !== "string" || typeof req.query.code !== "string")
    return badRequest(res, "Restart the Google Sheets connection.");
  let state;
  try {
    state = parseGoogleSheetsOAuthState(req.query.state);
  } catch {
    return badRequest(res, "Restart the Google Sheets connection.");
  }
  if (
    state.userId !== user.id ||
    state.nonce !== req.cookies[googleSheetsOAuthStateCookieName]
  )
    return badRequest(res, "Restart the Google Sheets connection.");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Set-Cookie", clearGoogleSheetsOAuthStateCookie());
  const { typebotId, blockId, workspaceId, redirectPath } = state;
  const redirectUrl = new URL(redirectPath, env.NEXTAUTH_URL);
  if (redirectUrl.origin !== new URL(env.NEXTAUTH_URL).origin)
    return badRequest(res, "Restart the Google Sheets connection.");
  const loadResources = () =>
    getAuthorizedGoogleSheetsOAuthResources({ workspaceId, typebotId, user });
  const initial = await loadResources();
  if (!initial) return notFound(res, "Workspace or typebot not found.");
  const code = req.query.code;
  const oauth2Client = new OAuth2Client(
    env.GOOGLE_SHEETS_CLIENT_ID,
    env.GOOGLE_SHEETS_CLIENT_SECRET,
    `${env.NEXTAUTH_URL}/api/credentials/google-sheets/callback`,
  );
  const grant = await oauth2Client.getToken(code).catch(() => undefined);
  const tokens = grant?.tokens;
  if (!tokens?.access_token || !tokens.refresh_token)
    return badRequest(
      res,
      "Google authorization failed. Restart the connection.",
    );
  oauth2Client.setCredentials(tokens);
  const identity = await oauth2Client
    .getTokenInfo(tokens.access_token)
    .catch(() => undefined);
  if (!identity) return badRequest(res, "Unable to verify the Google account.");
  const { email, scopes } = identity;
  if (!email)
    return res
      .status(400)
      .send({ message: "Couldn't get email from getTokenInfo" });
  if (googleSheetsScopes.some((scope) => !scopes.includes(scope)))
    return res
      .status(400)
      .send({ message: "Required Google permissions were not granted" });
  // Recheck access after the exchange without accepting intervening edits.
  const current = await loadResources();
  if (!current) return notFound(res, "Workspace or typebot not found.");
  const { typebot } = initial;
  if (current.typebot?.updatedAt.getTime() !== typebot?.updatedAt.getTime())
    return conflict(res);
  const { encryptedData, iv } = await encrypt(tokens);
  try {
    await prisma.$transaction(async (tx) => {
      // Prisma can split an updateMany into a read and a write on MySQL.
      // Lock the bot before this transaction takes its first snapshot.
      if (typebotId && env.DATABASE_URL?.startsWith("mysql://"))
        await tx.$queryRaw`SELECT id FROM Typebot WHERE id = ${typebotId} FOR UPDATE`;
      const { id: credentialsId } = await tx.credentials.create({
        data: {
          name: email,
          type: "google sheets",
          workspaceId,
          data: encryptedData,
          iv,
        },
      });
      if (!typebot || !typebotId || !blockId) return;
      let found = false;
      const groups = parseGroups(typebot.groups, {
        typebotVersion: typebot.version,
      }).map((group) => {
        const block = group.blocks.find((block) => block.id === blockId);
        if (!block) return group;
        if (block.type !== IntegrationBlockType.GOOGLE_SHEETS)
          throw new SheetsBlockChanged();
        found = true;
        return {
          ...group,
          blocks: group.blocks.map((block) => {
            if (
              block.id !== blockId ||
              block.type !== IntegrationBlockType.GOOGLE_SHEETS
            )
              return block;
            return {
              ...block,
              options:
                "options" in block
                  ? { ...block.options, credentialsId }
                  : {
                      credentialsId,
                    },
            };
          }),
        };
      });
      if (!found) throw new SheetsBlockChanged();
      const result = await tx.typebot.updateMany({
        where: { id: typebotId, workspaceId, updatedAt: typebot.updatedAt },
        data: { groups },
      });
      if (result.count !== 1) throw new SheetsBlockChanged();
    });
  } catch (error) {
    if (error instanceof SheetsBlockChanged) return conflict(res);
    throw error;
  }
  if (blockId) redirectUrl.searchParams.set("blockId", blockId);
  return res.redirect(302, redirectUrl.toString());
};
export default handler;
