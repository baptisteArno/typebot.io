import { expect, test } from "bun:test";
import { getCheckoutReturnUrls } from "./getCheckoutReturnUrls";

test("checkout preserves the settings folder and replaces previous results", () => {
  const billing =
    "https://app.typebot.io/w/workspace/settings/billing?id=folder";
  expect(
    getCheckoutReturnUrls(`${billing}&stripe=STARTER&success=true`, "PRO"),
  ).toEqual({
    success_url: `${billing}&stripe=PRO&success=true`,
    cancel_url: `${billing}&stripe=cancel`,
  });
});
