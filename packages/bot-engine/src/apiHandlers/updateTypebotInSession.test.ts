import { beforeEach, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const updateMany = vi.fn();

vi.mock("@typebot.io/prisma", () => ({
  default: { publicTypebot: { findFirst }, chatSession: { updateMany } },
}));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => ({
    id: "session",
    state: { typebotsQueue: [{ typebot: { id: "bot", variables: [] } }] },
  }),
}));

const { updateTypebotInSession } = await import("./updateTypebotInSession");
const { isWritableBy } = await import(
  "@typebot.io/typebot/helpers/isWritableBy"
);

beforeEach(() => {
  vi.clearAllMocks();
});

it("refuses someone who can't edit the bot", async () => {
  findFirst.mockImplementation(async ({ where }) => {
    expect(where.typebot).toEqual({ id: "bot", ...isWritableBy("user") });
    return null;
  });

  await expect(
    updateTypebotInSession({ user: { id: "user" }, sessionId: "session" }),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(updateMany).not.toHaveBeenCalled();
});
