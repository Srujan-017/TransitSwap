import { defineConfig } from "@playwright/test"
import "./e2e/oneDriveFiles"

// Upgrade plan, task 17: records the demonstration as a video, for exam day. Runs the same local copy as `npm run demo:local`.
//   npm run demo:record   → docs/demo/video/TransitSwap_Demo.webm (not kept in Git)
const size = { width: 1280, height: 720 }
export default defineConfig({
  testDir: "./e2e",
  testMatch: /record-demo\.spec\.ts/,
  timeout: 420_000,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL: "http://localhost:5173", viewport: size, video: { mode: "on", size }, trace: "off", actionTimeout: 20_000 },
  projects: [{ name: "chromium" }],
  webServer: { command: "node scripts/demo-local.mjs", port: 5173, timeout: 150_000, reuseExistingServer: false },
})
