export const workspaceSettingsRoute = "/w/[workspaceId]/settings/[[...tab]]";

export const workspaceSettingsTabs = [
  "account",
  "preferences",
  "credentials",
  "general",
  "members",
  "spaces",
  "billing",
] as const;
