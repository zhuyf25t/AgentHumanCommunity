const path = require("node:path");
const root = path.join(path.dirname(__dirname), "m3-029-r1", "frontend");
if (path.resolve(process.cwd()).toLowerCase() !== root.toLowerCase()) throw Error("Unexpected frontend");
const base = require(path.join(root, "playwright.config.ts")).default;
module.exports = {
  ...base, testDir: path.join(root, "e2e"), outputDir: process.env.AHC_029_RESULTS,
  ...(process.env.AHC_029_GROUP==="A6" ? {projects:[
    {name:"legacy",testMatch:/[\\/](m0-world|m1-map|m1-auth|m1-profile|m1-ws|m1-walk)\.spec\.ts$/},
    {name:"friends",dependencies:["legacy"],testMatch:/[\\/]m3-friends\.spec\.ts$/},
    {name:"circles",dependencies:["friends"],testMatch:/[\\/]m3-circles\.spec\.ts$/}
  ]} : {}),
  retries: 0, workers: 1, reporter: [["list"], [path.join(__dirname, "reporter.cjs")]],
  use: { ...base.use, browserName: "chromium", channel: "chromium", headless: true,
    launchOptions: { channel: "chromium", headless: true, ignoreDefaultArgs: [
      "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"
    ] } }
};
