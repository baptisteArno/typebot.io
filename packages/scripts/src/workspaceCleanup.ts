import { cancelDeletedWorkspaceSubscriptions } from "@typebot.io/billing/helpers/cancelDeletedWorkspaceSubscriptions";
import { removeWorkspaceObjectsOrThrow } from "@typebot.io/lib/s3/removeObjectsRecursively";
import { retryWorkspaceCleanups } from "@typebot.io/workspaces/application/retryWorkspaceCleanups";
import { runScript } from "./cli";

export const main = async () => {
  await retryWorkspaceCleanups({
    cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
    removeObjects: removeWorkspaceObjectsOrThrow,
  });
};

runScript(main);
