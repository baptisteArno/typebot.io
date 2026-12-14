import { ORPCError } from "@orpc/server";
import { Effect } from "effect";
import { downloadMedia } from "../downloadMedia";

export const downloadMediaOrThrowORPCError = (
  props: Parameters<typeof downloadMedia>[0],
) =>
  Effect.runPromise(
    downloadMedia(props).pipe(
      Effect.catchTags({
        InvalidWhatsAppMediaIdError: () =>
          Effect.fail(
            new ORPCError("BAD_REQUEST", { message: "Invalid media ID" }),
          ),
        WhatsAppMediaNotFoundError: () =>
          Effect.fail(
            new ORPCError("NOT_FOUND", { message: "Media not found" }),
          ),
        InvalidWhatsAppMediaResponseError: () =>
          Effect.fail(
            new ORPCError("NOT_FOUND", { message: "Media not found" }),
          ),
      }),
    ),
  );
