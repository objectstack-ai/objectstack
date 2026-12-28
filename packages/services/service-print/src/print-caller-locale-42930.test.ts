// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42930] A print's browser page is opened in the caller's language and time
 * zone.
 *
 * The first half runs the whole composition: the plugin as composed, the print
 * door, the platform's own locale and zone readers, and a real headless
 * Chromium on BOTH placements. The page printed is a fixture "console" served
 * here that reports `navigator.language` and `Intl`'s zone back, so what is
 * asserted is what a page would format with. With no Chromium on the host that
 * half is skipped, and says so (see `chromium-driver.test.ts`).
 *
 * The second half stages the browser at the driver boundary, for what a real
 * one does not do on demand, and runs on every host.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PluginContext } from '@objectstack/core';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { resolvePrintLocale } from './caller-locale.js';
import { createChromiumDriver, type ChromiumLauncher } from './chromium-driver.js';
import { PRINT_RECORDS_ROUTE } from './print-routes.js';
import { PRINT_SERVICE, PrintServicePlugin } from './print-service-plugin.js';
import type { PrintService } from './print-service.js';

const CHROMIUM = [
  process.env.OS_TEST_PRINT_CHROMIUM_PATH,
  process.env.PLAYWRIGHT_BROWSERS_PATH ? join(process.env.PLAYWRIGHT_BROWSERS_PATH, 'chromium') : undefined,
].find((candidate) => {
  if (!candidate) return false;
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
});
if (!CHROMIUM) {
  console.warn('[service-print] print-caller-locale-42930.test.ts: the real-browser half is SKIPPED, no Chromium on this host.');
}

const COOKIE = { name: 'os.session_token', value: 'minted', path: '/', httpOnly: true, secure: false } as const;
const ORG = 'org_1';
const USER = 'usr_alice';

/** What the caller and the organization hold. Every member is optional: absent is "never set". */
interface Held {
  savedLanguage?: string;
  organizationLanguage?: string;
  organizationZone?: string;
}

/** The kernel services a print reads, over `held`. Reads only: a print writes nothing. */
function servicesOver(held: Held): Map<string, unknown> {
  const rows: Record<string, Array<Record<string, unknown>>> = {
    sys_member: [{ id: 'mem_1', user_id: USER, organization_id: ORG, role: 'member' }],
    sys_user: [{ id: USER, locale: held.savedLanguage ?? null }],
  };
  const settings: Record<string, string | undefined> = { locale: held.organizationLanguage, timezone: held.organizationZone };
  return new Map<string, unknown>([
    [
      'objectql',
      {
        find: async (object: string, query: { where?: Record<string, unknown>; limit?: number } = {}) => {
          const matched = (rows[object] ?? []).filter((row) =>
            Object.entries(query.where ?? {}).every(([key, value]) => {
              // Scalar equality only: anything else is refused, never read as "no match".
              if (key.startsWith('$') || (value !== null && typeof value === 'object')) {
                throw new Error(`engine double: ${object} where ${key} is not implemented`);
              }
              return row[key] === value;
            }),
          );
          return typeof query.limit === 'number' ? matched.slice(0, query.limit) : matched;
        },
        findOne: async (object: string, query: { where: { id: string } }) => {
          assertEngineFindOnePredicate(object, query);
          return object === 'invoice' && query.where.id === 'inv_1' ? { id: 'inv_1' } : null;
        },
        getSchema: (name: string) =>
          name === 'sys_user'
            ? { validations: [{ type: 'format', field: 'locale', regex: '^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$' }] }
            : undefined,
        registry: {
          getItem: () => ({ name: 'invoice_print', type: 'record', object: 'invoice', isDefault: true, print: {} }),
          getObject: () => ({ name: 'invoice' }),
        },
      },
    ],
    [
      'auth',
      {
        api: {
          getSession: async () => ({
            user: { id: USER, email: 'alice@example.test' },
            session: { id: 'ses_1', userId: USER, activeOrganizationId: ORG },
          }),
        },
        mintPrincipalSession: async () => ({
          token: COOKIE.value,
          cookie: COOKIE,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          revoke: async () => undefined,
        }),
      },
    ],
    [
      'settings',
      {
        get: async (_namespace: string, key: string) =>
          settings[key] === undefined
            ? { value: { locale: 'en-US', timezone: 'UTC' }[key], source: 'default' }
            : { value: settings[key], source: 'tenant' },
      },
    ],
    ['i18n', { getLocales: () => ['en', 'zh-CN', 'ja-JP'], getDefaultLocale: () => 'en' }],
  ]);
}

function contextOver(services: Map<string, unknown>): { ctx: PluginContext; warnings: string[] } {
  const warnings: string[] = [];
  const ctx = {
    logger: {
      info: () => undefined,
      warn: (message: string) => warnings.push(message),
      error: () => undefined,
      debug: () => undefined,
    },
    registerService: (name: string, service: unknown) => services.set(name, service),
    getService: (name: string) => {
      if (!services.has(name)) throw new Error(`service ${name} not found`);
      return services.get(name);
    },
    hook: () => undefined,
  } as unknown as PluginContext;
  return { ctx, warnings };
}

/** What one printed page said about itself. */
interface Seen {
  language: string | null;
  zone: string | null;
}

describe.skipIf(!CHROMIUM)('the printed page, in a real Chromium', () => {
  let server: Server;
  let origin: string;
  let remote: { child: ChildProcess; endpoint: string; dir: string };
  const seen: Seen[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fixture');
      if (url.pathname === '/seen') {
        seen.push({ language: url.searchParams.get('language'), zone: url.searchParams.get('zone') });
        res.end();
        return;
      }
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><html><body><div data-print-page>Invoice</div><script>
        window.__objectui = { idle: false };
        const said = new URLSearchParams({ language: navigator.language, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        fetch('/seen?' + said).then(() => { window.__objectui.idle = true; });
      </script></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const dir = mkdtempSync(join(tmpdir(), 'os-print-locale-'));
    const child = spawn(
      CHROMIUM!,
      ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'],
      // Its own process group, so the teardown ends its helper processes too.
      { stdio: ['ignore', 'ignore', 'pipe'], detached: true },
    );
    const endpoint = await new Promise<string>((resolve, reject) => {
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(`no DevTools endpoint: ${stderr.slice(0, 500)}`)), 20_000);
      child.stderr!.on('data', (chunk) => {
        stderr += String(chunk);
        const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]!);
        }
      });
    });
    remote = { child, endpoint, dir };
  }, 60_000);

  afterAll(async () => {
    server?.close();
    if (remote) {
      const exited = new Promise<void>((resolve) => {
        if (remote.child.exitCode !== null) resolve();
        else remote.child.once('exit', () => resolve());
      });
      // The whole group at once: a helper that outlives the browser keeps
      // writing its profile, and the directory cannot be removed under it.
      process.kill(-remote.child.pid!, 'SIGKILL');
      await exited;
      rmSync(remote.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  /** Print one record through the door as `held` describes the caller, and answer what the page saw. */
  async function print(placement: 'local' | 'remote', held: Held, acceptLanguage?: string) {
    const services = servicesOver(held);
    const { ctx, warnings } = contextOver(services);
    const plugin = new PrintServicePlugin({
      ...(placement === 'local' ? { chromiumPath: CHROMIUM! } : { browserEndpoint: remote.endpoint }),
      consoleUrl: `${origin}/_console`,
    });
    await plugin.init(ctx);
    await plugin.start(ctx);
    const before = seen.length;
    const res = await (services.get(PRINT_SERVICE) as PrintService).handlePrintDoor!(
      new Request(`http://tenant.example.test${PRINT_RECORDS_ROUTE}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(acceptLanguage ? { 'accept-language': acceptLanguage } : {}) },
        body: JSON.stringify({ app: 'sales', object: 'invoice', recordId: 'inv_1', page: 'invoice_print' }),
      }),
    );
    const bytes = Buffer.from(await res.arrayBuffer());
    expect([res.status, bytes.subarray(0, 5).toString('latin1')]).toEqual([200, '%PDF-']);
    expect(seen.length).toBe(before + 1);
    return { page: seen[before]!, warnings };
  }

  for (const placement of ['local', 'remote'] as const) {
    it(`${placement}: no saved language, Accept-Language zh-CN: the page is zh-CN, in the organization's zone`, async () => {
      const { page, warnings } = await print(placement, { organizationZone: 'Asia/Shanghai' }, 'zh-CN,zh;q=0.9,en;q=0.8');
      expect(page).toEqual({ language: 'zh-CN', zone: 'Asia/Shanghai' });
      expect(warnings).toEqual([]);
    }, 60_000);
  }

  it('a saved language wins over Accept-Language', async () => {
    const { page } = await print('local', { savedLanguage: 'ja-JP', organizationZone: 'Asia/Tokyo' }, 'zh-CN');
    expect(page).toEqual({ language: 'ja-JP', zone: 'Asia/Tokyo' });
  }, 60_000);

  it('neither a saved language nor Accept-Language: the organization default', async () => {
    const { page } = await print('local', { organizationLanguage: 'zh-CN' });
    expect(page.language).toBe('zh-CN');
  }, 60_000);

  it('an Accept-Language that is no language tag still prints, in the organization default, and is logged', async () => {
    const { page, warnings } = await print('local', { organizationLanguage: 'zh-CN' }, 'not_a_tag!');
    expect(page.language).toBe('zh-CN');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('not_a_tag!');
  }, 60_000);

  it('a zone the browser refuses still prints, keeps the language, and is logged', async () => {
    const warn = vi.fn();
    const driver = createChromiumDriver(
      { placement: 'remote', target: remote.endpoint, consoleUrl: `${origin}/_console` },
      undefined,
      { logger: { warn } },
    );
    const before = seen.length;
    const pdf = await driver.renderPdf({
      url: `${origin}/_console/x`,
      cookie: COOKIE,
      locale: 'zh-CN',
      timezoneId: 'Mars/Olympus',
      timeoutMs: 30_000,
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(seen[before]!.language).toBe('zh-CN');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('Mars/Olympus');
    expect(warn.mock.calls[0]![0]).not.toContain('zh-CN');
  }, 60_000);
});

describe('the driver boundary, with a staged browser', () => {
  /** A browser whose `newContext` runs `refuse`, which throws to refuse. */
  function staged(refuse: (options: Record<string, unknown>) => void) {
    const opened: Array<Record<string, unknown>> = [];
    let closed = 0;
    const launcher = {
      connectOverCDP: async () => ({
        version: () => '141.0.0.0',
        newContext: async (options: Record<string, unknown>) => {
          opened.push(options);
          return {
            addCookies: async () => undefined,
            newPage: async () => {
              refuse(options);
              return {
                goto: async () => undefined,
                on: () => undefined,
                waitForFunction: async () => undefined,
                evaluate: async () => true,
                pdf: async () => Buffer.from('%PDF-1.4'),
              };
            },
            close: async () => {
              closed++;
            },
          };
        },
        close: async () => undefined,
      }),
    } as unknown as ChromiumLauncher;
    const warn = vi.fn();
    const driver = createChromiumDriver(
      { placement: 'remote', target: 'ws://127.0.0.1:9222/x', consoleUrl: 'x' },
      async () => launcher,
      { logger: { warn } },
    );
    return { driver, opened, warn, closed: () => closed };
  }
  const input = { url: 'http://127.0.0.1/x', cookie: COOKIE, timeoutMs: 5_000 };

  it('a refused language is dropped alone, and every context opened is closed', async () => {
    const s = staged((options) => {
      if (options.locale) throw new Error('Invalid locale name');
    });
    await s.driver.renderPdf({ ...input, locale: 'xx-YY', timezoneId: 'Asia/Shanghai' });
    expect(s.opened[s.opened.length - 1]).toEqual({ timezoneId: 'Asia/Shanghai' });
    expect(s.closed()).toBe(s.opened.length);
    expect(s.warn).toHaveBeenCalledTimes(1);
  });

  it('a render naming neither opens one context with no options', async () => {
    const s = staged(() => undefined);
    await s.driver.renderPdf(input);
    expect(s.opened).toEqual([{}]);
    expect(s.warn).not.toHaveBeenCalled();
  });

  it('a browser that fails whatever it is asked is an engine failure, not blamed on the language', async () => {
    const s = staged(() => {
      throw new Error('Target closed');
    });
    await expect(s.driver.renderPdf({ ...input, locale: 'zh-CN' })).rejects.toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(s.warn).not.toHaveBeenCalled();
  });
});

describe('resolvePrintLocale never refuses a print', () => {
  it('a kernel with none of the services: the platform floor', async () => {
    const { ctx } = contextOver(new Map());
    expect(await resolvePrintLocale(ctx, { userId: USER } as ExecutionContext)).toEqual({ locale: 'en-US', timezoneId: 'UTC' });
  });

  it('an unusable organization language is left out and logged; the zone stands', async () => {
    const { ctx, warnings } = contextOver(servicesOver({ organizationLanguage: 'zh_CN', organizationZone: 'Asia/Shanghai' }));
    const context = { userId: USER, tenantId: ORG } as ExecutionContext;
    expect(await resolvePrintLocale(ctx, context)).toEqual({ locale: undefined, timezoneId: 'Asia/Shanghai' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('zh_CN');
  });
});
