import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { formatPhoneNumberDisplayName } from "../formatPhoneNumberDisplayName";
import { checkMetaWebhook } from "./checkMetaWebhook";
import { createMetaUserTokenORPCError } from "./createMetaUserTokenORPCError";
import { getMetaSystemTokenInfo } from "./getMetaSystemTokenInfo";

export const setupMetaWebhookInputSchema = z.object({
  systemToken: z.string(),
  appSecret: z.string().trim().optional(),
  wabaId: z.string().trim().min(1),
  phoneNumberId: z.string().trim().min(1),
  subscribe: z.boolean().optional(),
});

export const handleSetupMetaWebhook = async ({
  input,
}: {
  input: z.infer<typeof setupMetaWebhookInputSchema>;
}) => {
  try {
    const {
      data: { app_id },
    } = await getMetaSystemTokenInfo({
      systemUserAccessToken: input.systemToken,
      appSecret: input.appSecret,
    });
    const { phoneNumber, isSubscribed, subscribe } = await checkMetaWebhook({
      systemUserAccessToken: input.systemToken,
      appSecret: input.appSecret,
      wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
      appId: app_id,
      checkSubscription: !!input.subscribe,
    });
    if (input.subscribe && !isSubscribed) await subscribe();
    return {
      name: formatPhoneNumberDisplayName(phoneNumber.display_phone_number),
      wabaId: input.wabaId,
      subscribedAppId: app_id,
      wasAlreadySubscribed: isSubscribed,
    };
  } catch (err) {
    if (err instanceof ORPCError) throw err;
    if (input.appSecret)
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Could not validate the app secret with this System User Token. Make sure the app secret belongs to the Meta app used to generate the token.",
      });

    throw await createMetaUserTokenORPCError(err);
  }
};
