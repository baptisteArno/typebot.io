import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { createToastORPCError } from "@typebot.io/lib/createToastORPCError";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import type { ToastErrorData } from "@typebot.io/lib/toastErrorData";
import { HTTPError } from "ky";

// For Meta calls made with the user's own system user token: a 4xx from Meta
// means the token, its permissions or the IDs given are wrong.
export const createMetaUserTokenORPCError = async (err: unknown) => {
  if (
    !(err instanceof HTTPError) ||
    err.response.status < 400 ||
    err.response.status >= 500
  )
    return createToastORPCError(err);
  const { details } = await parseUnknownError({ err });
  return new RejectedRequestORPCError("BAD_REQUEST", {
    message: `Meta rejected the request (${err.response.status}). Check your system user token and its permissions.`,
    // No `cause`: ky's error holds the request, with the user's token in its
    // Authorization header or URL.
    data: { details } satisfies ToastErrorData,
  });
};
