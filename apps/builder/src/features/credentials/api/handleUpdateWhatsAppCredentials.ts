import { ORPCError } from "@orpc/server";
import { storedWhatsAppCredentialsDataSchema } from "@typebot.io/credentials/schemas";
import type { User } from "@typebot.io/user/schemas";
import { verifyDialog360ApiKey } from "@typebot.io/whatsapp/api/verifyDialog360ApiKey";
import { verifyMetaCredentials } from "@typebot.io/whatsapp/api/verifyMetaCredentials";
import { z } from "zod";
import { getCredentialsInputSchema } from "./handleGetCredentials";
import { replaceCredentials } from "./replaceCredentials";

const secret = z.string().trim().min(1);
export const updateWhatsAppCredentialsInputSchema =
  getCredentialsInputSchema.and(
    z.object({
      version: z.string().min(1),
      changes: z.discriminatedUnion("provider", [
        z
          .object({
            provider: z.literal("meta"),
            systemUserAccessToken: secret.optional(),
            appSecret: secret.nullish(),
            wabaId: z.string().trim().regex(/^\d+$/).nullish(),
          })
          .strict(),
        z
          .object({
            provider: z.literal("360dialog"),
            apiKey: secret.optional(),
            webhookSecret: secret.nullish(),
          })
          .strict(),
      ]),
    }),
  );

export const handleUpdateWhatsAppCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof updateWhatsAppCredentialsInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) =>
  replaceCredentials({
    input,
    user,
    type: "whatsApp",
    verifyAndBuildReplacement: async ({ name, data }) => {
      const current = storedWhatsAppCredentialsDataSchema.parse(data);
      const changes = input.changes;
      if (
        current.provider === "360dialog" &&
        changes.provider === "360dialog"
      ) {
        const phoneNumberId = current.dialogPhoneNumberId;
        const dialogPhoneNumberId = changes.apiKey
          ? await verifyDialog360ApiKey({
              apiKey: changes.apiKey,
              name,
              phoneNumberId,
            })
          : phoneNumberId;
        return {
          name,
          data: {
            ...current,
            dialogPhoneNumberId,
            apiKey: changes.apiKey ?? current.apiKey,
            webhookSecret:
              changes.webhookSecret === undefined
                ? current.webhookSecret
                : (changes.webhookSecret ?? undefined),
          },
        };
      }
      if (current.provider !== "360dialog" && changes.provider === "meta") {
        const next = {
          ...current,
          systemUserAccessToken:
            changes.systemUserAccessToken ?? current.systemUserAccessToken,
          appSecret:
            changes.appSecret === undefined
              ? current.appSecret
              : (changes.appSecret ?? undefined),
          wabaId:
            changes.wabaId === undefined
              ? current.wabaId
              : (changes.wabaId ?? undefined),
        };
        const subscribeToWebhook = await verifyMetaCredentials({
          ...next,
          name,
          subscribe: !!next.wabaId && next.wabaId !== current.wabaId,
        });
        return { name, data: next, subscribeToWebhook };
      }
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Reopen this connection and use its original WhatsApp provider.",
      });
    },
  });
