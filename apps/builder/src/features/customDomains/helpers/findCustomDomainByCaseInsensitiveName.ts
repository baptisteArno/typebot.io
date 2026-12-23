import type { Prisma } from "@typebot.io/prisma/types";

// The API lists names lowercased, but older rows can hold uppercase letters.
export const findCustomDomainByCaseInsensitiveName = (
  customDomains: Pick<Prisma.CustomDomain, "name">[],
  name: string,
) =>
  customDomains.find(
    (customDomain) => customDomain.name.toLowerCase() === name.toLowerCase(),
  );
