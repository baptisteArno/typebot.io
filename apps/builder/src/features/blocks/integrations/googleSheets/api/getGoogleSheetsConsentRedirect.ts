import {
  createGoogleSheetsClient,
  googleSheetsScopes,
} from "./createGoogleSheetsClient";
import { createGoogleSheetsOAuthState } from "./googleSheetsOAuthState";

export const getGoogleSheetsConsentRedirect = (
  params: Parameters<typeof createGoogleSheetsOAuthState>[0],
) => {
  const oauth2Client = createGoogleSheetsClient();
  const { state, cookie } = createGoogleSheetsOAuthState(params);
  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: googleSheetsScopes,
    prompt: "consent",
    state,
  });
  return {
    headers: {
      location: url,
      "set-cookie": cookie,
    },
  };
};
