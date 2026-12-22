import { test, expect } from "@playwright/test";

test("saving a routine returns to the list and says so once", async ({ page }) => {
  await page.goto("/routines");
  // Not Push Day, which the offline spec depends on.
  const link = page.locator('a[href^="/routines/"]').filter({ hasNotText: "Push Day" }).first();
  const name = (await link.textContent())!.trim();
  const href = await link.getAttribute("href");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));

  await page.getByLabel("Routine name").fill(`${name} edited`);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const notice = page.getByText(`Your changes to ${name} edited were saved.`);
  await expect(notice).toBeVisible();
  await expect(page).toHaveURL(/\/routines$/);
  // The renamed routine is in the list, not a copy cached before the save.
  await expect(page.getByRole("link", { name: `${name} edited`, exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Routines" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
