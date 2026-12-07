import { env } from "@typebot.io/env";
import { isDefined } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import type { RequestHost } from "./isRequestOnViewerHost";

// A registered custom domain only serves the published bots attached to it.
// Typebot hosts (viewer and chat API URLs) and unregistered hosts keep serving every public bot.
export const isPublicTypebotAllowedOnRequestHost = async ({
  requestHost,
  typebotCustomDomain,
}: {
  requestHost: RequestHost | undefined;
  typebotCustomDomain: string | null;
}) => {
  if (!requestHost?.host && !requestHost?.forwardedHost) return true;

  const typebotHostnames = [
    ...env.NEXT_PUBLIC_VIEWER_URL,
    env.NEXT_PUBLIC_CHAT_API_URL,
  ]
    .filter(isDefined)
    .map((url) => parseHostname(url.split("//")[1]))
    .filter(isDefined);
  const typebotCustomDomainHostname = parseHostname(
    typebotCustomDomain ?? undefined,
  );

  // Both headers are checked because X-Forwarded-Host can be client-supplied
  // when no proxy overwrites it: a foreign registered custom domain in either
  // one rejects the bot. Hostnames are matched exactly, so a custom domain such
  // as typebot.company.com is never mistaken for the typebot.co viewer host.
  const hostnamesToCheck = [
    ...new Set(
      [requestHost.host, requestHost.forwardedHost]
        .map(parseHostname)
        .filter(isDefined),
    ),
  ].filter(
    (hostname) =>
      !typebotHostnames.includes(hostname) &&
      hostname !== typebotCustomDomainHostname,
  );
  if (hostnamesToCheck.length === 0) return true;

  const foreignRegisteredCustomDomain = await prisma.customDomain.findFirst({
    where: { name: { in: hostnamesToCheck } },
    select: { name: true },
  });

  return !foreignRegisteredCustomDomain;
};

const parseHostname = (hostOrDomain: string | undefined) =>
  hostOrDomain
    ?.split(",")[0]
    ?.trim()
    .split("/")[0]
    ?.split(":")[0]
    ?.toLowerCase() || undefined;
