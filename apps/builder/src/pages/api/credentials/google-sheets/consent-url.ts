import { env } from "@typebot.io/env";
import {
  badRequest,
  methodNotAllowed,
  notAuthenticated,
  notFound,
} from "@typebot.io/lib/api/utils";
import { OAuth2Client } from "google-auth-library";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";
import { getAuthorizedGoogleSheetsOAuthResources } from "@/features/blocks/integrations/googleSheets/api/getAuthorizedGoogleSheetsOAuthResources";
import {
  createGoogleSheetsOAuthState,
  googleSheetsOAuthContextSchema,
} from "@/features/blocks/integrations/googleSheets/api/googleSheetsOAuthState";

export const googleSheetsScopes = [
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive.file",
];

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "GET") {
    const user = await getAuthenticatedUser(req, res);
    if (!user) return notAuthenticated(res);
    const context = googleSheetsOAuthContextSchema.safeParse(req.query);
    if (!context.success)
      return badRequest(res, "Check the Google Sheets connection settings.");
    const resources = await getAuthorizedGoogleSheetsOAuthResources({
      ...context.data,
      user,
    });
    if (!resources) return notFound(res, "Workspace or typebot not found.");
    const { state, cookie } = createGoogleSheetsOAuthState({
      userId: user.id,
      input: context.data,
    });
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Set-Cookie", cookie);
    const oauth2Client = new OAuth2Client(
      env.GOOGLE_SHEETS_CLIENT_ID,
      env.GOOGLE_SHEETS_CLIENT_SECRET,
      `${env.NEXTAUTH_URL}/api/credentials/google-sheets/callback`,
    );
    const url = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: googleSheetsScopes,
      prompt: "consent",
      state,
    });
    return res.redirect(302, url);
  }
  return methodNotAllowed(res);
};

export default handler;
