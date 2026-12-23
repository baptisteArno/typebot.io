import { createId } from "@paralleldrive/cuid2";
import test, { expect } from "@playwright/test";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { createTypebots } from "@typebot.io/playwright/databaseActions";
import { parseDefaultGroupWithBlock } from "@typebot.io/playwright/databaseHelpers";

test("should refuse a typed date outside the limits", async ({ page }) => {
  const typebotId = createId();
  await createTypebots([
    {
      id: typebotId,
      ...parseDefaultGroupWithBlock({
        type: InputBlockType.DATE,
        options: { min: "2024-01-05", max: "2024-01-10" },
      }),
    },
  ]);
  let replyRequestCount = 0;
  page.on("request", (request) => {
    if (request.url().includes("/continueChat")) replyRequestCount++;
  });
  await page.goto(`/${typebotId}-public`);
  const dateInput = page.getByTestId("from-date");
  const sendButton = page.getByRole("button", { name: "Send" });

  await dateInput.fill("2024-01-11");
  await sendButton.click();
  await expect(dateInput).toBeFocused();
  expect(replyRequestCount).toBe(0);

  await dateInput.fill("2024-01-10");
  await sendButton.click();
  await expect(page.getByText("10/01/2024")).toBeVisible();
  expect(replyRequestCount).toBe(1);
});
