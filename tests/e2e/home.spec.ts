import { test, expect } from "@playwright/test";
import { lastCode, newEmail } from "./helpers.js";

test("a person signs up, then starts a table with three bots on the home page (R20, R30, R36)", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "About" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/signup$/);

  const email = newEmail();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill("password-1");
  await page.getByRole("textbox", { name: "Display name" }).fill("Mei");
  await page.getByRole("button", { name: "Sign up" }).click();
  // With an email provider, the page asks for the code sent by email.
  await page.getByRole("textbox", { name: "Code" }).fill(await lastCode(request, email));
  await page.getByRole("button", { name: "Confirm" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Create private table" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Invitations" })).toBeAttached();
  await page.getByRole("button", { name: "Start a table with three bots" }).click();
  await expect(page).toHaveURL(/\/play\/[^?]+\?token=.+/);
  const hand = page.getByRole("region", { name: "your hand" });
  await expect(hand.getByRole("button")).toHaveCount(27);
  for (const name of ["you", "partner", "next opponent", "previous opponent"]) {
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "you", exact: true })).toContainText("Mei");
  await expect(page.getByRole("status", { name: "levels" })).toHaveText("Your team: 2. Other team: 2.");
  await expect(page.getByRole("region", { name: "partner" })).toContainText(/\d+ cards?/);
});
