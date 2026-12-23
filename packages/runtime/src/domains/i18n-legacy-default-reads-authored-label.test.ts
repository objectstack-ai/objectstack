// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A default locale declared with a legacy spelling keeps the #15711 rule
 * after the providers fold it to its table tag (#39867).
 *
 * The providers now hold and report a language by its platform table tag:
 * the platform's `zh-CN` bundle is held, and listed, as `zh-Hans`. A stack
 * that declares `defaultLocale: 'zh-CN'`, `fallbackLocale: 'en'` and no
 * `supportedLocales` therefore negotiates a `zh-CN` request to `zh-Hans`.
 * The authored-language test compared spellings, so `zh-Hans` was not the
 * declared `zh-CN`: the `en` chain was walked and an `en` row outranked the
 * authored Chinese label. The language is what is compared now.
 *
 * Unlike `packages/rest/src/meta-i18n-declared-fallback-chain.test.ts`, whose
 * double reports its bundle keys as written, the provider here is the real
 * `FileI18nAdapter`, read through the real REST metadata route.
 */

import { describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a clocked case: the routes reach these lazily (check:test-source-alias).
import '@objectstack/metadata';
import '@objectstack/objectql';
import { RestServer } from '@objectstack/rest';
import { FileI18nAdapter } from '@objectstack/service-i18n';

/** The app that owns the sheet; it declares its `i18n`, so its labels read the deployment's chain (#43800). */
const APP = 'com.example.kpi';

const SHEET = {
  _packageId: APP,
  name: 'kpi_entry_sheet',
  label: '填报单',
  fields: { name: { name: 'name', type: 'text', label: '填报单名称' } },
};

/** The courtesy `en` bundle, and a platform bundle pushed as `zh-CN`. */
const EN = { objects: { kpi_entry_sheet: { label: 'Entry Sheet', fields: { name: { label: 'Sheet' } } } } };
const PLATFORM_ZH_CN = { objects: { sys_user: { label: '用户' } } };

function provider(defaultLocale: string, fallbackLocale = 'en'): FileI18nAdapter {
  const i18n = new FileI18nAdapter({ defaultLocale, fallbackLocale });
  i18n.setPackageSourceLocale(APP, defaultLocale);
  i18n.loadTranslations('en', EN);
  i18n.loadTranslations('zh-CN', PLATFORM_ZH_CN);
  return i18n;
}

function makeRest(i18n: FileI18nAdapter): RestServer {
  const server = {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
  const protocol = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
    getMetaItem: vi.fn(async ({ name }: { name: string }) => ({
      type: 'object', name, item: SHEET, lock: 'none', editable: true,
    })),
    getMetaItemCached: undefined,
    getPackagedObjectBase: vi.fn((name: string) => (name === SHEET.name ? SHEET : undefined)),
    findData: vi.fn().mockResolvedValue([]),
  };
  const rest = new RestServer(
    server as never, protocol as never, { api: { requireAuth: false } } as never,
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined,
    // i18nServiceProvider — the 14th constructor argument.
    async () => i18n,
  );
  (rest as unknown as { resolveExecCtx: () => Promise<unknown> }).resolveExecCtx =
    async () => ({ userId: 'u1', systemPermissions: [] });
  rest.registerRoutes();
  return rest;
}

async function readSheet(rest: RestServer, locale: string | undefined) {
  const routes = (rest as unknown as {
    getRoutes(): Array<{ method: string; path: string; handler: (req: unknown, res: unknown) => Promise<void> }>;
  }).getRoutes();
  const route = routes.find((r) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
  if (!route) throw new Error('route not registered: GET /api/v1/meta/:type/:name');
  const res = { json: vi.fn(), status: vi.fn().mockReturnThis(), header: vi.fn(), send: vi.fn() };
  await route.handler(
    {
      method: 'GET', params: { type: 'object', name: SHEET.name }, query: {}, body: {},
      headers: locale ? { 'accept-language': locale } : {},
    },
    res,
  );
  const calls = res.json.mock.calls;
  const item = calls.length ? calls[calls.length - 1][0]?.item : undefined;
  return { label: item?.label, name: item?.fields?.name?.label };
}

const AUTHORED = { label: '填报单', name: '填报单名称' };
const ENGLISH = { label: 'Entry Sheet', name: 'Sheet' };

describe('#39867 — a legacy-spelled default locale still answers the authored label', () => {
  it('the provider reports the table tag, not the declared spelling', () => {
    expect(provider('zh-CN').getLocales()).toEqual(['en', 'zh-Hans']);
  });

  it.each(['zh-CN', 'zh-Hans', 'zh'])('a %s request answers the authored Chinese, never the en row', async (locale) => {
    expect(await readSheet(makeRest(provider('zh-CN')), locale)).toEqual(AUTHORED);
  });

  it('a header-less request falls to the default locale and answers authored', async () => {
    expect(await readSheet(makeRest(provider('zh-CN')), undefined)).toEqual(AUTHORED);
  });

  it('a default written as the table tag answers a zh-CN request the same', async () => {
    expect(await readSheet(makeRest(provider('zh-Hans')), 'zh-CN')).toEqual(AUTHORED);
  });

  it('controls: an en request gets the en row; a non-default fr request walks fr → en', async () => {
    expect(await readSheet(makeRest(provider('zh-CN')), 'en')).toEqual(ENGLISH);
    expect(await readSheet(makeRest(provider('zh-CN')), 'fr')).toEqual(ENGLISH);
  });
});
