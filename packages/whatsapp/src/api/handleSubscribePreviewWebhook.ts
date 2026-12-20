import { ORPCError } from "@orpc/server";
import { getSigningSecret } from "@typebot.io/env/getSigningSecret";
import { z } from "zod";

export const subscribePreviewWebhookInputSchema = z.object({
  "hub.challenge": z.string(),
  "hub.verify_token": z.string(),
});

export const handleSubscribePreviewWebhook = async ({
  input: { "hub.challenge": challenge, "hub.verify_token": token },
}: {
  input: z.infer<typeof subscribePreviewWebhookInputSchema>;
}) => {
  if (token !== getSigningSecret("WHATSAPP_VERIFY_TOKEN"))
    throw new ORPCError("UNAUTHORIZED", { message: "Unauthorized" });
  return Number(challenge);
};
