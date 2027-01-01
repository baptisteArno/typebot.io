import { beforeEach, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const findMany = vi.fn();
const findPublished = vi.fn();

vi.mock("@typebot.io/prisma", () => ({
  default: {
    typebot: { findFirst, findMany },
    publicTypebot: { findMany: findPublished },
  },
}));

const { findTypebot } = await import("./findTypebot");
const { fetchLinkedTypebots } = await import(
  "../blocks/logic/typebotLink/fetchLinkedTypebots"
);

const readableByUser = {
  OR: [
    {
      workspace: {
        members: { some: { userId: "user", role: { not: "GUEST" } } },
      },
    },
    {
      collaborators: { some: { userId: "user" } },
      workspace: { members: { some: { userId: "user" } } },
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

it("previews only a bot the user can read", async () => {
  await findTypebot({ id: "bot", userId: "user" });

  expect(findFirst.mock.calls[0][0].where).toEqual({
    id: "bot",
    ...readableByUser,
  });
});

it("loads only the linked drafts the user can read", async () => {
  await fetchLinkedTypebots({
    isPreview: true,
    typebotIds: ["linked-bot"],
    userId: "user",
  });

  expect(findMany.mock.calls[0][0].where).toEqual({
    id: { in: ["linked-bot"] },
    ...readableByUser,
  });
});

it("loads the published version of linked bots for a visitor", async () => {
  await fetchLinkedTypebots({
    isPreview: true,
    typebotIds: ["linked-bot"],
    userId: undefined,
  });

  expect(findMany).not.toHaveBeenCalled();
  expect(findPublished).toHaveBeenCalledTimes(1);
});
