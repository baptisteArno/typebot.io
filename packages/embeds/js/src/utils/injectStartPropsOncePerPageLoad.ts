import type { StartPropsToInject } from "@typebot.io/chat-api/clientSideAction";
import {
  injectCustomHeadCode,
  isDefined,
  isNotEmpty,
} from "@typebot.io/lib/utils";
import { initGoogleAnalytics } from "../lib/gtag";
import { gtmBodyElement } from "../lib/gtm";
import { initPixel } from "../lib/pixel";

const injectedStartProps = new Set<string>();

export const injectStartPropsOncePerPageLoad = (
  startPropsToInject: StartPropsToInject,
) => {
  const key = JSON.stringify(startPropsToInject);
  if (injectedStartProps.has(key)) return;
  injectedStartProps.add(key);

  const customHeadCode = startPropsToInject.customHeadCode;
  if (isNotEmpty(customHeadCode)) injectCustomHeadCode(customHeadCode);
  const gtmId = startPropsToInject.gtmId;
  if (isNotEmpty(gtmId)) document.body.prepend(gtmBodyElement(gtmId));
  const googleAnalyticsId = startPropsToInject.googleAnalyticsId;
  if (isNotEmpty(googleAnalyticsId)) initGoogleAnalytics(googleAnalyticsId);
  const pixelIds = startPropsToInject.pixelIds;
  if (isDefined(pixelIds)) initPixel(pixelIds);
};
