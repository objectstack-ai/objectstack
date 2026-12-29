import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Live e2e for a new person's first minutes on the workbench (objectstack#39888,
 * epic #39871), the framework half: sign in for the first time → land on the
 * workbench home → add an app from 「All apps」 → land in that app → the home
 * key before the app's name brings them back to the workbench. Once in English
 * and once in Chinese, because the workbench's own labels come from its
 * package's zh-Hans translations (objectstack#39867) and the first impression
 * is the point of the test. On a desktop, which this lane's window is, the
 * workbench is the home and not a row of the app menu (objectstack#46560); the
 * journey opens the menu once to say so.
 *
 * Each part has unit pins on the card that built it (the landing order, the
 * home, the home key, the add-app doors); this spec is the one place they
 * are driven together, against the real stack, the way a new administrator
 * moves through them.
 *
 * "New person" is literal: each test creates an administrator nobody has
 * signed in as (the Setup "New user" door, `admin/create-user`, granted the
 * platform's `admin_full_access` set so 「Add app」 is offered), and signs in
 * through the login page from an empty browser. The seeded admin would not do:
 * the specs before this one open apps as that admin, and the landing order
 * sends a person with a last app to it (deep link > isDefault > default_on >
 * last app > workbench). A per-run address keeps re-runs against a long-lived
 * backend first sign-ins too; each run leaves its two administrators behind
 * (users are not deleted), which costs nothing on the throwaway backend the
 * lane boots and accumulates on a long-lived one.
 *
 * The door is 「All apps」 → 「New blank app」 in the home's left menu
 * (objectstack#46560), by its test id (`workbench-all-apps-add-new-in-studio`),
 * not by label: the add entries are
 * being renamed (#39942). It is the one door every deployment that offers
 * authoring has; the marketplace doors are not mounted on this backend. The
 * main column's 「Add app」 block is drawn only on an environment with no
 * product app, which the showcase is not, so it is not driven here.
 *
 * Out of scope here: the cloud half (sign-up through first open on the local
 * cloud stack) and the start wizard's 「向导装项目管理」 segment, which is
 * added once the wizard exists.
 */
const API = process.env.LIVE_API_URL || 'http://localhost:3000';
const PASSWORD = 'live-e2e-workbench-1';

/** A sign-in waits for the person's landing record before it resolves the landing. */
const LANDING_TIMEOUT = 30_000;

const WORKBENCH_HOME = /\/apps\/com\.objectstack\.workbench\/component\/workbench\/home$/;

const escapeForRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Create an administrator who has never signed in. `admin` is the `request`
 * fixture, which carries the global setup's admin cookie (the config's
 * `storageState`); the browser the journey runs in is a separate, empty one.
 */
async function createFirstTimeAdmin(admin: APIRequestContext, tag: string): Promise<string> {
  const email = `live-e2e.workbench-${tag}.${Date.now()}@objectos.ai`;
  const created = await admin.post(`${API}/api/v1/auth/admin/create-user`, {
    data: {
      email,
      password: PASSWORD,
      name: `Workbench Journey ${tag}`,
      mustChangePassword: false,
      permissionSet: 'admin_full_access',
    },
  });
  expect(created.ok(), `create-user for ${email} answered ${created.status()}: ${await created.text()}`).toBe(true);
  return email;
}

/**
 * Clean-up, which never decides the verdict: the backend is throwaway, so a
 * package left behind costs nothing, while a clean-up error thrown from
 * `finally` would replace the journey's own result. A reused keep-alive socket
 * the server has already closed answers ECONNRESET, so one retry on a fresh
 * request.
 */
async function removePackage(admin: APIRequestContext, packageId: string) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await admin.delete(`${API}/api/v1/packages/${packageId}`);
      if (!res.ok()) console.warn(`[workbench-journey] removing ${packageId} answered ${res.status()}: ${await res.text()}`);
      return;
    } catch (error) {
      if (attempt === 2) console.warn(`[workbench-journey] could not remove ${packageId}: ${String(error)}`);
    }
  }
}

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(PASSWORD);
  await page.locator('#login-password').press('Enter');
}

const JOURNEYS = [
  { locale: 'en-US', lang: 'en', workbench: 'Workbench', home: 'Home', allApps: 'All apps', appName: 'Journey App' },
  { locale: 'zh-CN', lang: 'zh-CN', workbench: '工作台', home: '首页', allApps: '全部应用', appName: 'Journey App' },
] as const;

for (const journey of JOURNEYS) {
  test.describe(journey.locale, () => {
    test(`first sign-in → workbench → add an app → in the app → back to the workbench (${journey.locale})`, async ({
      browser,
      baseURL,
      request,
    }) => {
      const email = await createFirstTimeAdmin(request, journey.lang.toLowerCase());
      // An empty browser in the journey's language: no admin session from the
      // global setup, so the login page is the way in.
      const context = await browser.newContext({
        baseURL,
        locale: journey.locale,
        storageState: { cookies: [], origins: [] },
      });
      const page = await context.newPage();
      let packageId: string | undefined;
      try {
        // A first sign-in lands on the workbench home, in the browser's language.
        await signIn(page, email);
        await expect(page).toHaveURL(WORKBENCH_HOME, { timeout: LANDING_TIMEOUT });
        await expect(page.getByTestId('workbench-home')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', journey.lang);
        // The workbench's own label, from its package's translations, heads the tab.
        const workbenchTitle = new RegExp(`^${escapeForRegExp(journey.workbench)} — `);
        await expect(page).toHaveTitle(workbenchTitle);
        await expect(page.getByTestId('sidebar-home-all-apps')).toHaveText(journey.allApps);

        // 「All apps」 → 「New blank app」 from the home's left menu opens the name-only
        // dialog over the page (objectstack#39995): a name, Create, nothing else.
        await page.getByTestId('sidebar-home-all-apps').click();
        await expect(page.getByTestId('workbench-all-apps-panel')).toBeVisible();
        await page.getByTestId('workbench-all-apps-add-new-in-studio').click();
        const dialog = page.getByTestId('new-blank-app-dialog');
        await expect(dialog).toBeVisible();
        await expect(page).toHaveURL(WORKBENCH_HOME);
        await expect(dialog.getByRole('textbox')).toHaveCount(1);
        const submit = page.getByTestId('new-blank-app-submit');
        await expect(submit).toBeDisabled();
        const label = `${journey.appName} ${Date.now().toString().slice(-6)}`;
        await page.getByTestId('new-blank-app-name').fill(label);
        await expect(submit).toBeEnabled();

        // Create makes the package, its id derived from the name.
        const packagePost = page.waitForResponse(
          (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/v1/packages',
        );
        await submit.click();
        const created = await packagePost;
        const { manifest } = created.request().postDataJSON() as { manifest: { id: string; name: string } };
        packageId = manifest.id;
        expect(created.ok(), `creating ${packageId} answered ${created.status()}`).toBe(true);
        expect(manifest.name).toBe(label);
        expect(manifest.id).not.toBe('');

        // Created: the new app opens, with no Studio page between. Its address
        // settles on its package id, and the switcher names it.
        await expect(page).toHaveURL(new RegExp(`/apps/${escapeForRegExp(packageId)}(?:[/?].*)?$`));
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId('sidebar-app-menu-trigger')).toHaveText(label);

        // The app menu switches between apps. The new app has a row there, so the
        // list is drawn; the workbench has none, neither by its id nor by its label.
        await page.getByTestId('sidebar-app-menu-trigger').click();
        const menu = page.getByTestId('sidebar-app-menu');
        const rows = menu.locator('[data-testid^="sidebar-app-menu-row-"]');
        await expect(rows.filter({ hasText: label })).toBeVisible();
        await expect(page.getByTestId('sidebar-app-menu-row-workbench')).toHaveCount(0);
        await expect(rows.filter({ hasText: journey.workbench })).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);

        // The home key, named in the journey's language, is the way back from any
        // app. Its name goes on with the counts while notifications or approvals wait.
        const homeKey = page.getByTestId('home-key');
        await expect(homeKey).toHaveAccessibleName(new RegExp(`^${escapeForRegExp(journey.home)}(?:, .+)?$`));
        await homeKey.click();
        await expect(page).toHaveURL(WORKBENCH_HOME);
        await expect(page.getByTestId('workbench-home')).toBeVisible();
        await expect(page).toHaveTitle(workbenchTitle);

        // And the app just added is in the home's left menu.
        await expect(
          page.getByTestId('sidebar-home-apps').getByRole('link', { name: label, exact: true }),
        ).toBeVisible();
      } finally {
        await context.close();
        if (packageId) await removePackage(request, packageId);
      }
    });
  });
}
