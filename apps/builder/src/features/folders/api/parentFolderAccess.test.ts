import { beforeEach, describe, expect, it, mock } from "bun:test";

type Folder = {
  id: string;
  workspaceId: string;
  name: string;
  parentFolderId: string | null;
};
let folders: Folder[];

const find = ({ id, workspaceId }: { id: string; workspaceId: string }) =>
  folders.find((f) => f.id === id && f.workspaceId === workspaceId) ?? null;

mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        plan: "PRO",
        members: where.id === "mine" ? [{ userId: "me", role: "MEMBER" }] : [],
      }),
    },
    dashboardFolder: {
      findUnique: async ({
        where,
      }: {
        where: { id: string; workspaceId: string };
      }) => find(where),
      create: async ({ data }: { data: Partial<Folder> }) => {
        const folder = {
          id: "new",
          workspaceId: data.workspaceId ?? "",
          name: data.name ?? "",
          parentFolderId: data.parentFolderId ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        folders.push(folder);
        return folder;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string; workspaceId: string };
        data: Partial<Folder>;
      }) => {
        const folder = find(where);
        if (!folder) throw new Error("Folder not found");
        if (data.name !== undefined) folder.name = data.name;
        if (data.parentFolderId !== undefined)
          folder.parentFolderId = data.parentFolderId;
        return { ...folder, createdAt: new Date(), updatedAt: new Date() };
      },
    },
  },
}));
mock.module("@typebot.io/telemetry/trackEvents", () => ({
  trackEvents: async () => {},
}));
const { handleCreateFolder } = await import("./handleCreateFolder");
const { handleUpdateFolder } = await import("./handleUpdateFolder");

const context = { user: { id: "me" } };
const create = (parentFolderId?: string) =>
  handleCreateFolder({
    input: { workspaceId: "mine", folderName: "New", parentFolderId },
    context,
  });
const update = (folder: { name?: string; parentFolderId?: string | null }) =>
  handleUpdateFolder({
    input: { workspaceId: "mine", folderId: "child", folder },
    context,
  });

describe("parent folder access", () => {
  beforeEach(() => {
    folders = [
      { id: "parent", workspaceId: "mine", name: "P", parentFolderId: null },
      { id: "child", workspaceId: "mine", name: "C", parentFolderId: null },
      { id: "foreign", workspaceId: "other", name: "F", parentFolderId: null },
    ];
  });

  it.each([
    "foreign",
    "missing",
    "",
  ])('refuses the parent "%s"', async (parent) => {
    await expect(create(parent)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(update({ parentFolderId: parent })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(folders).toHaveLength(3);
    expect(folders.every((f) => f.parentFolderId === null)).toBe(true);
  });

  it("nests, renames and moves back to the root in the same workspace", async () => {
    expect((await create("parent")).folder.parentFolderId).toBe("parent");
    expect((await create()).folder.parentFolderId).toBeNull();
    expect(
      (await update({ parentFolderId: "parent" })).folder.parentFolderId,
    ).toBe("parent");
    expect((await update({ name: "Renamed" })).folder).toMatchObject({
      name: "Renamed",
      parentFolderId: "parent",
    });
    expect(
      (await update({ parentFolderId: null })).folder.parentFolderId,
    ).toBeNull();
  });
});
