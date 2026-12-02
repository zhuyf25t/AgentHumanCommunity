const { join } = require("node:path");

module.exports = {
  testDir: join(process.env.AHC_065_DRIVER_ROOT, "frontend", "e2e"),
  testMatch: "m45-qa-world.spec.ts",
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: process.env.AHC_065_PLAYWRIGHT_JSON }]],
  use: {
    browserName: "chromium",
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    baseURL: process.env.AHC_PUBLIC_ORIGIN,
    launchOptions: {
      ignoreDefaultArgs: [
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
      ],
    },
  },
};
