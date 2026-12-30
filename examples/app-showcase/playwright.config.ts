import { defineConfig, devices } from '@playwright/test';

// Ambient `process` with `env` — types/node-shim.d.ts declares the global as
// `{ cwd(): string }` only, so each module that reads env widens it locally.
// Declared above the block comment below so that comment stays attached to the
// first emitted statement.
declare const process: { env: Record<string, string | undefined> };

/**
 * Showcase smoke — drives the console (served by the backend at /_console)
 * across every nav surface. `webServer` boots the real backend so CI only needs
 * to run `playwright test`; locally it reuses an already-running :3000.
 *
 * Run:  pnpm --filter @objectstack/example-showcase exec playwright test
 *       (`pnpm test:smoke`). On CI it runs nightly, never on a pull request:
 *       `test/showcase-smoke.live.test.ts` runs this config in the nightly
 *       `live` tier (test-nightly-tiers.yml), whose report job files a card
 *       when it is red.
 *
 * ## Where the server is, and which browser drives it
 *
 * `SMOKE_API_URL` is the ONE address the harness uses: `e2e/global-setup.ts`
 * already signs in against it, and the `baseURL` and the `webServer` below now
 * read it too, so the sign-in, every page load, and the server this config
 * boots (`-p` is that URL's port) can no longer point at three different
 * places. Unset, all three stay on :3000. On a shared box where :3000 is
 * somebody else's dev server, `reuseExistingServer` would otherwise attach to
 * it: pass `SMOKE_API_URL=http://localhost:<free port>` instead.
 *
 * `OS_TEST_CHROMIUM_EXECUTABLE_PATH` points Playwright at a chromium binary
 * when the browser cache holds a different build than this `@playwright/test`
 * resolves, in which case every test dies at launch (RUNNER.md, "Environment
 * facts"). Unset, Playwright resolves its own browser exactly as before.
 *
 * ## What it registers
 *
 * `OS_TRUSTED_APP_SCHEMES` on the `webServer`: the one app scheme
 * `e2e/mobile-signin-handoff.spec.ts` hands a token to, set the way a deployment
 * sets it. No other spec reaches the hand-off. A server `reuseExistingServer`
 * attached to locally did not boot with it, so that spec skips there, naming the
 * variable, when the server's own answer says it registered no such scheme; on CI
 * nothing is reused and it never skips.
 */
const BASE_URL = new URL(process.env.SMOKE_API_URL || 'http://localhost:3000');
const PORT = BASE_URL.port || '3000';
const CHROMIUM_EXECUTABLE = process.env.OS_TEST_CHROMIUM_EXECUTABLE_PATH;
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  globalSetup: './e2e/global-setup.ts',
  timeout: 45_000,
  use: {
    baseURL: BASE_URL.origin,
    storageState: 'e2e/.auth/state.json',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      ...(CHROMIUM_EXECUTABLE ? { launchOptions: { executablePath: CHROMIUM_EXECUTABLE } } : {}),
    },
  }],
  webServer: {
    command: `node node_modules/@objectstack/cli/bin/run.js serve --dev -p ${PORT}`,
    env: {
      OS_TRUSTED_APP_SCHEMES: 'com.example.showcase.e2e',
      // No packaged job writes rows beside a spec.
      OS_AUTOMATION_SCHEDULED_WORK_ENABLED: 'false',
    },
    url: `${BASE_URL.origin}/api/v1/runtime/config`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
