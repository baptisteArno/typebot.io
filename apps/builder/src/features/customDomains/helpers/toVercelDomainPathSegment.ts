import { ORPCError } from "@orpc/server";

const emptyOrDotSegmentRegex = /^\.{0,2}$/;

export const toVercelDomainPathSegment = (domainName: string) => {
  // Encoding leaves these values unchanged, and none is a domain name.
  if (emptyOrDotSegmentRegex.test(domainName))
    throw new ORPCError("BAD_REQUEST", {
      message:
        "This custom domain has an invalid name. Ask your instance administrator to remove it.",
    });
  return encodeURIComponent(domainName.toLowerCase());
};
