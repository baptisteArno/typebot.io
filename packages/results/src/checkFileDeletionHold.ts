import { isFileDeletionOnHold } from "@typebot.io/lib/s3/isFileDeletionOnHold";

// Check before archiving and again on retry, as a hold can be added while
// a store is offline. No object names or workspace IDs in operator logs.
export const checkFileDeletionHold = (workspaceId: string) => {
  if (isFileDeletionOnHold(workspaceId))
    throw new Error("File deletion paused for retention");
};
