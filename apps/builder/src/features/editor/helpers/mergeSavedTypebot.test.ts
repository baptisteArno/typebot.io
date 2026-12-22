import { expect, it } from "bun:test";
import { typebotV6Schema } from "@typebot.io/typebot/schemas/typebot";
import { mergeSavedTypebot } from "./mergeSavedTypebot";
import { updateTypebotIfStillOpen } from "./updateTypebotIfStillOpen";

const typebot = typebotV6Schema.parse({
  id: "bot",
  version: "6.1",
  name: "Saved name",
  workspaceId: "workspace",
  groups: [],
  variables: [],
  edges: [],
  theme: {},
  settings: {},
  events: [{ id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } }],
  createdAt: new Date(0),
  updatedAt: new Date(0),
  icon: null,
  folderId: "deleted-folder",
  publicId: null,
  customDomain: null,
  resultsTablePreferences: null,
  selectedThemeTemplateId: null,
  whatsAppCredentialsId: null,
  riskLevel: null,
  spaceId: null,
  isArchived: false,
  isClosed: false,
});

it("matches the saved bot when the server ignored its deleted folder", () => {
  const saved = { ...typebot, folderId: null, updatedAt: new Date(1000) };
  expect(mergeSavedTypebot(typebot, saved)).toEqual(saved);
});

it("keeps edits made while the save was in flight", () => {
  const saved = { ...typebot, updatedAt: new Date(1000) };
  expect(
    mergeSavedTypebot({ ...typebot, name: "Newer name" }, saved),
  ).toMatchObject({ name: "Newer name", updatedAt: new Date(1000) });
});

it("leaves another bot opened during the save untouched", () => {
  const openedBot = { ...typebot, id: "opened-bot", folderId: "its-folder" };
  const saved = { ...typebot, updatedAt: new Date(1000) };
  const adoptSaved = updateTypebotIfStillOpen(saved.id, (current) =>
    mergeSavedTypebot(current, saved),
  );
  // The same reference tells useUndo that nothing changed.
  expect(adoptSaved(openedBot)).toBe(openedBot);
  expect(adoptSaved(typebot)).toEqual(saved);
});
