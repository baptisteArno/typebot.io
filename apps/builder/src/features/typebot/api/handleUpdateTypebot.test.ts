import { beforeEach, describe, expect, it, mock } from "bun:test";
import { Plan, WorkspaceRole } from "@typebot.io/prisma/enum";
import {
  type TypebotV6,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";

process.env.SKIP_ENV_CHECK = "true";

const registeredDomains = ["bots.example.com", "other.example.com"];
const initialBot = typebotV6Schema.parse({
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
let plan: Plan;

mock.module("@typebot.io/prisma", () => ({
  default: {
    customDomain: {
      count: async ({
        where,
      }: {
        where: { name: string; workspaceId: string };
      }) =>
        where.workspaceId === "mine" && registeredDomains.includes(where.name)
          ? 1
          : 0,
    },
    typebot: {
      count: async ({ where }: { where: { customDomain: string } }) =>
        bot.customDomain === where.customDomain ? 1 : 0,
      findFirst: async () => ({
        ...bot,
        workspace: {
          id: "mine",
          plan,
          isSuspended: false,
          isPastDue: false,
          members: [{ userId: "me", role: WorkspaceRole.ADMIN }],
        },
        collaborators: [],
      }),
      // Like Prisma, an undefined field keeps its stored value.
      update: async ({ data }: { data: Partial<TypebotV6> }) => {
        bot = typebotV6Schema.parse({
          ...bot,
          ...Object.fromEntries(
            Object.entries(data).filter(([, value]) => value !== undefined),
          ),
        });
        return bot;
      },
    },
  },
}));

const { handleUpdateTypebot } = await import("./handleUpdateTypebot");

const update = async (
  typebot: Partial<Pick<TypebotV6, "name" | "customDomain">>,
) => {
  await handleUpdateTypebot({
    input: { typebotId: "bot", typebot },
    context: { user: { id: "me" } },
  });
  return { name: bot.name, customDomain: bot.customDomain };
};

describe("custom domain of an updated bot", () => {
  beforeEach(() => {
    plan = Plan.FREE;
    bot = { ...initialBot, customDomain: "bots.example.com/sales" };
  });

  it.each([
    { plan: Plan.FREE, current: null },
    { plan: Plan.STARTER, current: null },
    { plan: Plan.FREE, current: "bots.example.com" },
    { plan: Plan.STARTER, current: "bots.example.com" },
  ])("refuses another domain on the $plan plan when the bot has $current", async ({
    plan: workspacePlan,
    current,
  }) => {
    plan = workspacePlan;
    bot = { ...initialBot, customDomain: current };

    await expect(
      update({ name: "Renamed", customDomain: "other.example.com" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message:
        "Adding a custom domain requires the Pro plan or above. Upgrade your workspace, or save this bot without the new domain",
    });
    expect(bot).toMatchObject({ name: "Bot", customDomain: current });
  });

  it("keeps the domain in service when saving without the Pro plan", async () => {
    expect(
      await update({ name: "Saved", customDomain: "bots.example.com/sales" }),
    ).toEqual({ name: "Saved", customDomain: "bots.example.com/sales" });
    expect(await update({ name: "Renamed" })).toEqual({
      name: "Renamed",
      customDomain: "bots.example.com/sales",
    });
  });

  it.each([
    "bots.example.com/support",
    "bots.example.com",
    null,
  ])("changes the path or removes the domain without the Pro plan: %s", async (customDomain) => {
    expect(await update({ customDomain })).toMatchObject({ customDomain });
  });

  it("sets a registered domain on the Pro plan", async () => {
    plan = Plan.PRO;
    bot = initialBot;

    expect(await update({ customDomain: "other.example.com" })).toMatchObject({
      customDomain: "other.example.com",
    });
  });
});
