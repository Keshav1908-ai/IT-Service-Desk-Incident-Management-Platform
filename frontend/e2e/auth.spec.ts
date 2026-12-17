import { expect, test } from "@playwright/test";

import { ACCOUNTS, login, logout } from "./helpers";

test.describe("authentication", () => {
  test("rejects wrong credentials without revealing which field was wrong", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(ACCOUNTS.engineer);
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText("didn't match an active account");
    await expect(page).toHaveURL(/\/login/);
  });

  test("validates the form before submitting", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter your email address")).toBeVisible();
  });

  test("redirects anonymous visitors to sign in and back afterwards", async ({ page }) => {
    await page.goto("/tickets/mine");
    await expect(page).toHaveURL(/\/login/);
    await page.getByTestId("demo-employee").click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/tickets\/mine/);
    await expect(page.getByRole("heading", { name: "My tickets" })).toBeVisible();
  });

  test("keeps the session across a reload via the refresh cookie, and signs out", async ({ page }) => {
    await login(page, "manager");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening), Priya/);
    await logout(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});
