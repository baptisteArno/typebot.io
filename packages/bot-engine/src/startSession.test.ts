import { SessionStore } from "@typebot.io/runtime-session-store";
import { expect, it, vi } from "vitest";

type ResultFilter = { id: string; typebotId?: string };

const results = [
  { id: "own-result", typebotId: "bot" },
  { id: "other-result", typebotId: "other-bot" },
];

vi.mock("isolated-vm", () => ({ default: {}, Isolate: class {} }));
vi.mock("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async () => ({
        id: "public-bot",
        typebotId: "bot",
        version: "6.1",
        events: [
          {
            id: "start",
            type: "start",
            graphCoordinates: { x: 0, y: 0 },
            outgoingEdgeId: "edge",
          },
        ],
        groups: [
          {
            id: "group",
            title: "Welcome",
            graphCoordinates: { x: 0, y: 0 },
            blocks: [{ id: "name", type: "text input" }],
          },
        ],
        edges: [
          {
            id: "edge",
            from: { eventId: "start" },
            to: { groupId: "group" },
          },
        ],
        variables: [{ id: "email", name: "Email" }],
        settings: { general: { rememberUser: { isEnabled: true } } },
        theme: {},
        updatedAt: new Date(),
        typebot: {
          workspaceId: "workspace",
          isArchived: false,
          isClosed: false,
          workspace: { isQuarantined: false, isSuspended: false },
        },
      }),
    },
    result: {
      findFirst: async ({ where }: { where: ResultFilter }) => {
        const result = results.find(
          ({ id, typebotId }) =>
            id === where.id && typebotId === (where.typebotId ?? typebotId),
        );
        if (!result) return null;
        return {
          id: result.id,
          hasStarted: true,
          variables: [
            { id: "email", name: "Email", value: "visitor@example.com" },
          ],
          answers: [],
          answersV2: [{ blockId: "name", content: "Jane" }],
        };
      },
    },
  },
}));

const { startSession } = await import("./startSession");

const startWith = async (resultId: string) => {
  const { newSessionState } = await startSession({
    version: 2,
    sessionStore: new SessionStore(),
    startParams: {
      type: "live",
      publicId: "bot",
      resultId,
      isOnlyRegistering: false,
      isStreamEnabled: false,
      textBubbleContentFormat: "richText",
    },
  });
  const [{ resultId: usedResultId, answers, typebot }] =
    newSessionState.typebotsQueue;
  return { usedResultId, answers, email: typebot.variables[0].value };
};

it("resumes the result a visitor left on the same bot", async () => {
  expect(await startWith("own-result")).toEqual({
    usedResultId: "own-result",
    answers: [{ key: "Welcome", value: "Jane" }],
    email: "visitor@example.com",
  });
});

it("starts a new result instead of loading the one of another bot", async () => {
  const { usedResultId, answers, email } = await startWith("other-result");

  expect(usedResultId).toEqual(expect.any(String));
  expect(usedResultId).not.toBe("other-result");
  expect(answers).toEqual([]);
  expect(email).toBeUndefined();
});
