import { beforeEach, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";

type Access = { role?: WorkspaceRole; collaboration?: CollaborationType };

let access: Access;
const updateSession = mock();

const createStoredTypebot = ({ role, collaboration }: Access) => ({
  id: "bot",
  workspace: { members: role ? [{ userId: "user", role }] : [] },
  collaborators: collaboration ? [{ userId: "user", type: collaboration }] : [],
});

const matchesWhere = (stored: unknown, where: unknown): boolean => {
  if (typeof where !== "object" || where === null) return stored === where;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR")
      return condition.some((clause: unknown) => matchesWhere(stored, clause));
    if (key === "not") return stored !== condition;
    if (key === "some")
      return (
        Array.isArray(stored) &&
        stored.some((item) => matchesWhere(item, condition))
      );
    if (typeof stored !== "object" || stored === null) return false;
    return matchesWhere(Reflect.get(stored, key), condition);
  });
};

mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async ({ where }: { where: { typebot: unknown } }) =>
        matchesWhere(createStoredTypebot(access), where.typebot)
          ? { edges: [], groups: [], variables: [] }
          : null,
    },
    chatSession: { updateMany: updateSession },
  },
}));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => ({
    id: "session",
    state: { typebotsQueue: [{ typebot: { id: "bot", variables: [] } }] },
  }),
}));

const { handleUpdateTypebotInSession } = await import(
  "./handleUpdateTypebotInSession"
);

const updateTypebotInSession = () =>
  handleUpdateTypebotInSession({
    input: { sessionId: "session" },
    context: { user: { id: "user" } },
  });

beforeEach(() => {
  updateSession.mockReset();
});

it.each<[string, Access]>([
  ["a member", { role: WorkspaceRole.MEMBER }],
  [
    "a guest who can edit the bot",
    { role: WorkspaceRole.GUEST, collaboration: CollaborationType.WRITE },
  ],
])("updates the session for %s", async (_, userAccess) => {
  access = userAccess;

  expect(await updateTypebotInSession()).toEqual({ message: "success" });
});

it.each<[string, Access]>([
  [
    "a guest who can only view the bot",
    { role: WorkspaceRole.GUEST, collaboration: CollaborationType.READ },
  ],
  [
    "a collaborator removed from the workspace",
    { collaboration: CollaborationType.WRITE },
  ],
])("refuses %s", async (_, userAccess) => {
  access = userAccess;

  await expect(updateTypebotInSession()).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  expect(updateSession).not.toHaveBeenCalled();
});
