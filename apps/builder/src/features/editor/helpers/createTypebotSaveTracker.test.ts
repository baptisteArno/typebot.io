import { beforeEach, expect, it } from "bun:test";
import {
  type TypebotV6,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";
import { createTypebotSaveTracker } from "./createTypebotSaveTracker";

let closedToasts: string[];
let tracker: ReturnType<typeof createTypebotSaveTracker>;

beforeEach(() => {
  closedToasts = [];
  tracker = createTypebotSaveTracker((id) => {
    closedToasts.push(id);
  });
});

const firstEdit = createTypebot("First edit", new Date(1000));
const secondEdit = createTypebot("Second edit", new Date(1000));
const theirVersion = createTypebot("Their version", new Date(2000));
const editOnTheirVersion = createTypebot("Edit on theirs", new Date(2000));
const saved = (typebot: TypebotV6, updatedAt: Date) => ({
  ...typebot,
  updatedAt,
});

it("ignores a save that fails after a later one succeeded", () => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(secondEdit);
  tracker.completeSave(second, saved(secondEdit, new Date(3000)));
  expect(tracker.failSave(first, "bot")).toBe("included in a later save");
  expect(tracker.reopenUnsavedTypebot("bot")).toBeUndefined();
});

it("ignores a save that fails while a later one is pending", () => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(secondEdit);
  expect(tracker.failSave(first, "bot")).toBe("included in a later save");
  expect(tracker.failSave(second, "bot")).toBe("latest");
});

it("reports every failed save made before someone else's version was edited", () => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(secondEdit);
  tracker.markReplacedOnScreen(theirVersion);
  const third = tracker.startSave(editOnTheirVersion);
  tracker.completeSave(third, saved(editOnTheirVersion, new Date(6000)));
  expect(tracker.failSave(first, "bot")).toBe("missing from later saves");
  expect(tracker.failSave(second, "bot")).toBe("missing from later saves");
});

it("tracks the saves of each bot separately", () => {
  const first = tracker.startSave(firstEdit);
  tracker.startSave({ ...secondEdit, id: "other-bot" });
  expect(tracker.failSave(first, "bot")).toBe("latest");
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(firstEdit);
});

it("gives back failed edits until the bot is saved", () => {
  tracker.failSave(tracker.startSave(firstEdit), "bot");
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(firstEdit);
  const retry = tracker.startSave(firstEdit);
  tracker.completeSave(retry, saved(firstEdit, new Date(3000)));
  expect(tracker.reopenUnsavedTypebot("bot")).toBeUndefined();
});

it.each([
  "before",
  "after",
])("keeps failed edits newer than an earlier save that succeeds %s the failure", (order) => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(secondEdit);
  if (order === "after") tracker.failSave(second, "bot");
  tracker.completeSave(first, saved(firstEdit, new Date(3000)));
  if (order === "before") tracker.failSave(second, "bot");
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(
    saved(secondEdit, new Date(3000)),
  );
});

it("never moves unsaved edits back to an older version", () => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(firstEdit);
  tracker.startSave(secondEdit);
  tracker.completeSave(second, saved(firstEdit, new Date(4000)));
  tracker.completeSave(first, saved(firstEdit, new Date(3000)));
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(
    saved(secondEdit, new Date(4000)),
  );
});

it("keeps the version of edits that do not follow the completed save", () => {
  const first = tracker.startSave(firstEdit);
  tracker.markReplacedOnScreen(theirVersion);
  tracker.startSave(editOnTheirVersion);
  tracker.completeSave(first, saved(firstEdit, new Date(3000)));
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(editOnTheirVersion);
});

it("forgets edits undone by hand and closes their toast", () => {
  const first = tracker.startSave(firstEdit);
  tracker.setFailureToast("bot", "toast");
  tracker.forgetEditsUndoneOnScreen("bot");
  expect(tracker.failSave(first, "bot")).toBe("included in a later save");
  expect(tracker.reopenUnsavedTypebot("bot")).toBeUndefined();
  expect(closedToasts).toEqual(["toast"]);
});

it("keeps edits that another version replaced on screen", () => {
  tracker.startSave(firstEdit);
  tracker.setFailureToast("bot", "toast");
  tracker.markReplacedOnScreen(theirVersion);
  tracker.forgetEditsUndoneOnScreen("bot");
  expect(tracker.reopenUnsavedTypebot("bot")).toEqual(firstEdit);
  expect(closedToasts).toEqual([]);
});

it("saves the open bot again only when it still shows the failed edits", () => {
  const openTypebot = createTypebot("Newer edit", new Date(1000));
  tracker.failSave(tracker.startSave(firstEdit), "bot");
  expect(tracker.pickTypebotToSaveAgain("bot", openTypebot)).toBe(openTypebot);
  expect(
    tracker.pickTypebotToSaveAgain("bot", { ...openTypebot, id: "other-bot" }),
  ).toEqual(firstEdit);
  expect(tracker.pickTypebotToSaveAgain("bot", undefined)).toEqual(firstEdit);
  tracker.markReplacedOnScreen(theirVersion);
  expect(tracker.pickTypebotToSaveAgain("bot", openTypebot)).toEqual(firstEdit);
});

it("considers failed edits on screen again once the bot is reopened or retried", () => {
  const openTypebot = createTypebot("Newer edit", new Date(1000));
  tracker.failSave(tracker.startSave(firstEdit), "bot");
  tracker.markReplacedOnScreen(theirVersion);
  tracker.reopenUnsavedTypebot("bot");
  expect(tracker.pickTypebotToSaveAgain("bot", openTypebot)).toBe(openTypebot);

  tracker.markReplacedOnScreen(theirVersion);
  tracker.pickTypebotToSaveAgain("bot", undefined);
  expect(tracker.pickTypebotToSaveAgain("bot", openTypebot)).toBe(openTypebot);
});

it("keeps failed edits on screen when their own content is reloaded", () => {
  const openTypebot = createTypebot("Newer edit", new Date(3000));
  tracker.failSave(tracker.startSave(firstEdit), "bot");
  tracker.markReplacedOnScreen(saved(firstEdit, new Date(3000)));
  expect(tracker.pickTypebotToSaveAgain("bot", openTypebot)).toBe(openTypebot);
});

it("remembers the latest save date of each bot", () => {
  const first = tracker.startSave(firstEdit);
  const second = tracker.startSave(secondEdit);
  tracker.completeSave(second, saved(secondEdit, new Date(3000)));
  tracker.completeSave(first, saved(firstEdit, new Date(2000)));
  expect(tracker.getLastSavedAt("bot")).toEqual(new Date(3000));
  expect(tracker.getLastSavedAt("other-bot")).toBeUndefined();
});

it("closes the failure toast of a bot once when it is saved again", () => {
  tracker.setFailureToast("bot", "bot-toast");
  tracker.setFailureToast("other-bot", "other-bot-toast");
  tracker.startSave(firstEdit);
  tracker.startSave(secondEdit);
  expect(closedToasts).toEqual(["bot-toast"]);
});

function createTypebot(name: string, updatedAt: Date): TypebotV6 {
  return typebotV6Schema.parse({
    id: "bot",
    version: "6.1",
    name,
    workspaceId: "workspace",
    groups: [],
    variables: [],
    edges: [],
    theme: {},
    settings: {},
    events: [{ id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } }],
    createdAt: new Date(0),
    updatedAt,
    icon: null,
    folderId: null,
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
}
