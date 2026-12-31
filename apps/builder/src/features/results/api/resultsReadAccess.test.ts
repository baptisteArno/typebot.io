import { beforeEach, describe, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import { Effect, Layer, ServiceMap } from "effect";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.WORKFLOWS_RPC_URL = "http://localhost:3007/rpc";
process.env.WORKFLOWS_RPC_SECRET = "local-test-secret";

const findTypebot = mock();
const findResults = mock();
const findResult = mock();
const findLogs = mock();
const startExport = mock();
const getExportStatus = mock();
const sendExportToEmail = mock();
const signFileUrl = mock();

const { env } = await import("@typebot.io/env");
mock.module("@typebot.io/env", () => ({
  env: { ...env, ADMIN_EMAIL: ["admin@example.com"] },
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: { findUnique: findTypebot, findFirst: findTypebot },
    result: { findMany: findResults, findUnique: findResult },
    log: { findMany: findLogs },
  },
}));
mock.module("isolated-vm", () => ({ default: {} }));
mock.module("@typebot.io/lib/s3/getFileTempUrl", () => ({
  getFileTempUrl: signFileUrl,
}));
class FakeResultsWorkflowsRpcClient extends ServiceMap.Service<
  FakeResultsWorkflowsRpcClient,
  Record<string, (payload: unknown) => Effect.Effect<unknown>>
>()("FakeResultsWorkflowsRpcClient") {
  static readonly layer = Layer.succeed(FakeResultsWorkflowsRpcClient, {
    StartExportResultsWorkflow: (payload) =>
      Effect.sync(() => startExport(payload)),
    GetExportResultsWorkflowStatus: (payload) =>
      Effect.sync(() => getExportStatus(payload)),
    SendExportToEmail: (payload) =>
      Effect.sync(() => sendExportToEmail(payload)),
  });
}
mock.module("@typebot.io/results/workflows/rpc", () => ({
  ResultsWorkflowsRpcClient: FakeResultsWorkflowsRpcClient,
}));

const { handleGetResults } = await import("./handleGetResults");
const { handleGetResult } = await import("./handleGetResult");
const { handleGetResultLogs } = await import("./handleGetResultLogs");
const { handleGetResultTranscript } = await import(
  "./handleGetResultTranscript"
);
const { handleGetResultFile } = await import("./handleGetResultFile");
const { handleGetResultBlockFile } = await import("./handleGetResultBlockFile");
const { handleStartExportJob } = await import("./handleStartExportJob");
const { handleGetExportJobStatus } = await import("./handleGetExportJobStatus");
const { handleTriggerSendExportResultsToEmail } = await import(
  "./handleTriggerSendExportResultsToEmail"
);

const user = { id: "user-id", email: "user@example.com" };
const typebotId = "typebot-id";
const resultId = "result-id";
const workflowId = `${typebotId}:export-id`;
const storedLog = { id: "log-id", description: "Email sent", details: null };
const storedResult = {
  id: resultId,
  typebotId,
  createdAt: new Date("2026-01-01"),
  variables: [],
  isCompleted: true,
  hasStarted: true,
  isArchived: false,
  lastChatSessionId: "session-id",
  answers: [],
  answersV2: [
    { blockId: "input", content: "Ada", createdAt: new Date("2026-01-01") },
  ],
  edges: [{ edgeId: "edge", index: 0 }],
  setVariableHistory: [],
};
const context = { user };

const reads = [
  {
    name: "the results list",
    read: () =>
      handleGetResults({
        input: { typebotId, limit: 50, timeFilter: "allTime" },
        context,
      }),
    expected: { results: [{ id: resultId, answers: [{ content: "Ada" }] }] },
  },
  {
    name: "a result",
    read: () => handleGetResult({ input: { typebotId, resultId }, context }),
    expected: { result: { id: resultId, answers: [{ content: "Ada" }] } },
  },
  {
    name: "the logs",
    read: () =>
      handleGetResultLogs({ input: { typebotId, resultId }, context }),
    expected: { logs: [storedLog] },
  },
  {
    name: "the transcript",
    read: () =>
      handleGetResultTranscript({ input: { typebotId, resultId }, context }),
    expected: { transcript: [{ role: "user", type: "text", text: "Ada" }] },
  },
  {
    name: "an uploaded file",
    read: () =>
      handleGetResultBlockFile({
        input: { typebotId, resultId, blockId: "input", fileName: "cv.pdf" },
        context,
      }),
    expected: { headers: { location: "https://s3.example.com/signed" } },
  },
  {
    name: "a file uploaded before block folders",
    read: () =>
      handleGetResultFile({
        input: { typebotId, resultId, fileName: "cv.pdf" },
        context,
      }),
    expected: { headers: { location: "https://s3.example.com/signed" } },
  },
  {
    name: "a new export",
    read: () =>
      handleStartExportJob({
        input: { typebotId, timeFilter: "allTime" },
        context,
      }),
    expected: { workflowId },
  },
  {
    name: "the export status",
    read: () =>
      handleGetExportJobStatus({ input: { typebotId, workflowId }, context }),
    expected: { status: "completed" },
  },
  {
    name: "an export by email",
    read: () =>
      handleTriggerSendExportResultsToEmail({
        input: { typebotId, workflowId },
        context,
      }),
    expected: { message: "Workflow sent to email" },
  },
];

beforeEach(() => {
  findTypebot.mockReset();
  findResults.mockReset().mockResolvedValue([storedResult]);
  findResult.mockReset().mockResolvedValue(storedResult);
  findLogs.mockReset().mockResolvedValue([storedLog]);
  signFileUrl.mockReset().mockResolvedValue("https://s3.example.com/signed");
  startExport.mockReset().mockReturnValue({ workflowId });
  getExportStatus.mockReset().mockReturnValue({ status: "completed" });
  sendExportToEmail.mockReset();
});

describe("results of a publicly shared bot", () => {
  for (const { name, read, expected } of reads) {
    it.each([
      ["a user without access", {}],
      [
        "a workspace guest who is not a collaborator",
        { members: [{ userId: user.id, role: WorkspaceRole.GUEST }] },
      ],
      [
        "a collaborator removed from the workspace",
        { collaborators: [{ userId: user.id, type: CollaborationType.WRITE }] },
      ],
    ])(`refuses ${name} to %s`, async (_, access) => {
      findTypebot.mockResolvedValue(publiclySharedTypebot(access));

      await expect(read()).rejects.toMatchObject({ code: "NOT_FOUND" });

      for (const dataAccess of [
        findResults,
        findResult,
        findLogs,
        signFileUrl,
        startExport,
        getExportStatus,
        sendExportToEmail,
      ])
        expect(dataAccess).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a read-only collaborator",
        {
          collaborators: [{ userId: user.id, type: CollaborationType.READ }],
          members: [{ userId: user.id, role: WorkspaceRole.GUEST }],
        },
      ],
      [
        "a workspace member",
        { members: [{ userId: user.id, role: WorkspaceRole.MEMBER }] },
      ],
    ])(`gives ${name} to %s`, async (_, access) => {
      findTypebot.mockResolvedValue(publiclySharedTypebot(access));

      expect(await read()).toMatchObject(expected);
    });
  }
});

describe("the chat session ID of a result", () => {
  const admin = { id: user.id, email: "admin@example.com" };
  const readSessionIds = async (reader: typeof user) => {
    const { results } = await handleGetResults({
      input: { typebotId, limit: 50, timeFilter: "allTime" },
      context: { user: reader },
    });
    const { result } = await handleGetResult({
      input: { typebotId, resultId },
      context: { user: reader },
    });
    return [results[0].lastChatSessionId, result.lastChatSessionId];
  };

  it.each([
    [
      "a read-only collaborator",
      user,
      {
        collaborators: [{ userId: user.id, type: CollaborationType.READ }],
        members: [{ userId: user.id, role: WorkspaceRole.GUEST }],
      },
    ],
    ["an instance admin outside the workspace", admin, {}],
  ])("is hidden from %s", async (_, reader, access) => {
    findTypebot.mockResolvedValue(publiclySharedTypebot(access));

    expect(await readSessionIds(reader)).toEqual([null, null]);
  });

  it.each([
    [
      "a collaborator with write access",
      {
        collaborators: [{ userId: user.id, type: CollaborationType.WRITE }],
        members: [{ userId: user.id, role: WorkspaceRole.GUEST }],
      },
    ],
    [
      "a collaborator with full access",
      {
        collaborators: [
          { userId: user.id, type: CollaborationType.FULL_ACCESS },
        ],
        members: [{ userId: user.id, role: WorkspaceRole.GUEST }],
      },
    ],
    [
      "a workspace member",
      { members: [{ userId: user.id, role: WorkspaceRole.MEMBER }] },
    ],
  ])("is given to %s", async (_, access) => {
    findTypebot.mockResolvedValue(publiclySharedTypebot(access));

    expect(await readSessionIds(user)).toEqual(["session-id", "session-id"]);
  });
});

// Carries `settings` whatever the handler selects, so these tests hold even if
// a query starts loading them.
const publiclySharedTypebot = ({
  collaborators = [],
  members = [],
}: {
  collaborators?: { userId: string; type: CollaborationType }[];
  members?: { userId: string; role: WorkspaceRole }[];
}) => ({
  id: typebotId,
  workspaceId: "workspace-id",
  settings: { publicShare: { isEnabled: true } },
  groups: [],
  results: [{ id: resultId }],
  publishedTypebot: {
    version: "6.1",
    groups: [
      {
        id: "group",
        title: "Group",
        graphCoordinates: { x: 0, y: 0 },
        blocks: [{ id: "input", type: "text input" }],
      },
    ],
    events: [
      {
        id: "start",
        type: "start",
        outgoingEdgeId: "edge",
        graphCoordinates: { x: 0, y: 0 },
      },
    ],
    edges: [
      { id: "edge", from: { eventId: "start" }, to: { groupId: "group" } },
    ],
    variables: [],
  },
  collaborators,
  workspace: {
    id: "workspace-id",
    isSuspended: false,
    isPastDue: false,
    members,
  },
});
