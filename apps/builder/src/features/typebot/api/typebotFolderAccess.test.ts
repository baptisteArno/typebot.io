import { beforeEach, describe, expect, it, mock } from "bun:test";
import { Plan, WorkspaceRole } from "@typebot.io/prisma/enum";
import {
  type TypebotV6,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";

process.env.SKIP_ENV_CHECK = "true";

const workspace = {
  id: "mine",
  plan: Plan.PRO,
  isSuspended: false,
  isPastDue: false,
  members: [{ userId: "me", role: WorkspaceRole.ADMIN }],
};
const folders = [
  { id: "folder", workspaceId: "mine" },
  { id: "other-folder", workspaceId: "mine" },
  { id: "foreign", workspaceId: "other" },
];
const emptyBot = typebotV6Schema.parse({
  id: "bot",
  version: "6.1",
  name: "Bot",
  workspaceId: "mine",
  groups: [],
  variables: [],
  edges: [],
  theme: {},
  settings: {},
  events: [{ id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } }],
  createdAt: new Date(),
  updatedAt: new Date(),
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
let bot: TypebotV6;

// Like Prisma, an undefined field keeps its stored or default value.
const write = (current: TypebotV6, data: Partial<TypebotV6>) =>
  typebotV6Schema.parse({
    ...current,
    ...Object.fromEntries(
      Object.entries(data).filter(([, value]) => value !== undefined),
    ),
  });

mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: { findUnique: async () => workspace },
    dashboardFolder: {
      count: async ({
        where,
      }: {
        where: { id: string; workspaceId: string };
      }) =>
        folders.filter(
          ({ id, workspaceId }) =>
            id === where.id && workspaceId === where.workspaceId,
        ).length,
      findUnique: async ({ where }: { where: { id: string } }) =>
        folders.find(({ id }) => id === where.id) ?? null,
    },
    typebot: {
      findFirst: async () => ({ ...bot, workspace, collaborators: [] }),
      findUnique: async () => null,
      create: async ({ data }: { data: Partial<TypebotV6> }) =>
        write(emptyBot, data),
      update: async ({ data }: { data: Partial<TypebotV6> }) => {
        bot = write(bot, data);
        return bot;
      },
    },
  },
}));
mock.module("@typebot.io/telemetry/trackEvents", () => ({
  trackEvents: async () => {},
}));
mock.module("@typebot.io/lib/s3/copyObjects", () => ({
  copyObjects: async () => {},
}));

const { handleCreateTypebot } = await import("./handleCreateTypebot");
const { handleImportTypebot, importTypebotInputSchema } = await import(
  "./handleImportTypebot"
);
const { handleUpdateTypebot } = await import("./handleUpdateTypebot");

const context = { user: { id: "me", email: "me@example.com" } };
const create = async (folderId?: string | null) =>
  (
    await handleCreateTypebot({
      input: { workspaceId: "mine", typebot: { folderId } },
      context,
    })
  ).typebot.folderId;
const importInto = async (folderId: string | null) =>
  (
    await handleImportTypebot({
      input: importTypebotInputSchema.parse({
        workspaceId: "mine",
        typebot: { ...emptyBot, folderId },
      }),
      context,
    })
  ).typebot.folderId;
const update = async (typebot: { folderId?: string | null; name?: string }) => {
  await handleUpdateTypebot({ input: { typebotId: "bot", typebot }, context });
  return { folderId: bot.folderId, name: bot.name };
};

describe("bot folder access", () => {
  beforeEach(() => {
    bot = { ...emptyBot, folderId: "folder" };
  });

  it.each([
    "foreign",
    "missing",
    "",
  ])('never files a bot in the folder "%s"', async (folderId) => {
    expect(await create(folderId)).toBeNull();
    expect(await importInto(folderId)).toBeNull();
    expect(await update({ folderId, name: "Saved" })).toEqual({
      folderId: "folder",
      name: "Saved",
    });
  });

  it("files, moves, renames and unfiles a bot in its own workspace", async () => {
    expect(await create("folder")).toBe("folder");
    expect(await create()).toBeNull();
    expect(await create(null)).toBeNull();
    expect(await importInto("folder")).toBe("folder");
    expect(await importInto(null)).toBeNull();
    expect(await update({ folderId: "other-folder" })).toMatchObject({
      folderId: "other-folder",
    });
    expect(await update({ name: "Renamed" })).toEqual({
      folderId: "other-folder",
      name: "Renamed",
    });
    expect(await update({ folderId: null })).toMatchObject({ folderId: null });
  });
});
