import type { Prisma } from "@typebot.io/prisma/types";
import type { workspaceSettingsTabs } from "./constants";

export type Member = Prisma.MemberInWorkspace & {
  name: string | null;
  image: string | null;
  email: string | null;
};

export type WorkspaceSettingsTab = (typeof workspaceSettingsTabs)[number];
export type WorkspaceSettingsOrigin =
  | { id: string }
  | { from: "create"; folderId?: string };
