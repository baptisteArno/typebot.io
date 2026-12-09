import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { HTTPError } from "ky";
import { z } from "zod";
import {
  dialog360AuthHeaderName,
  dialog360BaseUrl,
  metaMediaDownloadHostname,
  whatsAppMediaIdPattern,
} from "./constants";
import {
  InvalidWhatsAppMediaIdError,
  InvalidWhatsAppMediaResponseError,
  WhatsAppMediaNotFoundError,
} from "./whatsAppMediaErrors";

type Props = {
  mediaId: string;
  credentials: WhatsAppCredentials["data"];
};

export const downloadMedia = async ({
  mediaId,
  credentials,
}: Props): Promise<{ file: Buffer; mimeType: string }> => {
  if (!whatsAppMediaIdPattern.test(mediaId))
    throw new InvalidWhatsAppMediaIdError();

  if (credentials.provider === "360dialog") {
    const authHeaders = { [dialog360AuthHeaderName]: credentials.apiKey };
    const mediaObject = await getMediaObject(
      `${dialog360BaseUrl}/${mediaId}`,
      authHeaders,
    );
    const mediaPathNameWithQueryParams =
      mediaObject.url.pathname + mediaObject.url.search;

    return {
      file: Buffer.from(
        await ky
          .get(`${dialog360BaseUrl}${mediaPathNameWithQueryParams}`, {
            headers: authHeaders,
          })
          .arrayBuffer(),
      ),
      mimeType: mediaObject.mimeType,
    };
  }

  const authHeaders = {
    Authorization: `Bearer ${credentials.systemUserAccessToken}`,
  };
  const mediaObject = await getMediaObject(
    `${env.WHATSAPP_CLOUD_API_URL}/v17.0/${mediaId}`,
    authHeaders,
  );
  if (
    mediaObject.url.protocol !== "https:" ||
    mediaObject.url.hostname !== metaMediaDownloadHostname
  )
    throw new InvalidWhatsAppMediaResponseError({
      reason: `Media URL host is not ${metaMediaDownloadHostname}`,
    });

  return {
    file: Buffer.from(
      await ky
        .get(mediaObject.url, {
          headers: {
            ...authHeaders,
            "User-Agent":
              "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
          },
        })
        .arrayBuffer(),
    ),
    mimeType: mediaObject.mimeType,
  };
};

const mediaObjectSchema = z.object({
  url: z.url(),
  mime_type: z.string(),
});

const getMediaObject = async (
  mediaObjectUrl: string,
  headers: Record<string, string>,
) => {
  let mediaObjectResponseBody: unknown;
  try {
    mediaObjectResponseBody = await ky
      .get(mediaObjectUrl, { headers })
      .json<unknown>();
  } catch (error) {
    if (
      error instanceof HTTPError &&
      unknownMediaStatusCodes.includes(error.response.status)
    )
      throw new WhatsAppMediaNotFoundError();
    throw error;
  }

  const parsedMediaObject = mediaObjectSchema.safeParse(
    mediaObjectResponseBody,
  );
  if (!parsedMediaObject.success)
    throw new InvalidWhatsAppMediaResponseError({
      reason: "Response is not a media object",
    });

  return {
    url: new URL(parsedMediaObject.data.url),
    mimeType: parsedMediaObject.data.mime_type,
  };
};

const unknownMediaStatusCodes = [400, 404];
