import { expect, it, mock } from "bun:test";

const findUnique = mock();
mock.module("@typebot.io/prisma", () => ({
  default: { credentials: { findUnique } },
}));
const { getCredentials } = await import("./getCredentials");

it("requires the session workspace before loading credentials for a stream", async () => {
  expect(await getCredentials("id", undefined)).toBeNull();
  expect(await getCredentials("id", "")).toBeNull();
  expect(findUnique).not.toHaveBeenCalled();

  const row = { id: "id", workspaceId: "workspace", type: "openai" };
  findUnique.mockResolvedValueOnce(row);
  expect(await getCredentials("id", "workspace")).toMatchObject(row);
  expect(findUnique.mock.calls[0][0].where).toEqual({
    id: row.id,
    workspaceId: row.workspaceId,
  });
});

it("rejects mismatched IDs even if the database collation considers them equal", async () => {
  for (const row of [
    { id: "ID", workspaceId: "workspace" },
    { id: "id", workspaceId: "WORKSPACE" },
  ]) {
    findUnique.mockResolvedValueOnce(row);
    expect(await getCredentials("id", "workspace")).toBeNull();
  }
});
