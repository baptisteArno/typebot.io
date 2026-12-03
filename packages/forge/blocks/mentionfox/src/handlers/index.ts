import { findBuyersNowHandler } from "./findBuyersNowHandler";
import { findContactDetailsHandler } from "./findContactDetailsHandler";
import { getRecentResearchHandler } from "./getRecentResearchHandler";
import { getSnapshotHandler } from "./getSnapshotHandler";
import { scanForMentionsHandler } from "./scanForMentionsHandler";
import { sourceCheckHandler } from "./sourceCheckHandler";

export default [
  getSnapshotHandler,
  sourceCheckHandler,
  findContactDetailsHandler,
  findBuyersNowHandler,
  scanForMentionsHandler,
  getRecentResearchHandler,
];
