import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a real backend with seed data:
 *   backend:  uvicorn app.main:app --port 8000   (after `python -m scripts.seed --reset`)
 *   frontend: started automatically below, or reused if already running on :5173.
 * The suite creates tickets and comments, so re-seed for a pristine demo afterwards.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:5173";

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: "node node_modules/vite/bin/vite.js --port 5173 --strictPort",
    url: baseURL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
