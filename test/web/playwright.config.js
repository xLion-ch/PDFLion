/**
 * The web app's end-to-end tests, against dist/web/ as scripts/serve-web.js
 * serves it, the way GitHub Pages does: in Playwright's WebKit as an iPad,
 * and in its Chromium as an Android tablet. `npm run test:web` builds the
 * app first.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;
const ROOT = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..");

/** Not 8080, which `npm run web:serve` takes. */
const PORT = 8091;

export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // On GitHub Actions also an HTML report, which the workflow keeps when a
  // test fails, and a test.only fails the run rather than skipping the rest.
  reporter: isCI ? [["list"], ["html", { open: "never", outputFolder: "../../playwright-report/web" }]] : "list",
  outputDir: "../../test-results/web",
  forbidOnly: isCI,
  // GitHub's macOS runners have 3 CPUs, of which Playwright would take half,
  // one worker, which runs the suite in about 30 minutes. Each test has a
  // profile and files of its own, and those that swap or stop the app's
  // files serve them on a port of their own, so two at once share nothing.
  workers: isCI ? 2 : undefined,
  // Tests rather than files go to the workers and to CI's shards, so that
  // the shards take about as long as each other, whatever a file holds.
  fullyParallel: true,
  // WebKit on GitHub's macOS runners has left the service worker's first
  // registration unsettled, which never happens here, and which the context
  // fixture now starts another browser for (installApp() in pdflion.js). CI
  // still tries a failed test once more, and reports it as flaky if it then
  // passes.
  retries: isCI ? 1 : 0,
  webServer: {
    command: `node scripts/serve-web.js --port ${PORT} dist/web`,
    cwd: ROOT,
    url: `http://localhost:${PORT}/PDFLion/`,
    reuseExistingServer: !isCI,
  },
  use: {
    baseURL: `http://localhost:${PORT}/PDFLion/`,
    // On GitHub Actions, a failed test's trace: the page's console, its
    // requests and its DOM, for failures that don't happen here.
    trace: isCI ? "retain-on-failure" : "off",
  },
  projects: [
    { name: "ipad-webkit", use: { ...devices["iPad Pro 11 landscape"], browserName: "webkit" } },
    {
      name: "tablet-chromium",
      use: { ...devices["Galaxy Tab S9 landscape"], browserName: "chromium" },
    },
  ],
});
