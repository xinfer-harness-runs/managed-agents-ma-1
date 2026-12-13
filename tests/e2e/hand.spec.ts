import { test, expect } from "@playwright/test";
import { createTable, openTable, startHand, playHand, hand, turn } from "./helpers.js";

test("a person plays a whole hand on the web table against three bots", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "bot", "bot", "bot"], botDelayMs: 30, firstLeader: 0 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  await expect(hand(page).getByRole("button")).toHaveCount(27);
  await expect(turn(page)).toHaveText("Your turn");
  await expect(page.getByRole("timer", { name: "time left" })).toHaveText(/^(30|29|28)$/);

  // Select and unselect a card by hand first.
  const first = hand(page).getByRole("button").first();
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "false");

  let plays = 0;
  const result = await playHand(page, async () => {
    plays++;
  });
  expect(result).toBe("Hand over");
  expect(plays).toBeGreaterThan(0);
  // Every seat shows its place at the end of the hand.
  const placesShown = await page.getByText(/^(1st|2nd|3rd|4th)$/).count();
  expect(placesShown).toBe(4);
});
