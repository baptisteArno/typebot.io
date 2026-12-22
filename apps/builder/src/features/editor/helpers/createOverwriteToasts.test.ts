import { beforeEach, expect, it } from "bun:test";
import { createOverwriteToasts } from "./createOverwriteToasts";

let closed: string[];
let toasts: ReturnType<typeof createOverwriteToasts>;

beforeEach(() => {
  closed = [];
  toasts = createOverwriteToasts((id) => {
    closed.push(id);
  });
  toasts.set("bot", { toastId: "second-save", saveNumber: 2 });
});

it("keeps the toast of a later save when an earlier one settles", () => {
  expect(toasts.closeUpToSave("bot", 1)).toEqual({
    hasToastFromLaterSave: true,
  });
  expect(closed).toEqual([]);
});

it.each([2, 3])("closes the toast once save %d settles", (saveNumber) => {
  expect(toasts.closeUpToSave("bot", saveNumber)).toEqual({
    hasToastFromLaterSave: false,
  });
  toasts.closeUpToSave("bot", saveNumber);
  expect(closed).toEqual(["second-save"]);
});

it("leaves the toast of another bot open", () => {
  toasts.closeUpToSave("other-bot", 3);
  expect(closed).toEqual([]);
});
