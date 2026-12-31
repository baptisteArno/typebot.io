import { beforeEach, describe, expect, it, mock } from "bun:test";
import {
  type CollaborationType,
  Plan,
  WorkspaceRole,
} from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";

const importingUser = { id: "importer", email: "importer@example.com" };
const targetWorkspace = {
  id: "target-workspace",
  plan: Plan.PRO,
  members: [{ userId: importingUser.id, role: WorkspaceRole.ADMIN }],
};
const sourceUploadUrl =
  "https://s3.example.com/public/workspaces/source-workspace/typebots/source-bot/blocks/image/photo.png";
const bucketObjectNames = [
  "public/workspaces/source-workspace/typebots/source-bot/background",
  "public/workspaces/source-workspace/typebots/source-bot/blocks/image/photo.png",
  "public/workspaces/source-workspace/typebots/source-bot/results/result-id/answer.pdf",
  "public/workspaces/victim-workspace/typebots/source-bot/blocks/image/secret.png",
];

const findWorkspace = mock();
const findTypebot = mock();
const createTypebot = mock();
const listObjects = mock();
const copyObjects = mock();

mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: { findUnique: findWorkspace },
    typebot: { findUnique: findTypebot, create: createTypebot },
  },
}));
mock.module("@typebot.io/telemetry/trackEvents", () => ({
  trackEvents: async () => {},
}));
mock.module("@typebot.io/lib/s3/isS3Configured", () => ({
  isS3Configured: () => true,
  hasS3Config: () => true,
}));
mock.module("@typebot.io/lib/s3/initClient", () => ({
  initClient: () => ({ listObjectsV2: listObjects }),
}));
mock.module("@typebot.io/lib/s3/copyObjects", () => ({ copyObjects }));

const { handleImportTypebot, importTypebotInputSchema } = await import(
  "./handleImportTypebot"
);

beforeEach(() => {
  findWorkspace.mockReset();
  findTypebot.mockReset();
  createTypebot.mockReset();
  listObjects.mockReset();
  copyObjects.mockReset();
  findWorkspace.mockResolvedValue(targetWorkspace);
  // Mimics Prisma filling omitted nullable columns with null.
  createTypebot.mockImplementation(async ({ data }) => ({
    ...data,
    icon: data.icon ?? null,
    folderId: data.folderId ?? null,
    resultsTablePreferences: data.resultsTablePreferences ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
    publicId: null,
    customDomain: null,
    whatsAppCredentialsId: null,
    riskLevel: null,
    spaceId: null,
    isArchived: false,
    isClosed: false,
  }));
  listObjects.mockImplementation(listFakeBucket);
});

describe("handleImportTypebot uploaded files", () => {
  it("copies the bot assets when the importer is a member of the source workspace", async () => {
    findTypebot.mockResolvedValue(
      sourceTypebotRecord({
        members: [{ userId: importingUser.id, role: WorkspaceRole.MEMBER }],
      }),
    );

    const { typebot } = await importTypebot({
      id: "source-bot",
      workspaceId: "source-workspace",
    });

    expect(listObjects.mock.calls[0]?.[1]).toBe(
      "public/workspaces/source-workspace/typebots/source-bot/",
    );
    expect(copyObjects.mock.calls[0]?.[0]).toEqual([
      {
        oldName:
          "public/workspaces/source-workspace/typebots/source-bot/background",
        newName: `public/workspaces/target-workspace/typebots/${typebot.id}/background`,
      },
      {
        oldName:
          "public/workspaces/source-workspace/typebots/source-bot/blocks/image/photo.png",
        newName: `public/workspaces/target-workspace/typebots/${typebot.id}/blocks/image/photo.png`,
      },
    ]);
    expect(JSON.stringify(typebot.groups)).toContain(
      `https://s3.example.com/public/workspaces/target-workspace/typebots/${typebot.id}/blocks/image/photo.png`,
    );
  });

  it("copies the bot assets for a collaborator of the source bot", async () => {
    findTypebot.mockResolvedValue(
      sourceTypebotRecord({
        collaborators: [{ userId: importingUser.id }],
        members: [{ userId: importingUser.id, role: WorkspaceRole.GUEST }],
      }),
    );

    await importTypebot({ id: "source-bot", workspaceId: "source-workspace" });

    expect(copyObjects.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it("copies the bot assets, never the respondents' uploads, of a publicly shared source bot", async () => {
    findTypebot.mockResolvedValue({
      ...sourceTypebotRecord({}),
      settings: { publicShare: { isEnabled: true } },
    });

    await importTypebot({ id: "source-bot", workspaceId: "source-workspace" });

    expect(
      copyObjects.mock.calls[0]?.[0].map(
        ({ oldName }: { oldName: string }) => oldName,
      ),
    ).toEqual([
      "public/workspaces/source-workspace/typebots/source-bot/background",
      "public/workspaces/source-workspace/typebots/source-bot/blocks/image/photo.png",
    ]);
  });

  it("lists the source bot's real workspace, not the one claimed by the JSON", async () => {
    findTypebot.mockResolvedValue(
      sourceTypebotRecord({
        members: [{ userId: importingUser.id, role: WorkspaceRole.MEMBER }],
      }),
    );

    await importTypebot({ id: "source-bot", workspaceId: "victim-workspace" });

    expect(listObjects.mock.calls.map(([, prefix]) => prefix)).not.toContain(
      "public/workspaces/victim-workspace/typebots/source-bot/",
    );
    expect(JSON.stringify(copyObjects.mock.calls)).not.toContain(
      "victim-workspace",
    );
  });

  it.each([
    ["is not a member of the source workspace", { members: [] }],
    [
      "was removed from the source workspace",
      { collaborators: [{ userId: importingUser.id }] },
    ],
    [
      "is only a guest of the source workspace",
      { members: [{ userId: importingUser.id, role: WorkspaceRole.GUEST }] },
    ],
  ])("imports without listing or copying files when the importer %s", async (_, access) => {
    findTypebot.mockResolvedValue(sourceTypebotRecord(access));

    const { typebot } = await importTypebot({
      id: "source-bot",
      workspaceId: "source-workspace",
    });

    expect(listObjects).not.toHaveBeenCalled();
    expect(copyObjects.mock.calls[0]?.[0]).toEqual([]);
    expect(JSON.stringify(typebot.groups)).toContain(sourceUploadUrl);
  });

  it("imports without files when the source bot does not exist", async () => {
    findTypebot.mockResolvedValue(null);

    await importTypebot({ id: "deleted-bot", workspaceId: "source-workspace" });

    expect(listObjects).not.toHaveBeenCalled();
    expect(copyObjects.mock.calls[0]?.[0]).toEqual([]);
  });

  it.each([
    "A".repeat(5000),
    "bot\u0000id",
    "../source-bot",
  ])("imports a malformed source id without querying it or touching the bucket", async (id) => {
    await expect(
      importTypebot({ id, workspaceId: "source-workspace" }),
    ).resolves.toMatchObject({ typebot: { workspaceId: targetWorkspace.id } });

    expect(findTypebot).not.toHaveBeenCalled();
    expect(listObjects).not.toHaveBeenCalled();
  });

  it("imports without files when the source bot's stored settings no longer parse", async () => {
    findTypebot.mockResolvedValue({
      ...sourceTypebotRecord({
        members: [{ userId: importingUser.id, role: WorkspaceRole.MEMBER }],
      }),
      settings: { general: { isBrandingEnabled: "not a boolean" } },
    });

    await importTypebot({ id: "source-bot", workspaceId: "source-workspace" });

    expect(listObjects).not.toHaveBeenCalled();
    expect(copyObjects.mock.calls[0]?.[0]).toEqual([]);
  });

  it("does not copy files when creating from a template", async () => {
    await handleImportTypebot({
      input: importTypebotInputSchema.parse({
        workspaceId: targetWorkspace.id,
        templateSlug: "audio-chat-gpt",
        folderId: null,
      }),
      context: { user: importingUser },
    });

    expect(findTypebot).not.toHaveBeenCalled();
    expect(listObjects).not.toHaveBeenCalled();
  });
});

const importTypebot = ({
  id,
  workspaceId,
}: {
  id: string;
  workspaceId: string;
}) =>
  handleImportTypebot({
    input: importTypebotInputSchema.parse({
      workspaceId: targetWorkspace.id,
      typebot: {
        id,
        workspaceId,
        version: "6.1",
        name: "Imported bot",
        icon: null,
        folderId: null,
        groups: [
          {
            id: "group",
            title: "Group",
            graphCoordinates: { x: 0, y: 0 },
            blocks: [
              {
                id: "image",
                type: "image",
                content: { url: sourceUploadUrl },
              },
            ],
          },
        ],
        events: [
          { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
        ],
        variables: [],
        edges: [],
        theme: {},
        settings: {},
      },
    }),
    context: { user: importingUser },
  });

const sourceTypebotRecord = ({
  members = [],
  collaborators = [],
}: {
  members?: { userId: string; role: WorkspaceRole }[];
  collaborators?: { userId: string; type?: CollaborationType }[];
}) => ({
  id: "source-bot",
  workspaceId: "source-workspace",
  settings: {},
  collaborators,
  workspace: { isSuspended: false, isPastDue: false, members },
});

// Mimics MinIO's listing: direct objects by name, sub-folders as prefixes
// unless the listing is recursive.
async function* listFakeBucket(
  _bucket: string,
  prefix: string,
  recursive = false,
) {
  const listedPrefixes = new Set<string>();
  for (const name of bucketObjectNames) {
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    const slashIndex = rest.indexOf("/");
    if (recursive || slashIndex === -1) {
      yield { name };
      continue;
    }
    const folderPrefix = `${prefix}${rest.slice(0, slashIndex + 1)}`;
    if (listedPrefixes.has(folderPrefix)) continue;
    listedPrefixes.add(folderPrefix);
    yield { prefix: folderPrefix };
  }
}
