import { test, expect, type Page } from "@playwright/test";
import { makeAccount, signInOnPage, hand } from "./helpers.js";

/** The counts of a page's room voice (`window.__roomVoice`). */
type Stats = { joined: boolean; sentPackets: number; sentBytes: number; silentFrames: number; received: number[]; played: number[]; peaks: number[] };
const stats = (p: Page) =>
  p.evaluate(() => {
    const s = (window as unknown as { __roomVoice?: Stats }).__roomVoice;
    return s ? { ...s, received: [...s.received], played: [...s.played], peaks: [...s.peaks] } : null;
  });
const outputPeak = (p: Page) =>
  p.evaluate(() => (window as unknown as { __roomVoice: { outputPeak(): number } }).__roomVoice.outputPeak());
const heard = async (p: Page, seat: number) => (await stats(p))?.received[seat] ?? 0;

/** The page keeps hearing the seat: more packets come from it within a few seconds. */
async function keepsHearing(p: Page, seat: number) {
  const before = await heard(p, seat);
  await expect.poll(() => heard(p, seat), { timeout: 10_000 }).toBeGreaterThan(before + 5);
}

/** The page hears nothing more from the seat for 2.5 seconds. */
async function hearsNothingFrom(p: Page, seat: number) {
  await p.waitForTimeout(500);
  const before = await heard(p, seat);
  await p.waitForTimeout(2500);
  expect(await heard(p, seat)).toBe(before);
}

test("two people at a private table with room voice hear each other, and muting stops it (R54 to R58, R60, R62)", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const mei = await makeAccount(request, "Mei");
  const lan = await makeAccount(request, "Lan");
  const one = await (await browser.newContext()).newPage();
  const two = await (await browser.newContext()).newPage();
  await signInOnPage(one, mei);
  await signInOnPage(two, lan);

  // Mei creates a private table; "Room voice" is checked at first.
  await expect(one.getByRole("checkbox", { name: "Room voice" })).toBeChecked();
  await one.getByRole("button", { name: "Create private table" }).click();
  await expect(one).toHaveURL(/\/tables\/[^/]+$/);
  await expect(one.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
  await expect(one.getByRole("slider", { name: "Room volume" })).toHaveValue("100");
  await one.getByRole("textbox", { name: "Invite by email" }).fill(lan.email);
  await one.getByRole("button", { name: "Invite" }).click();
  await expect(one.getByText("Invitation sent.")).toBeVisible();

  // Lan joins from the invitation; the click that seats her starts her microphone and the room's sound.
  const invitation = two.getByRole("list", { name: "Invitations" }).getByRole("link");
  await expect(invitation).toContainText("Mei", { timeout: 10_000 });
  await invitation.click();
  await two.getByRole("button", { name: "Join" }).click();
  await expect(two.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");

  // Each one's voice reaches the other, and plays: Mei is seat 0 and Lan seat 1.
  await expect.poll(async () => (await stats(two))?.played[0] ?? 0, { timeout: 15_000 }).toBeGreaterThan(48000);
  await expect.poll(async () => (await stats(one))?.played[1] ?? 0, { timeout: 15_000 }).toBeGreaterThan(48000);
  expect((await stats(two))!.peaks[0]).toBeGreaterThan(0.01);
  expect((await stats(one))!.peaks[1]).toBeGreaterThan(0.01);
  await expect.poll(() => outputPeak(two), { timeout: 10_000 }).toBeGreaterThan(0.01);
  // A page never plays its own person's voice.
  expect((await stats(one))!.received[0]).toBe(0);
  expect((await stats(two))!.received[1]).toBe(0);

  // R62: the fake voice speaks half the time; the page sends nothing in its silences, and at most 32 kbit/s.
  const a = (await stats(one))!;
  await one.waitForTimeout(6000);
  const b = (await stats(one))!;
  expect(((b.sentBytes - a.sentBytes) * 8) / 6).toBeLessThanOrEqual(32_000);
  expect(b.sentPackets - a.sentPackets).toBeLessThan(100 * 0.8);
  expect(b.silentFrames - a.silentFrames).toBeGreaterThan(20);

  // Mute stops Mei's voice; she still hears Lan. Pressing it again brings her voice back.
  await one.getByRole("button", { name: "Mute" }).click();
  await expect(one.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
  await hearsNothingFrom(two, 0);
  await keepsHearing(one, 1);
  await one.getByRole("button", { name: "Mute" }).click();
  await expect(one.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
  await keepsHearing(two, 0);

  // The room volume is Lan's own: at 0 she hears nothing, while Mei's voice still comes.
  await two.getByRole("slider", { name: "Room volume" }).fill("0");
  await two.waitForTimeout(800);
  await outputPeak(two);
  for (let i = 0; i < 10; i++) {
    expect(await outputPeak(two)).toBeLessThan(0.0001);
    await two.waitForTimeout(200);
  }
  await keepsHearing(two, 0);
  await two.getByRole("slider", { name: "Room volume" }).fill("60");

  // Lan mutes before the match; muting and the volume carry over to the table page (R60).
  await two.getByRole("button", { name: "Mute" }).click();
  await one.getByRole("button", { name: "Add bot" }).click();
  await one.getByRole("button", { name: "Add AI player" }).click();
  await one.getByRole("button", { name: "Start match" }).click();
  for (const p of [one, two]) {
    await expect(p).toHaveURL(/\/play\/[^?]+\?token=.+/, { timeout: 10_000 });
    await expect(hand(p).getByRole("button")).toHaveCount(27);
  }
  await expect(two.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
  await expect(two.getByRole("slider", { name: "Room volume" })).toHaveValue("60");
  await expect(one.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
  // On the table page Lan still hears Mei, and Mei hears nothing from muted Lan until she unmutes.
  await keepsHearing(two, 0);
  await hearsNothingFrom(one, 1);
  await two.getByRole("button", { name: "Mute" }).click();
  await keepsHearing(one, 1);
});

test("a person who refuses the microphone gets no table and can try again; a table without room voice never asks (R55)", async ({ browser, request }) => {
  const mei = await makeAccount(request, "Mei");
  const context = await browser.newContext({ permissions: [] });
  const page = await context.newPage();
  await signInOnPage(page, mei);

  await page.getByRole("button", { name: "Create private table" }).click();
  await expect(page.getByRole("alert")).toContainText(/^Room voice needs the microphone/);
  await expect(page).toHaveURL(/\/$/);

  // In Chinese too.
  await page.getByRole("button", { name: "中文" }).click();
  await page.getByRole("button", { name: "创建私人牌桌" }).click();
  await expect(page.getByRole("alert")).toContainText(/^房间语音需要麦克风/);
  await page.getByRole("button", { name: "English" }).click();

  // Without room voice, the table is made and nothing asks for the microphone.
  await page.getByRole("checkbox", { name: "Room voice" }).uncheck();
  await page.getByRole("button", { name: "Create private table" }).click();
  await expect(page).toHaveURL(/\/tables\/[^/]+$/);
  await expect(page.getByRole("list", { name: "seats" }).getByRole("listitem")).toHaveText(["Mei (you)", "empty", "empty", "empty"]);
  await expect(page.getByRole("button", { name: "Mute" })).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Room volume" })).toHaveCount(0);

  // Allowing the microphone and trying again creates a table with room voice.
  await page.goto("/");
  await context.grantPermissions(["microphone"]);
  await expect(page.getByRole("checkbox", { name: "Room voice" })).toBeChecked();
  await page.getByRole("button", { name: "Create private table" }).click();
  await expect(page).toHaveURL(/\/tables\/[^/]+$/);
  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();
});
