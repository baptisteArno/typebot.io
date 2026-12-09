import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { Effect } from "effect";
import { HTTPError } from "ky";
import { z } from "zod";
import {
  dialog360AuthHeaderName,
  dialog360BaseUrl,
  whatsAppMediaIdPattern,
} from "./constants";
import {
  InvalidWhatsAppMediaIdError,
  InvalidWhatsAppMediaResponseError,
  WhatsAppMediaNotFoundError,
  WhatsAppMediaRequestError,
} from "./whatsAppMediaErrors";

type Props = {
  mediaId: string;
  credentials: WhatsAppCredentials["data"];
};

export const downloadMedia = Effect.fn("downloadMedia")(function* ({
  mediaId,
  credentials,
}: Props) {
  if (!whatsAppMediaIdPattern.test(mediaId))
    return yield* new InvalidWhatsAppMediaIdError();

  if (credentials.provider === "360dialog") {
    const authHeaders = { [dialog360AuthHeaderName]: credentials.apiKey };
    const mediaObject = yield* getMediaObject(
      `${dialog360BaseUrl}/${mediaId}`,
      authHeaders,
    );
    const mediaPathNameWithQueryParams =
      mediaObject.url.pathname + mediaObject.url.search;
    const file = yield* getMediaFile(
      `${dialog360BaseUrl}${mediaPathNameWithQueryParams}`,
      authHeaders,
    );
    return { file, mimeType: mediaObject.mimeType };
  }

  const authHeaders = {
    Authorization: `Bearer ${credentials.systemUserAccessToken}`,
  };
  const mediaObject = yield* getMediaObject(
    `${env.WHATSAPP_CLOUD_API_URL}/v17.0/${mediaId}`,
    authHeaders,
  );
  if (
    mediaObject.url.protocol !== "https:" ||
    mediaObject.url.hostname !== metaMediaDownloadHostname
  )
    return yield* new InvalidWhatsAppMediaResponseError({
      message: `Media URL host is not ${metaMediaDownloadHostname}`,
    });

  const file = yield* getMediaFile(mediaObject.url, {
    ...authHeaders,
    "User-Agent":
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  });
  return { file, mimeType: mediaObject.mimeType };
});

const getMediaObject = Effect.fn("getMediaObject")(function* (
  mediaObjectUrl: string,
  headers: Record<string, string>,
) {
  const mediaObjectResponseBody = yield* Effect.tryPromise({
    try: () => ky.get(mediaObjectUrl, { headers }).json<unknown>(),
    catch: toMediaRequestError,
  });
  const parsedMediaObject = mediaObjectSchema.safeParse(
    mediaObjectResponseBody,
  );
  if (!parsedMediaObject.success)
    return yield* new InvalidWhatsAppMediaResponseError({
      message: "Response is not a media object",
    });
  return {
    url: new URL(parsedMediaObject.data.url),
    mimeType: parsedMediaObject.data.mime_type,
  };
});

const getMediaFile = (
  mediaFileUrl: string | URL,
  headers: Record<string, string>,
) =>
  Effect.tryPromise({
    try: async () =>
      Buffer.from(await ky.get(mediaFileUrl, { headers }).arrayBuffer()),
    catch: toMediaRequestError,
  });

const toMediaRequestError = (error: unknown) =>
  error instanceof HTTPError &&
  unknownMediaStatusCodes.includes(error.response.status)
    ? new WhatsAppMediaNotFoundError()
    : new WhatsAppMediaRequestError({ cause: error });

const mediaObjectSchema = z.object({
  url: z.url(),
  mime_type: z.string(),
});

const metaMediaDownloadHostname = "lookaside.fbsbx.com";

const unknownMediaStatusCodes = [400, 404];
