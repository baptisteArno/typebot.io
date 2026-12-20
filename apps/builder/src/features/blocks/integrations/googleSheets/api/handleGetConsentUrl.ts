import type { User } from "@typebot.io/user/schemas";
import type { z } from "zod";
import { getAuthorizedGoogleSheetsOAuthResources } from "./getAuthorizedGoogleSheetsOAuthResources";
import { getGoogleSheetsConsentRedirect } from "./getGoogleSheetsConsentRedirect";
import { googleSheetsOAuthContextSchema } from "./googleSheetsOAuthState";

export const getConsentUrlInputSchema = googleSheetsOAuthContextSchema;

export const handleGetConsentUrl = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof getConsentUrlInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  await getAuthorizedGoogleSheetsOAuthResources({
    workspaceId: input.workspaceId,
    typebotId: input.typebotId,
    user,
  });

  return getGoogleSheetsConsentRedirect({ input, userId: user.id });
};
