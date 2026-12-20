import { ORPCError } from "@orpc/server";
import { googleAccountSchema } from "@typebot.io/credentials/googleAccountSchema";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { exchangeOAuthCode } from "./exchangeOAuthCode";
import { replaceCredentials } from "./replaceCredentials";

export const updateOAuthCredentialsInputSchema = z
  .object({
    name: z.string().trim().min(1),
    confirmFirstLink: z.literal(true).optional(),
    expectedEmail: z.string().trim().email(),
    version: z.string().min(1),
    blockType: z.literal("gmail"),
    customClient: z
      .object({
        id: z.string().trim().min(1),
        secret: z.string().trim().min(1),
      })
      .optional(),
    credentialsId: z.string(),
    code: z.string(),
  })
  .and(
    z.union([
      z.object({ scope: z.literal("user") }),
      z.object({
        scope: z.literal("workspace").optional(),
        workspaceId: z.string(),
      }),
    ]),
  );

export const handleUpdateOAuthCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof updateOAuthCredentialsInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  return replaceCredentials({
    input,
    user,
    type: input.blockType,
    verifyAndBuildReplacement: async ({ data }) => {
      const original =
        "googleAccount" in data
          ? googleAccountSchema.parse(data.googleAccount)
          : undefined;
      if (!original && !input.confirmFirstLink)
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Confirm the original Gmail address before linking this connection for the first time.",
        });
      const next = await exchangeOAuthCode(input);
      if (
        !next.googleAccount ||
        next.googleAccount.email.toLowerCase() !==
          input.expectedEmail.toLowerCase() ||
        (original &&
          (original.sub !== next.googleAccount.sub ||
            original.email.toLowerCase() !==
              next.googleAccount.email.toLowerCase()))
      )
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Select the original Gmail account to reconnect. Your connection hasn't changed.",
        });
      return { name: input.name, data: next };
    },
  });
};
