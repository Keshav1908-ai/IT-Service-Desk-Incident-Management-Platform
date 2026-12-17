import { expect, test } from "@playwright/test";

import { login, logout, runAction } from "./helpers";

test.describe("ticket lifecycle", () => {
  test("employee creates a ticket: validation, priority preview, then the workspace", async ({ page }) => {
    await login(page, "employee");
    await page.goto("/tickets/new");

    await page.getByRole("button", { name: "Submit ticket" }).click();
    await expect(page.getByText(/Use at least 5 characters/)).toBeVisible();
    await expect(page.locator("#category-error")).toHaveText("Choose a category");

    const title = `E2E printer jam on floor 3 ${Date.now()}`;
    await page.getByLabel("Summary").fill(title);
    await page.getByLabel("What happened?").fill("The shared printer on floor 3 reports a paper jam that won't clear after restarting it.");
    await page.getByRole("combobox", { name: "Category", exact: true }).click();
    await page.getByRole("option").first().click();

    // Priority preview follows the impact x urgency matrix.
    const preview = page.getByTestId("priority-preview");
    await expect(preview).toHaveText("P3 Medium");
    await page.getByRole("radiogroup", { name: "Impact" }).getByRole("radio", { name: "High" }).click();
    await page.getByRole("radiogroup", { name: "Urgency" }).getByRole("radio", { name: "High" }).click();
    await expect(preview).toHaveText("P1 Critical");
    await page.getByRole("radiogroup", { name: "Impact" }).getByRole("radio", { name: "Low" }).click();
    await page.getByRole("radiogroup", { name: "Urgency" }).getByRole("radio", { name: "Low" }).click();
    await expect(preview).toHaveText("P4 Low");

    await page.getByRole("button", { name: "Submit ticket" }).click();
    await expect(page).toHaveURL(/\/tickets\/\d+$/);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByText(/INC-\d{4}-\d{4}/).first()).toBeVisible();

    // The requester can reply on their own ticket.
    await page.getByRole("textbox", { name: "Reply" }).fill("Adding: the jam light is still blinking.");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.getByText("Adding: the jam light is still blinking.")).toBeVisible();
  });

  test("engineer works a ticket and internal notes stay hidden from the requester", async ({ page }) => {
    // Employee raises a ticket.
    await login(page, "employee");
    await page.goto("/tickets/new");
    const title = `E2E VPN client crash ${Date.now()}`;
    await page.getByLabel("Summary").fill(title);
    await page.getByLabel("What happened?").fill("The VPN client crashes immediately after entering the one-time code.");
    await page.getByRole("combobox", { name: "Category", exact: true }).click();
    await page.getByRole("option").first().click();
    await page.getByRole("button", { name: "Submit ticket" }).click();
    await expect(page).toHaveURL(/\/tickets\/\d+$/);
    const url = page.url();
    await logout(page);

    // Admin picks it up, adds an internal note and puts it on hold.
    await login(page, "admin");
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await runAction(page, "Start work");
    await expect(page.getByText("In progress").first()).toBeVisible();
    await page.getByRole("switch", { name: "Make this an internal note" }).click();
    await page.getByRole("textbox", { name: "Internal note" }).fill("Known issue with client 5.2, staff only.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Known issue with client 5.2, staff only.")).toBeVisible();

    await runAction(page, "Put on hold…");
    await page.getByRole("dialog").getByLabel("Reason").fill("Waiting for the requester's client version");
    await page.getByRole("button", { name: "Put on hold" }).click();
    await expect(page.getByText("Pending requester").first()).toBeVisible();
    await expect(page.getByText(/clock is paused/)).toBeVisible();
    await logout(page);

    // Requester sees the status but not the internal note.
    await login(page, "employee");
    await page.goto(url);
    await expect(page.getByText("Waiting for the requester", { exact: true })).toBeVisible();
    await expect(page.getByText("Waiting for the requester's client version")).toBeVisible();
    await expect(page.getByText("Known issue with client 5.2, staff only.")).toHaveCount(0);
  });

  test("tickets table filters by priority and switches to the board", async ({ page }) => {
    await login(page, "manager");
    await page.goto("/tickets");
    await page.getByRole("button", { name: "Filter by Priority" }).click();
    const filtered = page.waitForResponse((r) => r.url().includes("/api/v1/tickets?") && r.url().includes("priority=P1"));
    await page.getByRole("option", { name: /P1 Critical/ }).click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/priority=P1/);
    await filtered;
    const rows = page.locator("tbody tr");
    await expect(rows.first()).toBeVisible();
    await expect(page.getByText("Updating…")).toHaveCount(0);
    for (const row of await rows.allInnerTexts()) expect(row).toContain("P1");

    await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Board" }).click();
    await expect(page.getByRole("region", { name: "Open column" })).toBeVisible();
  });
});
