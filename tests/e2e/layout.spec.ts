import { test, expect, type Page, type Locator } from "@playwright/test";
import { createTable, openTable, startHand, playHand, hand } from "./helpers.js";
import { deckFor } from "../unit/helpers.js";

type Box = { x: number; y: number; width: number; height: number };
const mid = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const box = async (l: Locator) => (await l.boundingBox())!;
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const SEATS = ["you", "partner", "next opponent", "previous opponent"];

async function seatBoxes(page: Page) {
  const out: Record<string, Box> = {};
  for (const name of SEATS) out[name] = await box(region(page, name));
  return out;
}

async function fixedBoxes(page: Page) {
  const out: Record<string, Box> = await seatBoxes(page);
  out["your hand"] = await box(hand(page));
  for (const name of ["Play", "Pass", "Hint"]) out[name] = await box(page.getByRole("button", { name, exact: true }));
  return out;
}

test("the seats sit as at a real table (R21)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "bot", "bot", "bot"] });
  await openTable(page, t);
  const b = await seatBoxes(page);
  const you = mid(b["you"]), partner = mid(b["partner"]), next = mid(b["next opponent"]), prev = mid(b["previous opponent"]);
  const width = page.viewportSize()!.width;
  expect(partner.y).toBeLessThan(Math.min(next.y, prev.y));
  expect(you.y).toBeGreaterThan(Math.max(next.y, prev.y));
  expect(next.x).toBeGreaterThan(width / 2);
  expect(prev.x).toBeLessThan(width / 2);
  for (const m of [partner, you]) {
    expect(m.x).toBeGreaterThan(prev.x);
    expect(m.x).toBeLessThan(next.x);
  }
});

test("the buttons sit in one row between the table and the hand, centered (R25)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "bot", "bot", "bot"] });
  await openTable(page, t);
  await startHand(request, t.tableId);
  await expect(hand(page).getByRole("button")).toHaveCount(27);
  const b = await fixedBoxes(page);
  expect(b["Play"].x).toBeLessThan(b["Pass"].x);
  expect(b["Pass"].x).toBeLessThan(b["Hint"].x);
  expect(Math.abs(mid(b["Play"]).y - mid(b["Hint"]).y)).toBeLessThan(2);
  const seatsBottom = Math.max(...SEATS.map((s) => b[s].y + b[s].height));
  expect(b["Play"].y).toBeGreaterThanOrEqual(seatsBottom);
  expect(b["Play"].y + b["Play"].height).toBeLessThanOrEqual(b["your hand"].y);
  const rowMiddle = (b["Play"].x + b["Hint"].x + b["Hint"].width) / 2;
  const width = page.viewportSize()!.width;
  expect(Math.abs(rowMiddle - width / 2)).toBeLessThanOrEqual(10);

  if (width < 500) {
    // Small side margins and space between cards on a phone.
    const left = Math.min(...SEATS.map((s) => b[s].x));
    const right = Math.max(...SEATS.map((s) => b[s].x + b[s].width));
    expect(left).toBeLessThanOrEqual(12);
    expect(right).toBeGreaterThanOrEqual(width - 12);
    expect(b["your hand"].x).toBeLessThanOrEqual(12);
    expect(b["your hand"].x + b["your hand"].width).toBeGreaterThanOrEqual(width - 12);
    const cards = await hand(page).getByRole("button").all();
    const boxes = await Promise.all(cards.map(box));
    for (let i = 1; i < boxes.length; i++) {
      if (Math.abs(boxes[i].y - boxes[i - 1].y) < 2) {
        expect(boxes[i].x - (boxes[i - 1].x + boxes[i - 1].width)).toBeGreaterThanOrEqual(8);
      }
    }
  }
});

test("the language button sits in the top-right corner of every page (R28)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "bot", "bot", "bot"] });
  for (const path of ["/", "/about", "/signup", "/signin", "/forgot-password", "/tables/" + t.tableId, "/play/" + t.tableId + "?token=" + t.seatTokens[0]]) {
    await page.goto(path);
    const b = await box(page.getByRole("button", { name: "中文" }));
    expect(b.y).toBeLessThanOrEqual(100);
    expect(page.viewportSize()!.width - (b.x + b.width)).toBeLessThanOrEqual(48);
  }
});

// Seat 0 holds eight 3s and both wild hearts at level 2: a bomb of ten.
const BOMB_DECK = deckFor([["3S", "3S", "3H", "3H", "3C", "3C", "3D", "3D", "2H", "2H"], [], [], []]);

test("a play of 10 cards shows every card's rank and suit, in the region (R21)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], deck: BOMB_DECK, firstLeader: 0 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  await expect(hand(page).getByRole("button")).toHaveCount(27);

  for (const name of ["3 of spades", "3 of hearts", "3 of clubs", "3 of diamonds", "2 of hearts"]) {
    const both = hand(page).getByRole("button", { name, exact: true });
    await both.nth(0).click();
    await both.nth(1).click();
  }
  await page.getByRole("button", { name: "Play" }).click();
  const you = region(page, "you");
  await expect(you.locator(".pcard")).toHaveCount(10);
  await expect(you).toContainText("3 of spades");
  const regionBox = await box(you);
  const cards = await you.locator(".pcard").all();
  const cardBoxes = await Promise.all(cards.map(box));
  const corners = await Promise.all(cards.map((c) => box(c.locator(".corner"))));
  for (let i = 0; i < cards.length; i++) {
    const c = cardBoxes[i];
    expect(c.x).toBeGreaterThanOrEqual(regionBox.x);
    expect(c.y).toBeGreaterThanOrEqual(regionBox.y);
    expect(c.x + c.width).toBeLessThanOrEqual(regionBox.x + regionBox.width);
    expect(c.y + c.height).toBeLessThanOrEqual(regionBox.y + regionBox.height);
    await expect(cards[i]).toContainText(/(3|2)/);
    await expect(cards[i]).toContainText(/[♠♥♣♦]/);
    for (let j = i + 1; j < cards.length; j++) {
      const k = corners[i], o = cardBoxes[j];
      const overlap = k.x < o.x + o.width && o.x < k.x + k.width && k.y < o.y + o.height && o.y < k.y + k.height;
      expect(overlap, "card " + j + " covers the corner of card " + i).toBe(false);
    }
  }

});

test("nothing on the table page moves while a hand is played (R27)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "bot", "bot", "bot"], deck: BOMB_DECK, firstLeader: 0, botDelayMs: 30 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  await expect(hand(page).getByRole("button")).toHaveCount(27);
  const start = await fixedBoxes(page);
  const check = async () => {
    const now = await fixedBoxes(page);
    for (const [name, b] of Object.entries(start)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(now[name][key] - b[key]), name + " " + key).toBeLessThanOrEqual(2);
      }
    }
  };
  await check();
  await playHand(page, check);
  await check();
});
