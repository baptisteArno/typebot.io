import test, { expect, type Page } from "@playwright/test";
import { env } from "@typebot.io/env";
import { freeWorkspaceId } from "@typebot.io/playwright/databaseSetup";

const workspace = `${env.NEXTAUTH_URL}/w/${freeWorkspaceId}`;
const dashboard = `${workspace}/typebots`;
const settings = `${workspace}/settings`;

test("workspace settings follow the URL across reloads and browser history", async ({
  page,
}) => {
  await page.goto(dashboard);
  await page.getByRole("button", { name: "Settings & Members" }).click();
  const dialog = page.getByRole("dialog");
  await expect(page).toHaveURL(`${settings}/account`);
  await expect(dialog.getByText("Change photo")).toBeVisible();

  for (const [label, slug, heading] of [
    ["Preferences", "preferences", "Language"],
    ["Credentials", "credentials", "Credentials"],
    ["Billing & Usage", "billing", "Usage"],
  ]) {
    await dialog.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(`${settings}/${slug}`);
    await expect(
      dialog.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
  }
  await page.reload();
  await expect(dialog.getByRole("heading", { name: "Usage" })).toBeVisible();
  await page.goBack();
  await expect(
    dialog.getByRole("heading", { name: "Credentials" }),
  ).toBeVisible();
  await page.goForward();
  await expect(dialog.getByRole("heading", { name: "Usage" })).toBeVisible();

  await dialog.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(`${settings}/general`);
  await expect(dialog.getByText("ID:")).toBeVisible();
  await dialog.getByRole("link", { name: "Members" }).click();
  await expect(page).toHaveURL(`${settings}/members`);
  await expect(dialog.getByRole("tab", { name: /Members/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(dashboard);
  await expect(dialog).toHaveCount(0);
});

test("clicking outside waits for the settings exit animation before navigating", async ({
  page,
}) => {
  const preferences = `${settings}/preferences`;
  await page.goto(preferences);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Language" })).toBeVisible();
  const pauseExit = await page.addStyleTag({
    content:
      '[role="dialog"][data-closed] { animation-play-state: paused !important; }',
  });

  await page.mouse.click(10, 10);
  await expect(dialog).toHaveAttribute("data-closed", "");
  await expect(page).toHaveURL(preferences);
  await pauseExit.evaluate((style) => style.remove());
  await expect(page).toHaveURL(dashboard);
  await expect(dialog).toHaveCount(0);
});

test("the Spaces tab can be linked when enabled", async ({ page }) => {
  await page.route("**/api/orpc/featureFlags/isEnabled", (route) =>
    route.fulfill({ json: { json: { enabled: true } } }),
  );
  await page.goto(`${settings}/members`);
  const spaces = page.getByRole("tab", { name: "Spaces" });
  await spaces.click();
  await expect(page).toHaveURL(`${settings}/spaces`);
  await page.reload();
  await expect(spaces).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /Members/ }).click();
  await expect(page).toHaveURL(`${settings}/members`);
});

test("restricted settings cannot be opened through a direct link", async ({
  page,
}) => {
  await mockGuestWorkspace(page);
  await page.goto(`${settings}/members`);
  await expect(page.getByText("Settings not found.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("closing settings returns to bot creation in the same folder", async ({
  page,
}) => {
  const create = `${env.NEXTAUTH_URL}/typebots/create?folderId=example`;
  await page.goto(create);
  await page.getByRole("button", { name: "Settings & Members" }).click();
  await page.getByRole("link", { name: "Preferences" }).click();
  await expect(page.getByRole("heading", { name: "Language" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(create);
});

test("returning from Google Sheets keeps Credentials open after clearing the result", async ({
  page,
}) => {
  const credentials = `${settings}/credentials?from=create&folderId=example`;
  await page.goto(`${credentials}&sheetsReconnect=connected`);
  await expect(page).toHaveURL(credentials);
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Credentials" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(
    `${env.NEXTAUTH_URL}/typebots/create?folderId=example`,
  );
});

test("a missing workspace never opens settings for a fallback workspace", async ({
  page,
}) => {
  await page.goto(`${settings}/general`);
  await expect(page.getByRole("dialog").getByText("ID:")).toBeVisible();
  await page.goto(`${env.NEXTAUTH_URL}/w/missing-workspace/settings/general`);
  await expect(page.getByText("Workspace not found.")).toBeVisible();
  await expect(
    page.evaluate(() => localStorage.getItem("workspaceId")),
  ).resolves.toBe(freeWorkspaceId);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a disabled Spaces link cannot silently open Members", async ({
  page,
}) => {
  await page.route("**/api/orpc/featureFlags/isEnabled", (route) =>
    route.fulfill({ json: { json: { enabled: false } } }),
  );
  await page.goto(`${settings}/spaces`);
  await expect(page.getByText("Settings not found.")).toBeVisible();
  await expect(page.getByRole("tab", { name: /Members/ })).toHaveCount(0);
});

test("guests close shared settings links to their dashboard", async ({
  page,
}) => {
  await mockGuestWorkspace(page);
  await page.goto(`${settings}/preferences?id=folder`);
  await expect(page.getByRole("heading", { name: "Language" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(dashboard);
});

test("losing workspace access while loading settings leaves a way back", async ({
  page,
}) => {
  await page.route("**/api/orpc/workspace/getWorkspace", (route) =>
    route.fulfill({
      status: 404,
      json: {
        json: {
          defined: false,
          code: "NOT_FOUND",
          status: 404,
          message: "Workspace not found",
        },
      },
    }),
  );
  await page.goto(`${settings}/preferences`);
  await expect(page.getByText("Workspace not found.")).toBeVisible({
    timeout: 15000,
  });
  await page.unroute("**/api/orpc/workspace/getWorkspace");
  await page.getByRole("link", { name: /Dashboard/ }).click();
  await expect(
    page.getByRole("button", { name: "Settings & Members" }),
  ).toBeEnabled();
});

const mockGuestWorkspace = async (page: Page) => {
  await page.route("**/api/orpc/workspace/getWorkspace", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.json.currentUserMode = "guest";
    await route.fulfill({ response, json: data });
  });
};
