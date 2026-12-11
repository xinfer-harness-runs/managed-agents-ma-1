import { expect, type APIRequestContext, type Page } from "@playwright/test";

export async function createTable(request: APIRequestContext, body: object) {
  const res = await request.post("/test/tables", { data: body });
  expect(res.status()).toBe(200);
  return (await res.json()) as { tableId: string; matchId: string; seatTokens: (string | null)[] };
}

export async function startHand(request: APIRequestContext, tableId: string) {
  expect((await request.post("/test/tables/" + tableId + "/start", { data: {} })).status()).toBe(200);
}

export async function setDeck(request: APIRequestContext, tableId: string, deck: string[]) {
  expect((await request.post("/test/tables/" + tableId + "/deck", { data: { deck } })).status()).toBe(200);
}

/** Opens the table page of seat 0 and waits for its first state. */
export async function openTable(page: Page, t: { tableId: string; seatTokens: (string | null)[] }, seat = 0) {
  await page.goto("/play/" + t.tableId + "?token=" + t.seatTokens[seat]);
  await expect(page.locator("main.table-page")).toBeVisible();
}

export const version = async (page: Page) => Number(await page.locator("main.table-page").getAttribute("data-version"));

export async function waitForChange(page: Page, from: number) {
  await expect.poll(() => version(page), { timeout: 30_000 }).toBeGreaterThan(from);
}

export const hand = (page: Page) => page.getByRole("region", { name: "your hand" });
export const turn = (page: Page) => page.getByRole("status", { name: "turn" });

/**
 * Plays the hand out from the page, the way a person would: on each turn press "Hint", then "Play" when it selected
 * cards, or "Pass" when it didn't. Gives and returns tribute cards the same way. Returns at "Hand over".
 */
export async function playHand(page: Page, onTurn?: () => Promise<void>) {
  for (let i = 0; i < 400; i++) {
    await expect(turn(page)).toHaveText(/^(Your turn|Hand over|Match over)$/, { timeout: 60_000 });
    const text = await turn(page).textContent();
    if (text !== "Your turn") return text;
    if (onTurn) await onTurn();
    const before = await version(page);
    await page.getByRole("button", { name: "Hint" }).click();
    const pressed = await hand(page).locator('button[aria-pressed="true"]').count();
    if (pressed > 0) await page.getByRole("button", { name: "Play" }).click();
    else await page.getByRole("button", { name: "Pass" }).click();
    await waitForChange(page, before);
  }
  throw new Error("the hand did not end");
}

let people = 0;
export const newEmail = () => "e2e-" + Date.now().toString(36) + "-" + ++people + "-" + Math.random().toString(36).slice(2, 7) + "@example.com";

/** The code in the newest email to an address (the test email provider keeps them). */
export async function lastCode(request: APIRequestContext, email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(async () => {
      const list = await (await request.get("/test/emails?to=" + encodeURIComponent(email))).json();
      code = list.length ? list[list.length - 1].text.match(/\d{6}/)?.[0] : undefined;
      return code;
    })
    .toBeTruthy();
  return code!;
}

/** Makes a confirmed account through the accounts interface. */
export async function makeAccount(request: APIRequestContext, displayName: string) {
  const email = newEmail();
  const password = "password-" + Math.random().toString(36).slice(2, 8);
  expect((await request.post("/api/signup", { data: { email, password, displayName } })).status()).toBe(201);
  const code = await lastCode(request, email);
  expect((await request.post("/api/signup/confirm", { data: { email, code } })).status()).toBe(200);
  return { email, password, displayName };
}

/** Signs in on the page /signin, the way a person does, and waits for the home page. */
export async function signInOnPage(page: Page, who: { email: string; password: string }) {
  await page.goto("/signin");
  await page.getByRole("textbox", { name: "Email" }).fill(who.email);
  await page.getByRole("textbox", { name: "Password" }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Start a table with three bots" })).toBeVisible();
}
