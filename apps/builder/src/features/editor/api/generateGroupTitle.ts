import { ORPCError } from "@orpc/server";
import { zodToSchema } from "@typebot.io/ai/zodToSchema";
import { authenticatedProcedure } from "@typebot.io/config/orpc/builder/middlewares";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import prisma from "@typebot.io/prisma";
import { isWriteTypebotForbidden } from "@typebot.io/typebot/helpers/isWriteTypebotForbidden";
import { defaultGroupTitleGenPrompt } from "@typebot.io/user/constants";
import { groupTitlesAutoGenerationSchema } from "@typebot.io/user/schemas";
import { APICallError, generateObject, RetryError } from "ai";
import { z } from "zod";

export const generateGroupTitle = authenticatedProcedure
  .input(
    z.object({
      credentialsId: z.string(),
      typebotId: z.string(),
      groupContent: z.string(),
      model: z.string(),
      prompt: z.string().optional(),
    }),
  )
  .output(z.object({ title: z.string() }))
  .handler(
    async ({
      input: { credentialsId, typebotId, groupContent, model, prompt },
      context: { user },
    }) => {
      const typebot = await prisma.typebot.findUnique({
        where: { id: typebotId },
        select: {
          name: true,
          version: true,
          groups: true,
          workspace: {
            select: {
              id: true,
              isPastDue: true,
              isSuspended: true,
              members: {
                select: {
                  userId: true,
                  role: true,
                },
              },
            },
          },
          collaborators: {
            select: {
              userId: true,
              type: true,
            },
          },
        },
      });

      if (!typebot || (await isWriteTypebotForbidden(typebot, user)))
        throw new ORPCError("NOT_FOUND", { message: "Typebot not found" });

      const groupTitlesAutoGeneration = groupTitlesAutoGenerationSchema.parse(
        user.groupTitlesAutoGeneration,
      );
      if (
        !groupTitlesAutoGeneration.isEnabled ||
        !groupTitlesAutoGeneration.provider ||
        !groupTitlesAutoGeneration.credentialsId
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Group title auto-generation is not enabled",
        });
      }

      const credentials = await prisma.userCredentials.findUnique({
        where: {
          id: credentialsId,
          userId: user.id,
        },
        select: {
          data: true,
          iv: true,
        },
      });

      if (!credentials)
        throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });

      const credentialsData = await decrypt(credentials.data, credentials.iv);
      const apiKey = (credentialsData as { apiKey: string }).apiKey;

      const blockDef =
        forgedBlocks[
          groupTitlesAutoGeneration.provider as unknown as keyof typeof forgedBlocks
        ];
      if (!blockDef)
        throw new ORPCError("BAD_REQUEST", { message: "Provider not found" });
      const action = blockDef.actions.find((a) => a.aiGenerate);
      if (!action)
        throw new ORPCError("BAD_REQUEST", {
          message: "Provider does not support AI generate",
        });
      const aiModel = action?.aiGenerate?.getModel?.({
        credentials: {
          apiKey,
        } as any,
        model,
      });
      if (!aiModel)
        throw new ORPCError("BAD_REQUEST", { message: "Model not found" });
      const titleSchema = z.object({
        title: z.string(),
      });
      const {
        object: { title },
      } = await generateObject({
        model: aiModel,
        schema: zodToSchema(titleSchema),
        prompt: (prompt ?? defaultGroupTitleGenPrompt)
          .replace("[[typebotName]]", typebot.name)
          .replace("[[groupContent]]", groupContent),
      }).catch((err) => {
        throw createProviderRejectionORPCError(err) ?? err;
      });

      return {
        title,
      };
    },
  );

// The provider is called with the user's own API key, so a 4xx from it is
// about their account (missing subscription, invalid key, unknown model).
const createProviderRejectionORPCError = (err: unknown) => {
  const providerError = RetryError.isInstance(err) ? err.lastError : err;
  if (
    !APICallError.isInstance(providerError) ||
    providerError.statusCode === undefined ||
    providerError.statusCode < 400 ||
    providerError.statusCode >= 500
  )
    return;
  return new RejectedRequestORPCError("BAD_REQUEST", {
    message: `Your AI provider rejected the request: ${providerError.message}`,
    cause: err,
  });
};
