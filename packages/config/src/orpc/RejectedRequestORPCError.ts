import { ORPCError } from "@orpc/server";

/**
 * A request rejected because of the caller's own input or third-party
 * credentials, that should stay traceable: the builder's Sentry middleware
 * reports it as a warning, while a plain 4xx ORPCError isn't reported at all.
 * Use it where such failures used to surface as 500s or look suspicious.
 */
export class RejectedRequestORPCError<
  TCode extends "BAD_REQUEST" | "NOT_FOUND",
  TData,
> extends ORPCError<TCode, TData> {}
