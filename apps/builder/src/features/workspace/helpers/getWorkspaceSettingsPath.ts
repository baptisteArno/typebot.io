import type { WorkspaceSettingsOrigin, WorkspaceSettingsTab } from "../types";

export const getWorkspaceSettingsPath = (
  workspaceId: string,
  tab: WorkspaceSettingsTab,
  origin?: WorkspaceSettingsOrigin,
) => {
  const path = `/w/${encodeURIComponent(workspaceId)}/settings/${tab}`;
  return origin ? `${path}?${new URLSearchParams(origin)}` : path;
};
