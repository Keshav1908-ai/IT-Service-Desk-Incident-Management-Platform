import { expect, test } from "@playwright/test";

import { login, sidebar } from "./helpers";

test.describe("role-based navigation", () => {
  test("employee sees only self-service areas and is blocked from admin pages", async ({ page }) => {
    await login(page, "employee");
    const nav = sidebar(page);
    await expect(nav.getByRole("link", { name: "My tickets" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Create ticket" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "All tickets" })).toHaveCount(0);
    await expect(nav.getByText("Administration")).toHaveCount(0);
    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "You don't have access to this page" })).toBeVisible();
  });

  test("engineer sees team queues but not oversight or administration", async ({ page }) => {
    await login(page, "engineer");
    const nav = sidebar(page);
    await expect(nav.getByRole("link", { name: "Unassigned queue" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Escalated incidents" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "SLA monitoring" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "User management" })).toHaveCount(0);
  });

  test("admin sees every section", async ({ page }) => {
    await login(page, "admin");
    const nav = sidebar(page);
    for (const name of ["All tickets", "Reports & analytics", "User management", "SLA policies", "Automation rules", "Audit logs", "Settings"]) {
      await expect(nav.getByRole("link", { name })).toBeVisible();
    }
  });

  test("command palette searches tickets", async ({ page }) => {
    await login(page, "admin");
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Search and commands" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox").fill("INC-");
    await expect(dialog.getByRole("option").first()).toContainText("INC-");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/tickets\/\d+/);
  });
});

test.describe("dashboards", () => {
  for (const role of ["admin", "manager", "engineer", "employee"] as const) {
    test(`${role} dashboard loads live data`, async ({ page }) => {
      await login(page, role);
      await expect(page.locator(".skeleton")).toHaveCount(0, { timeout: 15_000 });
      if (role === "employee") {
        await expect(page.getByText("Requests submitted")).toBeVisible();
      } else {
        await expect(page.getByText(role === "engineer" ? "Assigned to me" : "Active tickets").first()).toBeVisible();
      }
      await expect(page.getByText("Couldn't load this")).toHaveCount(0);
    });
  }

  test("admin can change the dashboard date range", async ({ page }) => {
    await login(page, "admin");
    await page.getByRole("button", { name: "Last 30 days" }).click();
    await page.getByRole("button", { name: "Last 7 days" }).click();
    await expect(page).toHaveURL(/range=7d/);
    await expect(page.getByText("Created in period", { exact: true })).toBeVisible();
  });
});
