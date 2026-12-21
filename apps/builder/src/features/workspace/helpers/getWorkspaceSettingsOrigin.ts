import type { NextRouter } from "next/router";
import { workspaceSettingsRoute } from "../constants";
import type { WorkspaceSettingsOrigin } from "../types";

export const getWorkspaceSettingsOrigin = (
  { id, from, folderId }: NextRouter["query"],
  pathname = workspaceSettingsRoute,
): WorkspaceSettingsOrigin | undefined => {
  if (
    pathname === "/typebots/create" ||
    (pathname === workspaceSettingsRoute && from === "create")
  )
    return isFolderId(folderId)
      ? { from: "create", folderId }
      : { from: "create" };
  if (
    (pathname === "/typebots/folders/[id]" ||
      pathname === workspaceSettingsRoute) &&
    isFolderId(id)
  )
    return { id };
};

const isFolderId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w-]{1,128}$/.test(id);
