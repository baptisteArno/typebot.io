import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { z } from "zod";
import { isSamePhoneNumber } from "../isSamePhoneNumber";
import { checkMetaWebhook } from "./checkMetaWebhook";
import {
  createMetaAppSecretProof,
  getMetaSystemTokenInfo,
} from "./getMetaSystemTokenInfo";

export const verifyMetaCredentials = async ({
  systemUserAccessToken,
  appSecret,
  phoneNumberId,
  wabaId,
  subscribe,
  name,
}: {
  systemUserAccessToken: string;
  appSecret?: string;
  phoneNumberId: string;
  wabaId?: string;
  subscribe: boolean;
  name: string;
}) => {
  try {
    const { data } = await getMetaSystemTokenInfo({
      systemUserAccessToken,
      appSecret,
    });
    if (
      !data.app_id ||
      data.is_valid !== true ||
      data.expires_at !== 0 ||
      !data.scopes.includes("whatsapp_business_management") ||
      !data.scopes.includes("whatsapp_business_messaging")
    )
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Use a non-expiring System User Access Token with WhatsApp management and messaging permissions.",
      });
    if (!/^\d+$/.test(phoneNumberId) || (wabaId && !/^\d+$/.test(wabaId)))
      throw new ORPCError("BAD_REQUEST", {
        message: "Check the WhatsApp Business Account and phone number IDs.",
      });
    const webhook = wabaId
      ? await checkMetaWebhook({
          systemUserAccessToken,
          appSecret,
          wabaId,
          phoneNumberId,
          appId: data.app_id,
          checkSubscription: true,
        })
      : undefined;
    const phone =
      webhook?.phoneNumber ??
      z
        .object({
          id: z.literal(phoneNumberId),
          display_phone_number: z.string().min(1),
        })
        .parse(
          await ky
            .get(`${env.WHATSAPP_CLOUD_API_URL}/v17.0/${phoneNumberId}`, {
              headers: { Authorization: `Bearer ${systemUserAccessToken}` },
              searchParams: {
                fields: "id,display_phone_number",
                ...(appSecret
                  ? {
                      appsecret_proof: createMetaAppSecretProof({
                        systemUserAccessToken,
                        appSecret,
                      }),
                    }
                  : {}),
              },
              redirect: "error",
              retry: 0,
            })
            .json(),
        );
    if (!isSamePhoneNumber(name, phone.display_phone_number))
      throw new ORPCError("BAD_REQUEST", {
        message: "Use a token for the original WhatsApp phone number.",
      });
    if (!webhook || webhook.isSubscribed) return;
    if (!subscribe)
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Use a token from the Meta app subscribed to this WhatsApp Business Account.",
      });
    return webhook.subscribe;
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Meta could not verify the phone number. Check your token and app secret.",
    });
  }
};
