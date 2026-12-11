import { test, expect } from "@playwright/test";

test("a person starts a table with three bots on the home page (R20)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "About" })).toBeVisible();
  await page.getByRole("textbox", { name: "Display name" }).fill("Mei");
  await page.getByRole("button", { name: "Start a table with three bots" }).click();
  await expect(page).toHaveURL(/\/play\/[^?]+\?token=.+/);
  const hand = page.getByRole("region", { name: "your hand" });
  await expect(hand.getByRole("button")).toHaveCount(27);
  for (const name of ["you", "partner", "next opponent", "previous opponent"]) {
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("status", { name: "levels" })).toHaveText("Your team: 2. Other team: 2.");
  await expect(page.getByRole("region", { name: "partner" })).toContainText(/\d+ cards?/);
});
