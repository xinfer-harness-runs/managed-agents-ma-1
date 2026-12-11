import { test, expect } from "@playwright/test";
import { createTable, openTable, startHand, hand } from "./helpers.js";
import { deckFor } from "../unit/helpers.js";

const JOKER_DECK = deckFor([["SJ", "BJ", "QS", "10H"], [], [], []]);

async function colour(l: import("@playwright/test").Locator) {
  return l.evaluate((el) => getComputedStyle(el).color);
}

test("the jokers' faces show JOKER and a star, black on the small joker and red on the big (R26)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], deck: JOKER_DECK, firstLeader: 1 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  const small = hand(page).getByRole("button", { name: "small joker", exact: true });
  const big = hand(page).getByRole("button", { name: "big joker", exact: true });
  for (const j of [small, big]) {
    await expect(j).toContainText("JOKER");
    await expect(j).toContainText("★");
    const text = (await j.textContent())!.toLowerCase();
    expect(text).not.toContain("small");
    expect(text).not.toContain("big");
    expect(await j.locator("img, svg").count()).toBe(0);
  }
  const black = await colour(small.locator(".star"));
  const red = await colour(big.locator(".star"));
  expect(black).toBe("rgb(17, 17, 17)");
  expect(red).toBe("rgb(196, 22, 28)");
  expect(await colour(small.locator(".joker-word"))).toBe(black);
  expect(await colour(big.locator(".joker-word"))).toBe(red);

  await page.getByRole("button", { name: "中文" }).click();
  const zhHand = page.getByRole("region", { name: "我的手牌" });
  await expect(zhHand.getByRole("button", { name: "小王", exact: true })).toContainText("JOKER");
  await expect(zhHand.getByRole("button", { name: "大王", exact: true })).toContainText("★");
});

test("English and Chinese: the language button switches the whole page at once and the choice holds (R28)", async ({ page, request }) => {
  const t = await createTable(request, { seats: ["open", "open", "open", "open"], deck: JOKER_DECK, firstLeader: 0 });
  await openTable(page, t);
  await startHand(request, t.tableId);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const queen = hand(page).getByRole("button", { name: "queen of spades" });
  await queen.click();
  await expect(queen).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("button", { name: "English" })).toBeVisible();
  const zhHand = page.getByRole("region", { name: "我的手牌" });
  await expect(zhHand.getByRole("button", { name: "黑桃Q" })).toHaveAttribute("aria-pressed", "true");
  await expect(zhHand.getByRole("button", { name: "红桃10" })).toBeVisible();
  await expect(zhHand.getByRole("button")).toHaveCount(27);
  for (const name of ["我", "对家", "下家", "上家"]) await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  for (const name of ["出牌", "过", "提示"]) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "回合" })).toHaveText("轮到你出牌");
  await expect(page.getByRole("status", { name: "级别" })).toHaveText("我方：2。对方：2。");
  await expect(page.getByRole("timer", { name: "剩余时间" })).toBeVisible();
  await expect(page.getByRole("region", { name: "对家" })).toContainText("27张");

  // The choice holds after a reload and on every page.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("button", { name: "出牌" })).toBeVisible();
  // From group 2 the display name is asked on the sign-up page, and the home page needs a sign-in to start a table.
  await page.goto("/signup");
  await expect(page.getByRole("textbox", { name: "昵称" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "关于" })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("link", { name: "About" })).toBeVisible();
});

test("the About page introduces Guandan in English and Chinese (R29)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "About Guandan" })).toBeVisible();
  for (const name of ["What is Guandan", "How to play", "The rules"]) {
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  const text = (await page.locator("main").textContent())!.toLowerCase();
  for (const term of ["level card", "wild heart", "bomb", "straight flush", "four jokers", "tribute", "return tribute"]) {
    expect(text).toContain(term);
  }
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByRole("heading", { name: "关于掼蛋" })).toBeVisible();
  for (const name of ["什么是掼蛋", "玩法", "规则"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const zh = (await page.locator("main").textContent())!;
  for (const term of ["级牌", "逢人配", "炸弹", "同花顺", "四大天王", "进贡", "还贡"]) expect(zh).toContain(term);
});
