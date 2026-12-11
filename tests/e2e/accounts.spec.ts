import { test, expect } from "@playwright/test";
import { lastCode, makeAccount, signInOnPage } from "./helpers.js";

test("signing up and signing in are separate pages that link to each other (R36)", async ({ page }) => {
  await page.goto("/signup");
  for (const name of ["Email", "Password", "Display name"]) await expect(page.getByRole("textbox", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/signin$/);
  for (const name of ["Email", "Password"]) await expect(page.getByRole("textbox", { name })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Display name" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign up" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("button", { name: "Send code" })).toBeVisible();
});

test("a person resets a forgotten password with a code; only the new password signs in (R37)", async ({ page, request }) => {
  const who = await makeAccount(request, "Lan");
  await signInOnPage(page, who);
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.goto("/forgot-password");
  await page.getByRole("textbox", { name: "Email" }).fill(who.email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("textbox", { name: "New password" })).toBeVisible();
  // The newest email holds the reset code.
  await expect.poll(async () => (await (await request.get("/test/emails?to=" + who.email)).json()).length).toBe(2);
  await page.getByRole("textbox", { name: "Code" }).fill(await lastCode(request, who.email));
  await page.getByRole("textbox", { name: "New password" }).fill("brand-new-password");
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByText("Your password is reset.")).toBeVisible();

  await page.goto("/signin");
  await page.getByRole("textbox", { name: "Email" }).fill(who.email);
  await page.getByRole("textbox", { name: "Password" }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("The email or the password is wrong.")).toBeVisible();
  await signInOnPage(page, { email: who.email, password: "brand-new-password" });
});

test("the new pages read in Chinese too (R28)", async ({ page }) => {
  await page.goto("/signup");
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  for (const name of ["邮箱", "密码", "昵称"]) await expect(page.getByRole("textbox", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "注册" })).toBeVisible();
  await page.getByRole("link", { name: "登录" }).click();
  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  await page.getByRole("link", { name: "忘记密码？" }).click();
  await expect(page.getByRole("button", { name: "发送验证码" })).toBeVisible();
  await page.goto("/");
  for (const name of ["登录", "注册", "关于"]) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
});
