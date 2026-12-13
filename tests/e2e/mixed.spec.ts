import { test, expect, type Page } from "@playwright/test";
import { makeAccount, signInOnPage, playHand, hand } from "./helpers.js";

test("two people and two AI players play a hand at a private table (R31, R32, R40, R44)", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const mei = await makeAccount(request, "Mei");
  const lan = await makeAccount(request, "Lan");
  const one = await (await browser.newContext()).newPage();
  const two = await (await browser.newContext()).newPage();
  await signInOnPage(one, mei);
  await signInOnPage(two, lan);

  // Mei creates a private table and invites Lan by email.
  await one.getByRole("button", { name: "Create private table" }).click();
  await expect(one).toHaveURL(/\/tables\/[^/]+$/);
  const seats = one.getByRole("list", { name: "seats" });
  await expect(seats.getByRole("listitem")).toHaveText(["Mei (you)", "empty", "empty", "empty"]);
  await one.getByRole("textbox", { name: "Invite by email" }).fill(lan.email);
  await one.getByRole("button", { name: "Invite" }).click();
  await expect(one.getByText("Invitation sent.")).toBeVisible();

  // The invitation shows on Lan's home page without a reload, within 10 seconds.
  const invitation = two.getByRole("list", { name: "Invitations" }).getByRole("link");
  await expect(invitation).toContainText("Mei", { timeout: 10_000 });
  await invitation.click();
  await two.getByRole("button", { name: "Join" }).click();
  await expect(seats.getByRole("listitem")).toHaveText(["Mei (you)", "Lan", "empty", "empty"], { timeout: 10_000 });

  await one.getByRole("button", { name: "Add AI player" }).click();
  await expect(seats.getByRole("listitem").nth(2)).toHaveText("AI player");
  await one.getByRole("button", { name: "Add AI player" }).click();
  await expect(seats.getByRole("listitem").nth(3)).toHaveText("AI player");
  await one.getByRole("button", { name: "Start match" }).click();

  // Both pages move to the table page.
  for (const p of [one, two]) {
    await expect(p).toHaveURL(/\/play\/[^?]+\?token=.+/, { timeout: 10_000 });
    await expect(hand(p).getByRole("button")).toHaveCount(27);
  }
  await expect(one.getByRole("region", { name: "next opponent", exact: true })).toContainText("Lan");
  await expect(one.getByRole("region", { name: "partner", exact: true })).toContainText("AI player");
  await expect(two.getByRole("region", { name: "previous opponent", exact: true })).toContainText("Mei");

  const results = await Promise.all([one, two].map((p: Page) => playHand(p)));
  expect(results).toEqual(["Hand over", "Hand over"]);
  for (const p of [one, two]) expect(await p.getByText(/^(1st|2nd|3rd|4th)$/).count()).toBe(4);
});
