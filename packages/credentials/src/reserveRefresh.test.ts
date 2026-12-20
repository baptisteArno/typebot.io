import { expect, it, mock } from "bun:test";

mock.module("@typebot.io/env", () => ({
  env: { DATABASE_URL: "postgresql://localhost/synthetic" },
}));
const initial = {
  id: "same",
  type: "google sheets",
  data: "ciphertext",
  iv: "nonce",
};
const table = (owner: { userId: string } | { workspaceId: string }) => {
  const row = { ...initial, ...owner, refreshReservationId: null };
  return {
    row,
    updateMany: async ({
      where,
      data,
    }: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => {
      if (
        !Object.entries(where).every(
          ([key, value]) => Reflect.get(row, key) === value,
        )
      )
        return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  };
};
const credentials = table({ workspaceId: "workspace" });
const userCredentials = table({ userId: "user" });
mock.module("@typebot.io/prisma", () => ({
  default: { credentials, userCredentials },
}));
const { reserveRefresh } = await import("./reserveRefresh");

it("reserves only the owning table and refuses a late exchange after reconnection", async () => {
  const snapshot = { ...initial, owner: { userId: "user" } };
  const commit = await reserveRefresh(snapshot);
  await expect(reserveRefresh(snapshot)).rejects.toThrow();
  expect(credentials.row.refreshReservationId).toBeNull();
  Object.assign(userCredentials.row, {
    refreshReservationId: null,
    iv: "reconnected",
    data: "replacement",
  });
  await expect(
    commit({ iv: "late", encryptedData: "obsolete" }),
  ).rejects.toThrow();
  expect(userCredentials.row.data).toBe("replacement");
  expect(credentials.row.data).toBe(initial.data);
});
it("releases the reservation only when the replacement was saved", async () => {
  const commit = await reserveRefresh({
    ...initial,
    owner: { workspaceId: "workspace" },
  });
  await commit({ iv: "renewed", encryptedData: "updated" });
  expect(credentials.row).toMatchObject({
    refreshReservationId: null,
    data: "updated",
    iv: "renewed",
  });
});
