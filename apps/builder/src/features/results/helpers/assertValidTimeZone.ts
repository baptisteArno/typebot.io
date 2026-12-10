import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { isValidTimeZone } from "@typebot.io/results/isValidTimeZone";

export const assertValidTimeZone = (timeZone: string | undefined) => {
  if (timeZone === undefined || isValidTimeZone(timeZone)) return;
  throw new RejectedRequestORPCError("BAD_REQUEST", {
    message: `Invalid time zone "${timeZone}". Use an IANA time zone name such as "Europe/Paris".`,
  });
};
