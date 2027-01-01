import { createHash } from "node:crypto";
import { getMediaIdFromCache } from "@typebot.io/bot-engine/mediaCache/getMediaIdFromCache";
import { insertMediaIdToCache } from "@typebot.io/bot-engine/mediaCache/insertMediaIdToCache";
import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import { safeKy } from "@typebot.io/lib/ky";
import { ChatProvider } from "@typebot.io/prisma/enum";
import ky from "ky";
import { dialog360AuthHeaderName, dialog360BaseUrl } from "./constants";

export type UploadMediaCache = {
  credentials: WhatsAppCredentials["data"];
  publicTypebotId: string;
};

/**
 * Uploads the file behind a URL to WhatsApp and returns its media ID, so the message
 * can be sent without waiting for WhatsApp to fetch the file.
 *
 * The file is downloaded on every call. WhatsApp receives it again only when it has no
 * unexpired media ID for the same bot and provider.
 *
 * @returns The media ID, or null if the download or the upload fails
 */
export const getOrUploadMedia = async ({
  url,
  cache,
}: {
  url: string;
  cache: UploadMediaCache;
}): Promise<string | null> => {
  try {
    // Download the media file from the URL
    const response = await safeKy.get(url);
    const arrayBuffer = await response.arrayBuffer();

    // Get the MIME type from the response headers
    const mimeType =
      response.headers.get("content-type") ?? "application/octet-stream";

    // A URL does not identify a file, so only identical files share a media ID.
    const fileHash = hashFile({ content: arrayBuffer, mimeType });
    const provider =
      cache.credentials.provider === "360dialog"
        ? ChatProvider.DIALOG360
        : ChatProvider.WHATSAPP;
    const cachedMediaId = await getMediaIdFromCache({
      fileHash,
      provider,
      publicTypebotId: cache.publicTypebotId,
    });
    if (cachedMediaId) return cachedMediaId;

    // Upload to WhatsApp
    const formData = new FormData();
    const fileBlob = new Blob([arrayBuffer], { type: mimeType });
    formData.append("file", fileBlob);
    formData.append("type", mimeType);
    formData.append("messaging_product", "whatsapp");

    let mediaId: string;

    if (cache.credentials.provider === "360dialog") {
      const response = await ky
        .post(`${dialog360BaseUrl}/media`, {
          headers: {
            [dialog360AuthHeaderName]: cache.credentials.apiKey,
          },
          body: formData,
          timeout: false,
        })
        .json<{ id: string }>();

      mediaId = response.id;
    } else {
      const response = await ky
        .post(
          `${env.WHATSAPP_CLOUD_API_URL}/v21.0/${cache.credentials.phoneNumberId}/media`,
          {
            headers: {
              Authorization: `Bearer ${cache.credentials.systemUserAccessToken}`,
            },
            body: formData,
            timeout: false,
          },
        )
        .json<{ id: string }>();

      mediaId = response.id;
    }

    insertMediaIdToCache({
      fileHash,
      mediaId,
      provider,
      publicTypebotId: cache.publicTypebotId,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30), // 30 days
    });

    return mediaId;
  } catch (error) {
    // If upload fails, we'll fall back to using the original approach
    console.warn("Failed to upload media to WhatsApp:", error);
    return null;
  }
};

const hashFile = ({
  content,
  mimeType,
}: {
  content: ArrayBuffer;
  mimeType: string;
}) =>
  createHash("sha256")
    .update(`${mimeType}\0`)
    .update(new Uint8Array(content))
    .digest("hex");
