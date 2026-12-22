import { env } from "@typebot.io/env";

// Check before archiving and again on retry, as a hold can be added while
// a store is offline. No object names or workspace IDs in operator logs.
export const checkFileDeletionHold = (workspaceId: string) => {
  if (
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS?.split(",").some(
      (id) => id.trim() === workspaceId,
    )
  )
    throw new Error("File deletion paused for retention");
};
