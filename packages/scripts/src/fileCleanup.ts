import { retryFileDeletions } from "@typebot.io/results/retryFileDeletions";
import { confirmAction, runScript } from "./cli";

runScript(async () => {
  if (!(await confirmAction({ message: "Retry pending file deletions?" })))
    return;
  const count = await retryFileDeletions();
  console.log(`Processed ${count} pending file deletions.`);
});
