import { expect, type Page } from "@playwright/test";

export const PASSWORD = "Demo@12345";
export const ACCOUNTS = {
  admin: "admin@demo.example.com",
  manager: "priya.raman@demo.example.com",
  engineer: "daniel.okafor@demo.example.com",
  employee: "grace.liu@demo.example.com",
} as const;
export type Role = keyof typeof ACCOUNTS;

export async function login(page: Page, role: Role) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ACCOUNTS[role]);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening)/);
}

export async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

export const sidebar = (page: Page) => page.getByRole("complementary", { name: "Main navigation" });

/** Clicks a ticket action whether it's a primary button or tucked into the actions menu. */
export async function runAction(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await page.getByRole("button", { name: /More actions|^Actions/ }).click();
  await page.getByRole("menuitem", { name }).click();
}
