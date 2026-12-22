import { expect, it, mock } from "bun:test";

const env = { S3_FILE_DELETION_HOLD_WORKSPACE_IDS: "" };
mock.module("@typebot.io/env", () => ({ env }));
const archived = [
  { id: "preserved", workspaceId: "under-hold" },
  { id: "eligible", workspaceId: "under-hold-other" },
];
type Chunk = { id: { in: string[] } };
const primary = {
  typebot: {
    findMany: mock(
      async ({
        where,
      }: {
        where: Chunk & { workspaceId: { notIn: string[] } };
      }) =>
        archived.filter(
          (bot) =>
            where.id.in.includes(bot.id) &&
            !where.workspaceId.notIn.includes(bot.workspaceId),
        ),
    ),
  },
};
mock.module("@typebot.io/prisma", () => ({ default: primary }));
const deleted: string[] = [];
const listed: string[] = [];
mock.module("@typebot.io/prisma/withReadReplica", () => ({
  default: {
    typebot: {
      findMany: async ({
        where,
      }: {
        where: (Chunk & { results: unknown }) | { isArchived: true };
      }) => {
        if (!("results" in where)) return archived.map(({ id }) => ({ id }));
        listed.push(...where.id.in);
        return [];
      },
      deleteMany: async ({ where }: { where: Chunk }) => {
        deleted.push(...where.id.in);
      },
    },
  },
}));
const { cleanArchivedData } = await import("./cleanArchivedData");

it("rechecks the current owner before processing a stale replica listing", async () => {
  env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = " *, other ";
  await cleanArchivedData();
  expect(primary.typebot.findMany).not.toHaveBeenCalled();
  expect(deleted).toEqual([]);
  env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "other, under-hold ";
  await cleanArchivedData();
  expect(listed).toEqual(["eligible"]);
  expect(deleted).toEqual(["eligible"]);
});
