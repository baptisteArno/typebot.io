import { expect, it } from "bun:test";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";

it("retries rolled-back transactions but never retries an ambiguous commit", async () => {
  let tries = 0;
  expect(
    await retryTransaction(async () => {
      tries++;
      if (tries === 1) throw { code: "P2034" };
      if (tries === 2) throw { code: "P2010", meta: { code: "1213" } };
      return "done";
    }),
  ).toBe("done");
  expect(tries).toBe(3);
  tries = 0;
  await expect(
    retryTransaction(async () => {
      tries++;
      throw new Error("Timeout");
    }),
  ).rejects.toThrow("Timeout");
  expect(tries).toBe(1);
  tries = 0;
  await expect(
    retryTransaction(async () => {
      tries++;
      throw { code: "P2034" };
    }),
  ).rejects.toMatchObject({ code: "P2034" });
  expect(tries).toBe(3);
});
