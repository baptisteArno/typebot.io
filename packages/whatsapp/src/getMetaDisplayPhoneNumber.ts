import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";

export const getMetaDisplayPhoneNumber = async ({
  phoneNumberId,
  systemUserAccessToken,
}: {
  phoneNumberId: string;
  systemUserAccessToken: string;
}) => {
  const { display_phone_number } = await ky
    .get(`${env.WHATSAPP_CLOUD_API_URL}/v17.0/${phoneNumberId}`, {
      headers: { Authorization: `Bearer ${systemUserAccessToken}` },
    })
    .json<{ display_phone_number: string }>();
  return display_phone_number;
};
