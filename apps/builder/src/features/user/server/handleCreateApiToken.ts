import { ORPCError } from "@orpc/server";
import {
  generateApiToken,
  hashApiToken,
  isApiTokenIssuancePaused,
} from "@typebot.io/lib/apiToken";
import type { ApiTokenIssuance } from "@typebot.io/lib/apiTokenPolicy";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";

export const createApiTokenInputSchema = z.object({
  name: z.string(),
});

export const apiTokenWithTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.date(),
  token: z.string(),
});

export const handleCreateApiToken = async ({
  context: { user },
  input: { name },
}: {
  context: {
    user: Pick<User, "id"> & {
      canIssueApiToken?: boolean;
      apiTokenIssuance?: ApiTokenIssuance;
    };
  };
  input: z.infer<typeof createApiTokenInputSchema>;
}) => {
  if (
    user.canIssueApiToken !== true ||
    user.apiTokenIssuance !== "available" ||
    isApiTokenIssuancePaused()
  )
    throw new ORPCError("FORBIDDEN", {
      message:
        "API token creation requires an active account session and enabled issuance.",
    });
  const token = generateApiToken();
  const apiToken = await prisma.apiToken.create({
    data: { name, ownerId: user.id, token: hashApiToken(token) },
  });
  return {
    apiToken: {
      id: apiToken.id,
      name: apiToken.name,
      createdAt: apiToken.createdAt,
      token,
    },
  };
};
