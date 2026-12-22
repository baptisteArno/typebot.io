import { env } from "@typebot.io/env";

export const isFileDeletionOnHold = (workspaceId: string) =>
  fileDeletionHolds().some((id) => id === "*" || id === workspaceId);

export const fileDeletionHolds = () =>
  env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS?.split(",")
    .map((id) => id.trim())
    .filter(Boolean) ?? [];
