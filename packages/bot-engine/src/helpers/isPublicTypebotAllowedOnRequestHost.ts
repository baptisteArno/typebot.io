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
  // Exact hostname match: a custom domain such as typebot.company.com must not
  // be mistaken for the typebot.co viewer host.
  if (
    [requestHost.host, requestHost.forwardedHost].some((hostHeader) => {
      const hostname = parseHostname(hostHeader);
      return isDefined(hostname) && typebotHostnames.includes(hostname);
    })
  )
    return true;

  const requestHostname = parseHostname(
    requestHost.forwardedHost ?? requestHost.host,
  );
  if (!requestHostname) return true;

  if (
    typebotCustomDomain &&
    parseHostname(typebotCustomDomain) === requestHostname
  )
    return true;

  const registeredCustomDomain = await prisma.customDomain.findUnique({
    where: { name: requestHostname },
    select: { name: true },
  });

  return !registeredCustomDomain;
};

const parseHostname = (hostOrDomain: string | undefined) =>
  hostOrDomain
    ?.split(",")[0]
    ?.trim()
    .split("/")[0]
    ?.split(":")[0]
    ?.toLowerCase() || undefined;
