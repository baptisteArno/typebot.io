import { createBlock } from "@typebot.io/forge";
import { findBuyersNow } from "./actions/findBuyersNow";
import { findContactDetails } from "./actions/findContactDetails";
import { getRecentResearch } from "./actions/getRecentResearch";
import { getSnapshot } from "./actions/getSnapshot";
import { scanForMentions } from "./actions/scanForMentions";
import { sourceCheck } from "./actions/sourceCheck";
import { auth } from "./auth";
import { MentionFoxLogo } from "./logo";

export const mentionfoxBlock = createBlock({
  id: "mentionfox",
  name: "MentionFox",
  tags: ["data", "enrichment"],
  LightLogo: MentionFoxLogo,
  auth,
  actions: [
    getSnapshot,
    sourceCheck,
    findContactDetails,
    findBuyersNow,
    scanForMentions,
    getRecentResearch,
  ],
  docsUrl: "https://mentionfox.com/mcp?ref=typebot",
});
