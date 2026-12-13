import { test, expect, type Page } from "@playwright/test";
import { createTable, openTable, startHand, setDeck, hand, turn } from "./helpers.js";
import { SeatClient } from "../integration/client.js";
import { actAndWait, playHandOut } from "../integration/drive.js";
import { makeDeck } from "../../src/rules/cards.js";
import { allowedTribute } from "../../src/rules/game.js";

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const tributeStatus = (page: Page) => page.getByRole("status", { name: "tribute" });

test("every player sees the whole tribute exchange (R22)", async ({ page, browser, request, baseURL }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0, clockSeconds: 120 });
  // Hand 1, played through the seat protocol: seats finish 0, 2, 3, 1.
  const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(baseURL!, tok!)));
  await Promise.all(seats.map((s) => s.nextState()));
  await startHand(request, t.tableId);
  await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
  await playHandOut(seats);

  // Hand 2: seats 1 and 3 give; the big jokers sit with seats 0 and 1, so the tribute isn't refused.
  const deck = makeDeck();
  [deck[104], deck[107]] = [deck[107], deck[104]];
  await setDeck(request, t.tableId, deck);
  await startHand(request, t.tableId);
  const dealt = await seats[3].nextState((m) => m.handNumber === 2);

  await openTable(page, t, 0);
  const giverPage = await (await browser.newContext({ viewport: page.viewportSize()! })).newPage();
  await openTable(giverPage, t, 1);

  // Places, from the time a seat finishes until the first play of the next hand.
  await expect(region(page, "you")).toContainText("1st");
  await expect(region(page, "partner")).toContainText("2nd");
  await expect(region(page, "previous opponent")).toContainText("3rd");
  await expect(region(page, "next opponent")).toContainText("4th");
  await expect(tributeStatus(page)).toHaveText("Next opponent and previous opponent give tribute.");

  // The giver sees which cards may go.
  await expect(tributeStatus(giverPage)).toContainText("Give your highest card");
  const giverHand = hand(giverPage);
  await expect(giverHand.getByRole("button", { name: "big joker" })).toBeEnabled();
  await expect(giverHand.getByRole("button", { name: "2 of hearts" }).first()).toBeDisabled();
  await giverHand.getByRole("button", { name: "big joker" }).click();
  await giverPage.getByRole("button", { name: "Play" }).click();
  await expect(region(page, "next opponent")).toContainText("26 cards");

  const card3 = allowedTribute(dealt.hand, 5)[0];
  await actAndWait(seats[3], { type: "tribute", card: card3 });

  await expect(tributeStatus(page)).toContainText("Next opponent gave you the big joker.");
  await expect(tributeStatus(page)).toContainText("Previous opponent gave partner the");
  await expect(tributeStatus(page)).toContainText("Return a card from 2 to 10");
  await expect(region(page, "next opponent")).toContainText("big joker");
  await expect(region(page, "you")).toContainText("28 cards");
  await expect(hand(page).locator(".card.received")).toHaveCount(1);
  await expect(hand(page).locator(".card.received")).toHaveAttribute("aria-label", "big joker");
  for (const joker of await hand(page).getByRole("button", { name: "big joker" }).all()) await expect(joker).toBeDisabled();
  await expect(hand(page).getByRole("button", { name: "2 of spades" })).toBeEnabled();

  await hand(page).getByRole("button", { name: "2 of spades" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(tributeStatus(page)).toContainText("You returned the 2 of spades.");
  await expect(region(page, "you")).toContainText("2 of spades");
  await expect(tributeStatus(giverPage)).toContainText("You gave previous opponent the big joker. Previous opponent returned the 2 of spades.");

  await seats[2].nextState((m) => m.phase === "returnTribute");
  const s2 = seats[2].latestState();
  await actAndWait(seats[2], { type: "returnTribute", card: s2.hand.find((c: string) => c === "2C") });
  await expect(tributeStatus(page)).toContainText("Partner returned the 2 of clubs.");
  await expect(region(page, "partner")).toContainText("2 of clubs");
  await expect(region(page, "previous opponent")).toContainText(/\d of|jack|queen|king|ace|joker/);
  await expect(turn(giverPage)).toHaveText("Your turn");

  // After the first play, the places and the cards leave the table; the status stays.
  await giverPage.getByRole("button", { name: "Hint" }).click();
  await giverPage.getByRole("button", { name: "Play" }).click();
  await expect(region(page, "you")).not.toContainText("1st");
  await expect(region(page, "you")).not.toContainText("2 of spades");
  await expect(hand(page).locator(".card.received")).toHaveCount(0);
  await expect(tributeStatus(page)).toContainText("Next opponent gave you the big joker.");
  seats.forEach((s) => s.close());
});

test("refused tribute says so (R22)", async ({ page, request, baseURL }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], deck: makeDeck(), firstLeader: 0, clockSeconds: 120 });
  const seats = await Promise.all(t.seatTokens.map((tok) => SeatClient.connect(baseURL!, tok!)));
  await Promise.all(seats.map((s) => s.nextState()));
  await startHand(request, t.tableId);
  await Promise.all(seats.map((s) => s.nextState((m) => m.phase === "play")));
  await playHandOut(seats);
  await setDeck(request, t.tableId, makeDeck());
  await startHand(request, t.tableId);
  await openTable(page, t, 2);
  await expect(tributeStatus(page)).toHaveText("Tribute refused: the givers hold both big jokers.");
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByRole("status", { name: "进贡" })).toContainText("抗贡");
  await expect(page.getByRole("region", { name: "对家" })).toContainText("头游");
  seats.forEach((s) => s.close());
});

test("the countdown and the warning when time runs out (R21)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], firstLeader: 0, clockSeconds: 2 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  const timer = page.getByRole("timer", { name: "time left" });
  await expect(timer).toHaveText(/^[12]$/);
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("Time is up: the table is waiting for you to lead.");
  await expect(timer).toHaveText("0");
  await page.waitForTimeout(4500);
  await expect(alert).toHaveText("Time is up: the table is waiting for you to lead.");

  await page.getByRole("button", { name: "Hint" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(alert).toHaveText("Time is up: next opponent passed.", { timeout: 5000 });
  await expect(page.getByRole("region", { name: "next opponent" })).toContainText("Pass");
});

test("the countdown shows the same time left after a reload (R21)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], firstLeader: 2, clockSeconds: 30 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  const timer = page.getByRole("timer", { name: "time left" });
  await expect(timer).toHaveText(/^(30|29)$/);
  await page.waitForTimeout(3000);
  const before = Number(await timer.textContent());
  expect(before).toBeLessThanOrEqual(28);
  await page.reload();
  await expect(timer).toHaveText(/^\d+$/);
  const after = Number(await timer.textContent());
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});
