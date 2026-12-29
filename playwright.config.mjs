import { defineConfig } from "@playwright/test";

function server(workspace, port, path) {
  const origin = `http://127.0.0.1:${port}`;
  return {
    command: `npm exec --offline -w ${workspace} -- next dev --hostname 127.0.0.1 --port ${port}`,
    url: origin + path,
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_YALIES_API_URL: origin,
      NEXT_PUBLIC_SCRAPER_API_URL: origin,
      NEXT_PUBLIC_BACKEND_API_URL: origin,
    },
  };
}

export default defineConfig({
  testDir: "./scripts/dev",
  testMatch: "profile.spec.mjs",
  outputDir: "output/playwright",
  use: { serviceWorkers: "block" },
  // Safari handles text selection differently, so it also runs the tests tagged for it.
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" }, grep: /@safari/ },
  ],
  webServer: [server("yalies-web", 3000, "/profile"), server("yalies-dashboard", 3021, "/database/")],
});
