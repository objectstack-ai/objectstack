import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page, type Request, type Response } from '@playwright/test';
import { readScreen } from './helpers/read-screen';
import { findings, PLACES, type Finding, type ScreenText } from './helpers/screen-language';

/**
 * Live e2e: the main screens, read in Chinese (objectstack#44898).
 *
 * Opens each page of the showcase app as an administrator whose browser is
 * Chinese, reads the visible text and fails on an English text or a machine
 * name, naming the page, the text and the rule. The rules and the places they
 * hold in are `helpers/screen-language.ts`. One language is enough: a text that
 * escapes in Chinese escapes in every language.
 *
 * Which pages: every entry of the Setup menu and of the work home's menu, read
 * from the server, so a new Setup page is walked without an edit here; one of
 * each main kind of app page; Studio's lists, one designer and its create
 * forms; and four refusals the server words itself.
 *
 * A page that does not open, or draws no Chinese at all, fails the walk. It is
 * never a page with no findings. It is opened a second time first, and the
 * output says so: about one load in 1,000 stayed blank when this was written, a
 * different page each time and right on the next load. A page whose script did
 * not load counts as not opened too (objectstack#45776): what the browser shows
 * for it is an English error, which is no missing translation. The output names
 * the script and the network error, also when the second opening is right.
 *
 * ## The debt
 *
 * `language-walk.debt.json` holds what stood when the walk landed, one row per
 * page and text, with where the text comes from. It only SHRINKS: a row whose
 * text is gone is reported and never fails, `LANGUAGE_WALK_UPDATE=1` drops such
 * rows, and nothing adds one. A new text is translated, not recorded. The
 * number of a count and the id of a record are not part of a row
 * (`steady`), so no row depends on the day or on the run.
 *
 * Runs first in the nightly `live` tier, on a fresh database
 * (`examples/app-showcase/test/console-live-specs.live.test.ts`), as its own
 * script `test:e2e:live:language`, never on a pull request.
 */

const API = process.env.LIVE_API_URL || 'http://localhost:3000';

const SELF_DEPTH_BELOW_REPO_ROOT = 3; // e2e / live / this file
const REPO_ROOT = decodeURIComponent(new URL(import.meta.url).pathname)
  .split('/')
  .slice(0, -SELF_DEPTH_BELOW_REPO_ROOT)
  .join('/');
const DEBT_PATH = join(REPO_ROOT, 'e2e/live/language-walk.debt.json');
/** Every finding of the last run, written whether it passed or not. */
const FOUND_PATH = join(REPO_ROOT, 'test-results/language-walk-found.json');

const AT_ONCE = 4;
const PAGE_BUDGET_MS = 30_000;
const STUDIO = '/studio/com.example.showcase';
const SHOWCASE = '/apps/showcase_app';

// Several tabs for minutes: a film of each costs time and shows nothing the
// finding does not name.
test.use({ video: 'off', trace: 'off', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 1440, height: 900 } });

interface DebtRow extends Finding {
  readonly page: string;
  readonly from: 'console' | 'server' | 'platform metadata' | 'showcase app';
}
interface Stop {
  /** What the finding and the debt call the page: no id in it. */
  readonly page: string;
  readonly path: string;
  /** What to do once the page has settled, when the text needs an act. */
  readonly act?: (page: Page) => Promise<void>;
}
interface NavItem {
  readonly type?: string;
  readonly children?: readonly NavItem[];
  readonly url?: string;
  readonly objectName?: string;
  readonly viewName?: string;
  readonly componentRef?: string;
  readonly pageName?: string;
  readonly dashboardName?: string;
}

/** The address of every entry of an app's menu, as the server serves the menu. */
async function menuOf(request: APIRequestContext, app: string): Promise<Stop[]> {
  const res = await request.get(`${API}/api/v1/meta/app/${app}`);
  expect(res.ok(), `the menu of ${app}: ${res.status()}`).toBe(true);
  const leaves = (items: readonly NavItem[]): NavItem[] => items.flatMap((item) => (item.children ? leaves(item.children) : [item]));
  const address = (item: NavItem): string => {
    const base = `/apps/${app}`;
    switch (item.type) {
      case 'url': return item.url ?? '';
      case 'object': return `${base}/${item.objectName}${item.viewName ? `/view/${item.viewName}` : ''}`;
      case 'component': return `${base}/component/${item.componentRef?.replace(':', '/')}`;
      case 'page': return `${base}/page/${item.pageName}`;
      case 'dashboard': return `${base}/dashboard/${item.dashboardName}`;
      default: throw new Error(`the menu of ${app} has an entry of type "${item.type}", which this walk does not open yet: add its address here`);
    }
  };
  const { item } = (await res.json()) as { item: { navigation: NavItem[] } };
  return leaves(item.navigation).filter((entry) => entry.type !== 'separator').map(address).map((path) => ({ page: path, path }));
}

/** The seeded record of this name. */
async function recordNamed(request: APIRequestContext, object: string, field: string, name: string): Promise<string> {
  const res = await request.get(`${API}/api/v1/data/${object}?${new URLSearchParams({ [field]: name })}`);
  const { records = [] } = (await res.json()) as { records?: { id: string }[] };
  expect(records.length, `one ${object} named "${name}"`).toBe(1);
  return records[0].id;
}

/**
 * Wait until the page has drawn what it is going to draw: no request to the API
 * on its way, nothing that still loads, and the same text three times over.
 */
async function settle(page: Page, requests: ApiRequests): Promise<void> {
  const deadline = Date.now() + PAGE_BUDGET_MS;
  let last = '';
  let same = 0;
  while (Date.now() < deadline) {
    await page.waitForTimeout(200);
    const now = await page
      .evaluate(() => {
        const loading = document.querySelectorAll('[data-boot-splash], .animate-pulse, .animate-spin, [data-slot="skeleton"], [aria-busy="true"]');
        const visible = [...loading].some((el) => el.getBoundingClientRect().width > 0);
        return visible ? 'loading' : document.body.innerText.trim();
      })
      .catch(() => 'loading'); // the page is on its way to another address
    same = now !== '' && now !== 'loading' && now === last && requests.paths.length === 0 ? same + 1 : 0;
    last = now;
    if (same >= 3) return;
  }
  const why = requests.paths.length > 0 ? `no answer from ${requests.paths.join(', ')}` : last === 'loading' ? 'a loading sign stays' : last === '' ? 'the page is empty' : 'its text keeps changing';
  throw new Error(`still loading after ${PAGE_BUDGET_MS / 1000} s: ${why}`);
}

/** The API requests of a page that are on their way. A stream never ends, so it is not one. */
class ApiRequests {
  private readonly open = new Set<Request>();

  constructor(page: Page) {
    page.on('request', (r) => {
      if (r.url().includes('/api/') && r.resourceType() !== 'eventsource' && !r.headers().accept?.includes('text/event-stream')) this.open.add(r);
    });
    // Not 'requestfinished', which never comes for an answer whose body nobody reads.
    page.on('response', (r) => this.open.delete(r.request()));
    page.on('requestfailed', (r) => this.open.delete(r));
  }

  /** The page moved to a new document: what the last one asked for is dropped, and no event says so. */
  forget(): void {
    this.open.clear();
  }

  get paths(): string[] {
    return [...this.open].map((r) => new URL(r.url()).pathname);
  }
}

/**
 * What became of the scripts a page asked for, in words for the output: paths
 * only, never a query. The Console's service worker fetches them for the page,
 * which then sees a bare `net::ERR_FAILED`, or nothing while the worker waits.
 * The browser's own network error, and the time it took, is on the worker's
 * request, so both are read. A worker's request may be another tab's: it is
 * printed with its owner and never fails this page by itself.
 */
class Scripts {
  private readonly started = new Map<Request, number>();
  private readonly lost: string[] = [];
  /** The paths of the scripts the page asked for and did not get, by the last outcome of each. */
  private readonly missing = new Set<string>();

  constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
  ) {
    context.on('request', this.onRequest);
    context.on('requestfinished', this.onFinished);
    context.on('requestfailed', this.onFailed);
    context.on('response', this.onResponse);
  }

  /** The context outlives the page, so its listeners are taken off again. */
  stop(): void {
    this.context.off('request', this.onRequest);
    this.context.off('requestfinished', this.onFinished);
    this.context.off('requestfailed', this.onFailed);
    this.context.off('response', this.onResponse);
  }

  /** A script of the page never arrived, so a part of the page is missing. */
  get failed(): boolean {
    return this.missing.size > 0;
  }

  /** Each script that failed or is still without its end; empty when all arrived. */
  report(): string {
    const all = [...this.lost, ...[...this.started.keys()].map((r) => this.line(r, 'not finished'))];
    const more = all.length > 5 ? `, and ${all.length - 5} more` : '';
    return all.length > 0 ? `; scripts: ${all.slice(0, 5).join(', ')}${more}` : '';
  }

  private readonly onRequest = (r: Request) => {
    if (!/\.m?js$/.test(new URL(r.url()).pathname)) return;
    if (r.serviceWorker() || r.frame().page() === this.page) this.started.set(r, Date.now());
  };
  private readonly onFinished = (r: Request) => {
    // Chrome often gives a preload up and asks again, so a later arrival counts.
    if (this.started.delete(r) && !r.serviceWorker()) this.missing.delete(new URL(r.url()).pathname);
  };
  private readonly onFailed = (r: Request) => this.lose(r, r.failure()?.errorText ?? 'failed');
  private readonly onResponse = (response: Response) => {
    if (response.status() >= 400) this.lose(response.request(), `HTTP ${response.status()}`);
  };

  private lose(r: Request, why: string): void {
    if (!this.started.has(r)) return;
    this.lost.push(this.line(r, why));
    this.started.delete(r);
    if (!r.serviceWorker()) this.missing.add(new URL(r.url()).pathname);
  }

  private line(r: Request, what: string): string {
    const by = r.serviceWorker() ? ' (service worker)' : '';
    return `${new URL(r.url()).pathname} ${what} after ${Date.now() - (this.started.get(r) ?? 0)} ms${by}`;
  }
}

/** What Chromium says, in English, where a page prints the error of a script that did not load. */
const SCRIPT_ERROR = 'Failed to fetch dynamically imported module';

/** Open the stops, a few at a time, each in a tab of its own, and read each. */
async function walk(context: BrowserContext, stops: readonly Stop[], people: ReadonlySet<string>): Promise<{ found: DebtlessRow[]; broken: string[]; read: Set<string> }> {
  const found: DebtlessRow[] = [];
  const broken: string[] = [];
  const read = new Set<string>();
  const queue = [...stops];
  const firstLine = (error: unknown) => (error as Error).message.split('\n')[0];
  const open = async (stop: Stop): Promise<ScreenText[]> => {
    const page = await context.newPage();
    const requests = new ApiRequests(page);
    const scripts = new Scripts(context, page);
    try {
      await page.goto(stop.path, { waitUntil: 'commit' });
      requests.forget();
      await settle(page, requests);
      if (stop.act) {
        await stop.act(page);
        await settle(page, requests);
      }
      const texts = await page.evaluate(readScreen, PLACES);
      if (scripts.failed || texts.some((t) => t.text.includes(SCRIPT_ERROR))) throw new Error('a script of the page did not load');
      if (!texts.some((t) => !t.frame && /\p{Script=Han}/u.test(t.text))) throw new Error('the page draws no Chinese text at all');
      return texts;
    } catch (error) {
      throw new Error(`${firstLine(error)}${scripts.report()}`, { cause: error });
    } finally {
      scripts.stop();
      await page.close();
    }
  };
  const next = async () => {
    for (let stop = queue.shift(); stop; stop = queue.shift()) {
      const { page } = stop;
      try {
        const texts = await open(stop).catch((error: unknown) => {
          console.warn(`[language-walk] opened again: ${page}: ${firstLine(error)}`);
          return open(stop);
        });
        for (const finding of findings(texts.filter((t) => !t.frame), people)) found.push({ page, ...finding });
        for (const finding of findings(texts.filter((t) => t.frame), people)) found.push({ page: 'the menu', ...finding });
        read.add(page).add('the menu');
      } catch (error) {
        broken.push(`${page}: ${firstLine(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return { found, broken, read };
}
type DebtlessRow = Finding & { readonly page: string };

/** The text of the refusal the server answered, once it is on the screen. */
const refused = (page: Page) => expect(page.locator('[data-sonner-toast], [role="alert"]').first(), 'the refusal is shown').toBeVisible();

/** Acts the server refuses, each in the words of the server. */
function refusals(projectId: string): Stop[] {
  return [
    {
      page: 'refused: a project saved over its budget',
      path: `${SHOWCASE}/showcase_project/record/${projectId}/edit`,
      act: async (page) => {
        await page.locator('input[name="spent"]').first().fill('99999999');
        await page.locator('button[type="submit"]').first().click();
        await refused(page);
      },
    },
    {
      page: 'refused: a password changed with the wrong one',
      path: '/apps/setup/system/profile',
      act: async (page) => {
        const passwords = page.locator('main input[type="password"]');
        await passwords.nth(0).fill('not-the-password');
        await passwords.nth(1).fill('a-new-password-1');
        await passwords.nth(2).fill('a-new-password-1');
        await passwords.nth(2).press('Enter');
        await refused(page);
      },
    },
    {
      page: 'refused: a user created twice',
      path: '/apps/setup/sys_user/view/all_users',
      act: async (page) => {
        await page.getByRole('button', { name: '创建用户' }).first().click();
        const dialog = page.getByRole('dialog');
        await dialog.locator('input[type="email"]').fill('auditor.demo@example.com');
        await dialog.getByRole('button', { name: '确认' }).click();
        await refused(page);
      },
    },
  ];
}

const WRONG_PASSWORD: Stop = {
  page: 'refused: a sign-in with the wrong password',
  path: '/login',
  act: async (page) => {
    await page.locator('input[type="email"]').first().fill('nobody@example.com');
    await page.locator('input[type="password"]').first().fill('not-the-password');
    await page.locator('input[type="password"]').first().press('Enter');
    await refused(page);
  },
};

/** A visitor who has not signed in: the sign-in page itself, and its refusal. */
async function walkSignedOut(browser: Browser) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    return await walk(context, [{ page: '/login', path: '/login' }, WRONG_PASSWORD], new Set());
  } finally {
    await context.close();
  }
}

test('the main screens in Chinese show no English text and no machine name', async ({ browser, context, request }) => {
  test.setTimeout(7 * 60_000);

  const account = await recordNamed(request, 'showcase_account', 'name', 'Northwind');
  const project = await recordNamed(request, 'showcase_project', 'name', 'Compliance Audit');
  const task = await recordNamed(request, 'showcase_task', 'title', 'Audit current IA');
  const approval = await recordNamed(request, 'sys_approval_request', 'process_name', 'flow:showcase_expense_signoff');
  const users = (await (await request.get(`${API}/api/v1/data/sys_user`)).json()) as { records: { name?: string }[] };
  const people = new Set(users.records.map((user) => user.name ?? ''));
  const at = (path: string): Stop => ({ page: path, path });
  const record = (object: string, id: string, rest = ''): Stop => ({ page: `${SHOWCASE}/${object}/record/<id>${rest}`, path: `${SHOWCASE}/${object}/record/${id}${rest}` });

  const stops: Stop[] = [
    ...(await menuOf(request, 'setup')),
    ...(await menuOf(request, 'workbench')),
    { page: '/apps/setup/sys_approval_request/record/<id>', path: `/apps/setup/sys_approval_request/record/${approval}` },
    at('/apps/setup/system/settings'),
    at('/apps/setup/system/profile'),
    at('/apps/setup/developer/flow-runs'),
    at('/apps/setup/search?q=a'),
    at(`${SHOWCASE}/showcase_task`),
    at(`${SHOWCASE}/showcase_project/new`),
    record('showcase_task', task),
    record('showcase_project', project),
    record('showcase_account', account, '?related=timeline'),
    record('showcase_task', 'no-such-record'),
    at(`${SHOWCASE}/nosuchobject`),
    at(`${SHOWCASE}/dashboard/showcase_ops_dashboard`),
    at(`${SHOWCASE}/report/showcase_hours_by_status`),
    at(`${SHOWCASE}/reports`),
    ...['board', 'calendar', 'gallery', 'schedule', 'timeline', 'map'].map((view) => at(`${SHOWCASE}/page/showcase_task_${view}`)),
    at(`${STUDIO}/overview`),
    ...['object', 'flow', 'view', 'page', 'app', 'permission'].map((type) => at(`${STUDIO}/metadata/${type}`)),
    at(`${STUDIO}/metadata/object/showcase_task`),
    at(`${STUDIO}/metadata/flow/showcase_budget_approval`),
    // Not a dashboard: its create opens the app's own design mode, whose page area only ever shows a loading sign.
    ...['object', 'flow', 'view', 'page', 'report', 'action', 'job', 'sharing_rule', 'email_template', 'webhook'].map((type) => at(`${STUDIO}/metadata/${type}/new`)),
  ];

  // The refusals come last, so that nothing they leave is on a page read before them.
  const walks = [await walk(context, stops, people), await walk(context, refusals(project), people), await walkSignedOut(browser)];
  const broken = walks.flatMap((w) => w.broken);
  const read = new Set(walks.flatMap((w) => [...w.read]));

  const key = (row: DebtlessRow) => [row.page, row.rule, row.text].join('\n');
  const found = new Map(walks.flatMap((w) => w.found).map((row) => [key(row), row]));
  const rows = [...found.keys()].sort().map((k) => found.get(k)!);
  mkdirSync(dirname(FOUND_PATH), { recursive: true });
  writeFileSync(FOUND_PATH, `${JSON.stringify(rows, null, 1)}\n`);

  const debt = JSON.parse(readFileSync(DEBT_PATH, 'utf8')) as DebtRow[];
  const known = new Set(debt.map(key));
  const gone = debt.filter((row) => read.has(row.page) && !found.has(key(row)));
  if (gone.length > 0) {
    console.warn(`[language-walk] ${gone.length} recorded text(s) are gone; LANGUAGE_WALK_UPDATE=1 drops their rows:`);
    for (const row of gone) console.warn(`  ${row.page}: ${row.text}`);
    if (process.env.LANGUAGE_WALK_UPDATE) writeFileSync(DEBT_PATH, `${JSON.stringify(debt.filter((row) => !gone.includes(row)), null, 1)}\n`);
  }
  console.warn(`[language-walk] read ${read.size} of ${stops.length + 5} screens, ${rows.length} finding(s), ${rows.length - rows.filter((row) => !known.has(key(row))).length} of them recorded`);

  const RULES = { english: 'English on a Chinese page', internal: 'a machine name on the page' };
  expect.soft(broken, 'every page opens and draws its text').toEqual([]);
  expect(
    rows.filter((row) => !known.has(key(row))).map((row) => `${row.page}: "${row.text}" (${RULES[row.rule]})`),
    'every text on these pages is Chinese. Translate it where it is written; helpers/screen-language.ts says when a text is data, code or a name',
  ).toEqual([]);
});
