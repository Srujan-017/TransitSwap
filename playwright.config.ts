import { defineConfig, devices } from "@playwright/test"
import { outputDir } from "./e2e/oneDriveFiles"

// Phase 10 — one E2E happy path (register -> plan -> save -> feedback), per
// PROJECT_MASTER_PLAN.md §39 Phase 10. Both the frontend and backend are
// started as real dev servers for the test run (not mocked): the backend via
// backend/scripts/e2e-launch.js, which spins up a real in-memory MongoDB
// first (see that file's own comment) so register/save/feedback — all of
// which throw a 503 with no DB — actually work end to end.
export default defineConfig({
  testDir: "./e2e",
  outputDir,
  // The demonstration video has its own configuration (npm run demo:record).
  testIgnore: /record-demo/,
  timeout: 45_000,
  fullyParallel: false,
  // One at a time: the specs share one backend and one database, and running three browsers at once starves the dev servers.
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "node scripts/e2e-launch.js",
      cwd: "./backend",
      port: 5000,
      // ts-node type-checks the whole backend on start; with the full metro network and the flood and Kannada data that takes over a minute.
      timeout: 120_000,
      reuseExistingServer: false,
      // "Leave now" means a Monday morning here. At night the metro is closed, and what a rider is offered is rightly different.
      env: { TEST_CLOCK: "2026-12-28T08:45:00" },
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: "npm run dev",
      port: 5173,
      timeout: 30_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
})
