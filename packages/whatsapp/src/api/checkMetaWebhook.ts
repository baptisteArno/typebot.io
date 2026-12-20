import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { z } from "zod";
import { createMetaAppSecretProof } from "./getMetaSystemTokenInfo";

export const checkMetaWebhook = async ({
  systemUserAccessToken,
  appSecret,
  wabaId,
  phoneNumberId,
  appId,
  checkSubscription,
}: {
  systemUserAccessToken: string;
  appSecret?: string;
  wabaId: string;
  phoneNumberId: string;
  appId: string;
  checkSubscription: boolean;
}) => {
  const searchParams = appSecret
    ? {
        appsecret_proof: createMetaAppSecretProof({
          systemUserAccessToken,
          appSecret,
        }),
      }
    : undefined;
  const account = { systemUserAccessToken, wabaId, searchParams };
  const phoneNumber = await getWabaPhoneNumber({ ...account, phoneNumberId });
  const isSubscribed =
    checkSubscription && (await isAppSubscribedToWaba({ ...account, appId }));
  return {
    phoneNumber,
    isSubscribed,
    subscribe: () => subscribeAppToWaba(account),
  };
};

const getWabaPhoneNumber = async ({
  systemUserAccessToken,
  wabaId,
  phoneNumberId,
  searchParams,
}: {
  systemUserAccessToken: string;
  wabaId: string;
  phoneNumberId: string;
  searchParams?: Record<string, string>;
}) => {
  try {
    const phoneNumbers = await getAllWabaPhoneNumbers({
      systemUserAccessToken,
      wabaId,
      searchParams,
    });
    const phoneNumber = phoneNumbers.find(({ id }) => id === phoneNumberId);
    if (phoneNumber) return phoneNumber;
  } catch (_err) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Could not access this WhatsApp Business Account. Make sure the System User Token can manage this WABA.",
    });
  }

  throw new ORPCError("BAD_REQUEST", {
    message:
      "This phone number ID was not found in the provided WhatsApp Business Account.",
  });
};

const getAllWabaPhoneNumbers = async ({
  systemUserAccessToken,
  wabaId,
  searchParams,
}: {
  systemUserAccessToken: string;
  wabaId: string;
  searchParams?: Record<string, string>;
}) => {
  const url = new URL(
    `${env.WHATSAPP_CLOUD_API_URL}/v17.0/${wabaId}/phone_numbers`,
  );
  url.searchParams.set("fields", "id,display_phone_number");
  url.searchParams.set("limit", "100");
  setSearchParams(url, searchParams);

  const phoneNumbers = [];
  let nextUrl: string | undefined = url.toString();

  while (nextUrl) {
    const paginatedUrl = new URL(nextUrl);
    if (paginatedUrl.origin !== url.origin)
      throw new Error("Unexpected Meta URL");
    setSearchParams(paginatedUrl, searchParams);
    const { data, paging } = wabaPhoneNumbersResponseSchema.parse(
      await ky
        .get(paginatedUrl, {
          redirect: "error",
          headers: {
            Authorization: `Bearer ${systemUserAccessToken}`,
          },
        })
        .json(),
    );
    phoneNumbers.push(...data);
    nextUrl = paging?.next;
  }

  return phoneNumbers;
};

const isAppSubscribedToWaba = async ({
  systemUserAccessToken,
  wabaId,
  appId,
  searchParams,
}: {
  systemUserAccessToken: string;
  wabaId: string;
  appId: string;
  searchParams?: Record<string, string>;
}) => {
  const subscribedAppsUrl = new URL(
    `${env.WHATSAPP_CLOUD_API_URL}/v17.0/${wabaId}/subscribed_apps`,
  );
  setSearchParams(subscribedAppsUrl, searchParams);

  try {
    const { data } = wabaSubscribedAppsResponseSchema.parse(
      await ky
        .get(subscribedAppsUrl, {
          redirect: "error",
          headers: {
            Authorization: `Bearer ${systemUserAccessToken}`,
          },
        })
        .json(),
    );

    return data.some(
      ({ id, whatsapp_business_api_data }) =>
        (whatsapp_business_api_data?.id ?? id) === appId,
    );
  } catch (_err) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Could not read the apps subscribed to this WhatsApp Business Account.",
    });
  }
};

const subscribeAppToWaba = async ({
  systemUserAccessToken,
  wabaId,
  searchParams,
}: {
  systemUserAccessToken: string;
  wabaId: string;
  searchParams?: Record<string, string>;
}) => {
  const subscribedAppsUrl = new URL(
    `${env.WHATSAPP_CLOUD_API_URL}/v17.0/${wabaId}/subscribed_apps`,
  );
  setSearchParams(subscribedAppsUrl, searchParams);

  try {
    await ky.post(subscribedAppsUrl, {
      redirect: "error",
      retry: 0,
      timeout: 2500,
      headers: {
        Authorization: `Bearer ${systemUserAccessToken}`,
      },
    });
  } catch (_err) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Could not subscribe your Meta app to this WhatsApp Business Account. Make sure the System User Token can manage the app and this WABA.",
    });
  }
};

const setSearchParams = (url: URL, searchParams?: Record<string, string>) => {
  if (!searchParams) return;
  for (const [key, value] of Object.entries(searchParams)) {
    url.searchParams.set(key, value);
  }
};

const wabaPhoneNumberSchema = z.object({
  id: z.string(),
  display_phone_number: z.string(),
});

const wabaPhoneNumbersResponseSchema = z.object({
  data: z.array(wabaPhoneNumberSchema),
  paging: z
    .object({
      next: z.string().optional(),
    })
    .optional(),
});

const wabaSubscribedAppsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().optional(),
      whatsapp_business_api_data: z
        .object({
          id: z.string(),
        })
        .optional(),
    }),
  ),
});
