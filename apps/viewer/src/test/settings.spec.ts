import { createId } from "@paralleldrive/cuid2";
import test, { expect } from "@playwright/test";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { defaultTextInputOptions } from "@typebot.io/blocks-inputs/text/constants";
import { env } from "@typebot.io/env";
import {
  createTypebots,
  updateTypebot,
} from "@typebot.io/playwright/databaseActions";
import { parseDefaultGroupWithBlock } from "@typebot.io/playwright/databaseHelpers";
import type { Settings } from "@typebot.io/settings/schemas";

test("Result should be overwritten on page refresh", async ({ page }) => {
  const typebotId = createId();
  await createTypebots([
    {
      id: typebotId,
      settings: {
        general: {
          rememberUser: {
            isEnabled: true,
            storage: "session",
          },
        },
      },
      ...parseDefaultGroupWithBlock({
        type: InputBlockType.TEXT,
      }),
    },
  ]);

  // Playwright only exposes the body of this request when it is routed.
  await page.route("**/startChat", (route) => route.continue());
  const [, response] = await Promise.all([
    page.goto(`/${typebotId}-public`),
    page.waitForResponse(/startChat/),
  ]);
  const { resultId, resultKey } = await response.json();
  expect(resultId).toBeDefined();
  expect(resultKey).toBeDefined();
  await expect(page.getByRole("textbox")).toBeVisible();

  const [, secondResponse] = await Promise.all([
    page.reload(),
    page.waitForResponse(/startChat/),
  ]);
  expect(secondResponse.request().postDataJSON()).toMatchObject({
    resultId,
    resultKey,
  });
  const { resultId: secondResultId } = await secondResponse.json();
  expect(secondResultId).toBe(resultId);

  await page.evaluate(
    (key) => sessionStorage.removeItem(key),
    `resultKey-${resultId}`,
  );
  const [, responseWithoutKey] = await Promise.all([
    page.reload(),
    page.waitForResponse(/startChat/),
  ]);
  expect(responseWithoutKey.request().postDataJSON().resultKey).toBeUndefined();
  const { resultId: thirdResultId } = await responseWithoutKey.json();
  expect(thirdResultId).toBe(resultId);
});

test.describe("Create result on page refresh enabled", () => {
  test("should work", async ({ page }) => {
    const typebotId = createId();
    await createTypebots([
      {
        id: typebotId,
        ...parseDefaultGroupWithBlock({
          type: InputBlockType.TEXT,
        }),
      },
    ]);
    const [, response] = await Promise.all([
      page.goto(`/${typebotId}-public`),
      page.waitForResponse(/startChat/),
    ]);
    const { resultId } = await response.json();
    expect(resultId).toBeDefined();

    await expect(page.getByRole("textbox")).toBeVisible();
    const [, secondResponse] = await Promise.all([
      page.reload(),
      page.waitForResponse(/startChat/),
    ]);
    const { resultId: secondResultId } = await secondResponse.json();
    expect(secondResultId).not.toBe(resultId);
  });
});

test("Hide query params", async ({ page }) => {
  const typebotId = createId();
  await createTypebots([
    {
      id: typebotId,
      ...parseDefaultGroupWithBlock({
        type: InputBlockType.TEXT,
      }),
    },
  ]);
  await page.goto(`/${typebotId}-public?Name=John`);
  await page.waitForTimeout(1000);
  expect(page.url()).toEqual(
    `${env.NEXT_PUBLIC_VIEWER_URL.at(-1)}/${typebotId}-public`,
  );
  await updateTypebot({
    id: typebotId,
    settings: {
      general: { isHideQueryParamsEnabled: false },
    },
  });
  await page.goto(`/${typebotId}-public?Name=John`);
  await page.waitForTimeout(1000);
  expect(page.url()).toEqual(
    `${env.NEXT_PUBLIC_VIEWER_URL.at(-1)}/${typebotId}-public?Name=John`,
  );
});

test("Show close message", async ({ page }) => {
  const typebotId = createId();
  await createTypebots([
    {
      id: typebotId,
      ...parseDefaultGroupWithBlock({
        type: InputBlockType.TEXT,
      }),
      isClosed: true,
    },
  ]);
  await page.goto(`/${typebotId}-public`);
  await expect(page.locator("text=This bot is now closed")).toBeVisible();
});

test("Should correctly parse metadata", async ({ page }) => {
  const typebotId = createId();
  const customMetadata: Settings["metadata"] = {
    description: "My custom description",
    title: "Custom title",
    favIconUrl: "https://www.baptistearno.com/favicon.png",
    imageUrl: "https://www.baptistearno.com/images/site-preview.png",
    customHeadCode: '<meta name="author" content="John Doe">',
  };
  await createTypebots([
    {
      id: typebotId,
      settings: {
        metadata: customMetadata,
      },
      ...parseDefaultGroupWithBlock({
        type: InputBlockType.TEXT,
      }),
    },
  ]);
  await page.goto(`/${typebotId}-public`);
  expect(
    await page.evaluate(`document.querySelector('title').textContent`),
  ).toBe(customMetadata.title);
  expect(
    await page.evaluate(
      () =>
        (document.querySelector('meta[name="description"]') as HTMLMetaElement)
          .content,
    ),
  ).toBe(customMetadata.description);
  expect(
    await page.evaluate(
      () =>
        (document.querySelector('meta[property="og:image"]') as HTMLMetaElement)
          .content,
    ),
  ).toBe(customMetadata.imageUrl);
  expect(
    await page.evaluate(() =>
      (
        document.querySelector('link[rel="icon"]') as HTMLLinkElement
      ).getAttribute("href"),
    ),
  ).toBe(customMetadata.favIconUrl);
  await expect(
    page.locator(
      `input[placeholder="${defaultTextInputOptions.labels.placeholder}"]`,
    ),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (document.querySelector('meta[name="author"]') as HTMLMetaElement)
          .content,
    ),
  ).toBe("John Doe");
});

test("Custom head code should run once per page load", async ({ page }) => {
  const typebotId = createId();
  await createTypebots([
    {
      id: typebotId,
      settings: {
        general: { rememberUser: { isEnabled: true, storage: "session" } },
        metadata: {
          customHeadCode:
            "<script>document.documentElement.dataset.headCodeRuns = String(Number(document.documentElement.dataset.headCodeRuns ?? 0) + 1)</script>",
        },
      },
      groups: [
        {
          id: "group1",
          title: "Group #1",
          graphCoordinates: { x: 0, y: 0 },
          blocks: [
            { id: "block1", type: InputBlockType.TEXT },
            { id: "block2", type: InputBlockType.TEXT },
          ],
        },
      ],
    },
  ]);
  const input = page.getByPlaceholder(
    defaultTextInputOptions.labels.placeholder,
  );
  const expectSingleRun = () =>
    expect(page.locator("html")).toHaveAttribute("data-head-code-runs", "1");

  await page.goto(`/${typebotId}-public`);
  await expect(input).toBeVisible();
  await expectSingleRun();

  await page.reload();
  await expect(input).toBeVisible();
  await expectSingleRun();

  await input.fill("Hello");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Hello")).toBeVisible();
  await expect(input).toBeVisible();
  await page.reload();
  await expect(page.getByText("Hello")).toBeVisible();
  await expect(input).toBeVisible();
  await expectSingleRun();
});
