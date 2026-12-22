import { describe, expect, it } from "bun:test";
import {
  type TypebotV6,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";
import { mergeSavedTypebot } from "./mergeSavedTypebot";
import { pickTypebotToOverwriteWith } from "./pickTypebotToOverwriteWith";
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

const savedAt = new Date(1000);
const theirVersion = {
  ...typebot,
  name: "Their name",
  updatedAt: new Date(500),
};

const merge = (
  openTypebot: TypebotV6,
  savedTypebot: TypebotV6,
  lastSavedAt?: Date,
) =>
  mergeSavedTypebot({
    openTypebot,
    sentTypebot: typebot,
    savedTypebot,
    lastSavedAt,
  });

it.each([
  ["ignored its deleted folder", { folderId: null }],
  ["cleaned another field", { publicId: "cleaned" }],
])("matches the saved bot when the server %s", (_, cleaned) => {
  const saved = { ...typebot, ...cleaned, updatedAt: savedAt };
  expect(merge(typebot, saved)).toEqual(saved);
});

it("keeps edits made while the save was in flight", () => {
  const saved = { ...typebot, folderId: null, updatedAt: savedAt };
  const edited = { ...typebot, name: "Newer name" };
  expect(merge(edited, saved)).toEqual({ ...saved, name: "Newer name" });
  const previousSave = new Date(700);
  expect(
    merge({ ...edited, updatedAt: previousSave }, saved, previousSave),
  ).toEqual({ ...saved, name: "Newer name" });
});

it("keeps edits made after a refetch that landed before the save answer", () => {
  const saved = { ...typebot, updatedAt: savedAt };
  const editedAfterRefetch = { ...saved, name: "Newer name" };
  expect(merge(editedAfterRefetch, saved)).toEqual(editedAfterRefetch);
});

it("replaces a version reloaded from someone else with the saved one", () => {
  const saved = { ...typebot, updatedAt: savedAt };
  expect(merge(theirVersion, saved)).toEqual(saved);
});

it("leaves another bot opened during the save untouched", () => {
  const openedBot = { ...typebot, id: "opened-bot", folderId: "its-folder" };
  const saved = { ...typebot, updatedAt: savedAt };
  const adoptSaved = updateTypebotIfStillOpen(saved.id, (openTypebot) =>
    merge(openTypebot, saved),
  );
  // The same reference tells useUndo that nothing changed.
  expect(adoptSaved(openedBot)).toBe(openedBot);
  expect(adoptSaved(typebot)).toEqual(saved);
});

describe("overwriting after a conflict", () => {
  const pick = (openTypebot: TypebotV6 | undefined, lastSavedAt?: Date) =>
    pickTypebotToOverwriteWith({
      openTypebot,
      conflictingTypebot: typebot,
      lastSavedAt,
    }).name;

  it("sends the edits made since the conflict", () => {
    expect(pick({ ...typebot, name: "Newer name" })).toBe("Newer name");
    expect(
      pick({ ...typebot, name: "Newer name", updatedAt: savedAt }, savedAt),
    ).toBe("Newer name");
  });

  it("never sends someone else's version or another bot", () => {
    expect(pick(theirVersion)).toBe("Saved name");
    expect(pick({ ...typebot, id: "opened-bot", name: "Other bot" })).toBe(
      "Saved name",
    );
    expect(pick(undefined)).toBe("Saved name");
  });
});
