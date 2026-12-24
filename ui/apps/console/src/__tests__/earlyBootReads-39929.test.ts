/**
 * objectstack#39929 — the boot's permissions, app lists and app bundle reads
 * start at parse time, and the console adopts them instead of asking again.
 *
 * These grade THE SHIPPED ARTIFACT, as `sessionCheckBootDedup.test.tsx` does:
 * the parse-time scripts are extracted from `index.html` and executed, then the
 * readers ask over the REAL `createAuthenticatedFetch()` — the SDK client's
 * `meta.getItems('app')` and `meta.getAppBundle()`, the permissions provider's
 * `startMePermissionsRequest()`, and the launcher's `/me/apps` read as it is
 * spelled — on one stubbed `fetch`, so every count is of requests that would
 * reach the wire.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import mainSource from '../main.tsx?raw';
import { createAuthClient, createAuthenticatedFetch } from '@object-ui/auth';
import { startMePermissionsRequest, releaseMePermissionsRequest } from '@object-ui/permissions';
import { ObjectStackClient } from '@objectstack/client';
import { loadLanguage } from '../loadLanguage';
import { publishAuthState } from '../i18nSession';
import { __resetLocalesRead, readLocales } from '../localesRead';
import {
  EARLY_BOOT_APP_BUNDLE_KEY,
  keepEarlyBootAppBundle,
} from '../../../../packages/app-shell/src/console/earlyBootAppBundle';

const TOKEN = 'tok_valid';
const USER = 'u_1';
const ORG = 'org_1';
const LANG = 'zh-Hans';
const SLOTS = [
  'objectui.earlySessionCheck',
  'objectui.earlyDiscovery',
  'objectui.earlyBootReads',
  'objectui.earlyLanguageSeed',
].map((name) => Symbol.for(name));

const SESSION_BODY = {
  user: { id: USER, name: 'Ada', email: 'ada@example.test' },
  session: { id: 's_1', userId: USER, token: TOKEN, activeOrganizationId: ORG },
};

const PERMISSIONS = '/api/v1/auth/me/permissions';
const APP_LIST = '/api/v1/meta/app';
const LAUNCHER = '/api/v1/me/apps';
const BUNDLE = '/api/v1/meta/app/crm/bundle';
const TRANSLATIONS = `/api/v1/i18n/translations/${LANG}`;
const LOCALES = '/api/v1/i18n/locales';

/** Every inline classic script body in document order, comments removed. */
function inlineScripts(html: string): string[] {
  return [
    ...html
      .replace(/<!--[\s\S]*?-->/g, '')
      .matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g),
  ].map((match) => match[1] ?? '');
}

function extractScript(marker: string, html: string = indexHtml): string {
  const found = inlineScripts(html).filter((body) => body.includes(marker));
  if (found.length !== 1) throw new Error(`expected exactly 1 inline ${marker} script in index.html, found ${found.length}`);
  return found[0]!;
}

/** The parse-time scripts this card's reads depend on, in document order. */
function parse(): void {
  for (const marker of ['startEarlySessionCheck', 'startEarlyDiscovery', 'startEarlyBootReads']) {
    new Function(extractScript(marker))();
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
const pathOf = (input: RequestInfo | URL) => new URL(urlOf(input), window.location.href).pathname;

let sessionAnswer: () => Response | Promise<Response>;
let metaRoute = '/api/v1/meta';
let readAnswer: (path: string) => Response | Promise<Response>;
const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = pathOf(input);
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (path.endsWith('/get-session')) return sessionAnswer();
  if (path.endsWith('/discovery')) return json({ success: true, data: { routes: { metadata: metaRoute } } });
  return readAnswer(path);
});

const calls = (path: string) => fetchStub.mock.calls.filter(([input]) => pathOf(input) === path);
const dataReads = () => [PERMISSIONS, LAUNCHER, APP_LIST, BUNDLE].flatMap(calls);
const i18nReads = () => [TRANSLATIONS, LOCALES].flatMap(calls);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What the console holds on a returning visit: the Bearer, the scope, the org and the booted language. */
function returningVisit(): void {
  localStorage.setItem('auth-session-token', TOKEN);
  localStorage.setItem('auth-session-user-id', USER);
  localStorage.setItem(`auth-active-organization-id:u:${USER}`, ORG);
  localStorage.setItem('os:boot:lang', LANG);
}

/** The console's own reads, as the bundle asks them once it has rendered. */
async function consoleReads(app: string | null = 'crm'): Promise<void> {
  document.documentElement.lang = LANG; // `main.tsx` sets it before render
  const fetcher = createAuthenticatedFetch();
  startMePermissionsRequest({ endpoint: PERMISSIONS, fetcher, key: `${USER}:${ORG}` });
  releaseMePermissionsRequest(PERMISSIONS, `${USER}:${ORG}`);
  // `LauncherAppsProvider`'s read (`useLauncherApps.tsx`), spelled as it asks it.
  await fetcher(LAUNCHER, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' });
  const client = new ObjectStackClient({ baseUrl: '', fetch: fetcher });
  await client.meta.getItems('app');
  if (app) await client.meta.getAppBundle(app);
  await settle();
}

/** The console's two `/i18n` reads, as `I18nProvider`'s loaders ask them once the session has answered. */
async function consoleI18nReads(): Promise<Record<string, unknown>> {
  document.documentElement.lang = LANG; // `main.tsx` sets it before render
  publishAuthState({ isAuthenticated: true, isLoading: false });
  const translations = await loadLanguage(LANG);
  await readLocales(); // the globe menu's read, shared with `loadLanguage`'s
  await settle();
  return translations;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub);
  fetchStub.mockClear();
  sessionAnswer = () => json(SESSION_BODY);
  metaRoute = '/api/v1/meta';
  readAnswer = (path) => json({ path });
  localStorage.clear();
  window.history.replaceState({}, '', '/apps/crm/account');
  for (const slot of SLOTS) delete (globalThis as Record<symbol, unknown>)[slot];
  __resetLocalesRead();
  publishAuthState({ isAuthenticated: false, isLoading: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.lang = 'en';
  window.history.replaceState({}, '', '/');
  for (const slot of SLOTS) delete (globalThis as Record<symbol, unknown>)[slot];
});

describe('the shipped parse-time boot reads are findable', () => {
  it('is exactly one inline classic script, after the session and discovery slots it reads', () => {
    const scripts = inlineScripts(indexHtml);
    const at = (marker: string) => scripts.findIndex((body) => body.includes(marker));
    expect(extractScript('startEarlyBootReads')).toContain("Symbol.for('objectui.earlyBootReads')");
    expect(at('startEarlyBootReads')).toBeGreaterThan(at('startEarlySessionCheck'));
    expect(at('startEarlyBootReads')).toBeGreaterThan(at('startEarlyDiscovery'));
  });

  it('main.tsx puts the booted language on <html lang> and keeps it before React renders', () => {
    const kept = mainSource.indexOf('keepBootLanguage(resolveBootstrapLanguage({ hasLoader: true }))');
    expect(kept).toBeGreaterThan(mainSource.indexOf('await preloadBootstrapLocale({ hasLoader: true })'));
    expect(kept).toBeLessThan(mainSource.indexOf('ReactDOM.createRoot('));
    expect(mainSource).toContain("const BOOT_LANGUAGE_KEY = 'os:boot:lang';");
  });
});

describe('a returning, signed-in boot asks each read once', () => {
  it('asks the three reads at parse time, beside get-session, then adopts every one', async () => {
    returningVisit();
    parse();
    // On the wire in the same parse pass, before any answer or bundle code.
    expect(dataReads()).toHaveLength(4);

    await consoleReads();
    expect(calls(PERMISSIONS)).toHaveLength(1);
    expect(calls(LAUNCHER)).toHaveLength(1);
    expect(calls(APP_LIST)).toHaveLength(1);
    expect(calls(BUNDLE)).toHaveLength(1);
  });

  it('asks header for header what the console would ask', async () => {
    returningVisit();
    parse();
    await settle();
    const [, init] = calls(BUNDLE)[0]!;
    expect(init?.credentials).toBe('include');
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'Accept-Language': LANG,
      'X-Tenant-ID': ORG,
    });
  });

  it('hands the console the parse-time answer', async () => {
    returningVisit();
    readAnswer = (path) => json({ success: true, data: { from: 'parse', path } });
    parse();
    await settle();
    const client = new ObjectStackClient({ baseUrl: '', fetch: createAuthenticatedFetch() });
    document.documentElement.lang = LANG;
    const apps = (await client.meta.getItems('app')) as unknown as { from: string };
    expect(apps.from).toBe('parse');
    expect(calls(APP_LIST)).toHaveLength(1);
  });

  it('on /home asks permissions and the app lists, and no bundle', async () => {
    returningVisit();
    window.history.replaceState({}, '', '/home');
    parse();
    await settle();
    expect(calls(PERMISSIONS)).toHaveLength(1);
    expect(calls(LAUNCHER)).toHaveLength(1);
    expect(calls(APP_LIST)).toHaveLength(1);
    expect(calls(BUNDLE)).toHaveLength(0);
    await consoleReads(null);
    expect(dataReads()).toHaveLength(3);
  });

  it('asks nothing on a route that does not read them', async () => {
    returningVisit();
    window.history.replaceState({}, '', '/studio');
    parse();
    await settle();
    expect(dataReads()).toHaveLength(0);
  });
});

describe('objectstack#41786 — a package-id route asks the bundle under the name the console asks it by', () => {
  const PACKAGE_ID = 'com.example.crm';
  const BY_PACKAGE = `/api/v1/meta/app/${PACKAGE_ID}/bundle`;
  const bundleReads = () => [...calls(BUNDLE), ...calls(BY_PACKAGE)];

  it('a segment entered on an earlier load: one bundle request, the parse-time one adopted', async () => {
    returningVisit();
    // The earlier load: `AppContent` entered app `crm` on route segment `com.example.crm`.
    keepEarlyBootAppBundle(PACKAGE_ID, 'crm');
    window.history.replaceState({}, '', `/apps/${PACKAGE_ID}/account`);
    parse();
    await settle();
    expect(calls(BUNDLE)).toHaveLength(1);
    expect(calls(BY_PACKAGE)).toHaveLength(0);

    await consoleReads('crm');
    expect(bundleReads()).toHaveLength(1);
  });

  it('nothing kept for the segment: the segment is asked, as before, and the console asks by name', async () => {
    returningVisit();
    window.history.replaceState({}, '', `/apps/${PACKAGE_ID}/account`);
    parse();
    await settle();
    expect(calls(BY_PACKAGE)).toHaveLength(1);
    await consoleReads('crm');
    expect(calls(BUNDLE)).toHaveLength(1);
  });

  it('an unreadable kept value asks the segment and never throws', async () => {
    returningVisit();
    localStorage.setItem(EARLY_BOOT_APP_BUNDLE_KEY, '{not json');
    window.history.replaceState({}, '', `/apps/${PACKAGE_ID}/account`);
    expect(() => parse()).not.toThrow();
    await settle();
    expect(calls(BY_PACKAGE)).toHaveLength(1);
  });
});

describe('a signed-out load makes no data reads', () => {
  it('with no stored Bearer: get-session only, nothing else', async () => {
    returningVisit();
    localStorage.removeItem('auth-session-token');
    sessionAnswer = () => json({ code: 'UNAUTHENTICATED' }, 401);
    parse();
    await settle();
    await settle();
    expect(dataReads()).toHaveLength(0);
    expect(i18nReads()).toHaveLength(0);
  });

  it('with a stale Bearer: the reads are aborted and never adopted', async () => {
    returningVisit();
    sessionAnswer = () => json({ code: 'UNAUTHENTICATED' }, 401);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    readAnswer = async (path) => {
      await held;
      return json({ from: 'parse', path });
    };
    parse();
    await settle();
    await settle();
    const signals = [...dataReads(), ...i18nReads()].map(([, init]) => init?.signal);
    expect(i18nReads()).toHaveLength(2);
    expect(signals.length).toBeGreaterThan(2);
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
    release();

    readAnswer = (path) => json({ from: 'console', path });
    await consoleReads();
    // The console asked each one itself, outside the aborted parse-time requests.
    for (const path of [PERMISSIONS, APP_LIST, BUNDLE]) {
      expect(calls(path).filter(([, init]) => !init?.signal)).toHaveLength(1);
    }
  });
});

describe('the parse-time reads cost nothing when they cannot be the same question', () => {
  it('asks nothing before a load has kept its booted language', async () => {
    returningVisit();
    localStorage.removeItem('os:boot:lang');
    parse();
    await settle();
    expect(dataReads()).toHaveLength(0);
    expect(i18nReads()).toHaveLength(0);
  });

  it('a deployment whose discovery routes metadata elsewhere adopts no metadata read', async () => {
    returningVisit();
    metaRoute = '/custom/meta';
    parse();
    await settle();
    await consoleReads();
    // Asked by the client at the conventional route it falls back to, not adopted.
    expect(calls(APP_LIST)).toHaveLength(2);
    expect(calls(BUNDLE)).toHaveLength(2);
    expect(calls(PERMISSIONS)).toHaveLength(1);
  });

  it('a language switch since the last load is a different question: the console asks itself', async () => {
    returningVisit();
    parse();
    await settle();
    document.documentElement.lang = 'en';
    const client = new ObjectStackClient({ baseUrl: '', fetch: createAuthenticatedFetch() });
    await client.meta.getItems('app');
    expect(calls(APP_LIST)).toHaveLength(2);
    expect(new Headers(calls(APP_LIST)[1]![1]?.headers).get('Accept-Language')).toBe('en');
  });
});

describe('the first route\'s translations are asked at parse time and adopted', () => {
  it('asks the boot language\'s translations and the locale list beside get-session, then adopts both', async () => {
    returningVisit();
    readAnswer = (path) => json({ from: 'parse', path });
    parse();
    expect(calls(TRANSLATIONS)).toHaveLength(1);
    expect(calls(LOCALES)).toHaveLength(1);
    const [, init] = calls(TRANSLATIONS)[0]!;
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}`, 'Accept-Language': LANG, 'X-Tenant-ID': ORG });

    const translations = await consoleI18nReads();
    expect(translations).toMatchObject({ from: 'parse', path: TRANSLATIONS });
    expect(calls(TRANSLATIONS)).toHaveLength(1);
    expect(calls(LOCALES)).toHaveLength(1);
  });

  it('asks them on a route with no shell reads too', async () => {
    returningVisit();
    window.history.replaceState({}, '', '/studio');
    parse();
    await settle();
    expect(dataReads()).toHaveLength(0);
    await consoleI18nReads();
    expect(calls(TRANSLATIONS)).toHaveLength(1);
    expect(calls(LOCALES)).toHaveLength(1);
  });

  it('a language switch since the last load asks the new language itself, and the parse-time read is not adopted', async () => {
    returningVisit();
    parse();
    await settle();
    document.documentElement.lang = 'en';
    publishAuthState({ isAuthenticated: true, isLoading: false });
    await loadLanguage('en');
    expect(calls('/api/v1/i18n/translations/en')).toHaveLength(1);
    // The locale list is asked with `en` now: a different question, so asked again.
    expect(calls(LOCALES)).toHaveLength(2);
  });
});

describe("objectstack#41808 — the auth client's boot reads are asked at parse time and adopted", () => {
  const ORG_LIST = '/api/v1/auth/organization/list';
  const MEMBER = '/api/v1/auth/organization/get-active-member';
  const CONFIG = '/api/v1/auth/config';
  const authReads = () => [ORG_LIST, MEMBER, CONFIG].flatMap(calls);

  /** `AuthProvider`'s boot reads and the account menu's config read, over the real auth client. */
  async function authClientReads(lang: string = LANG): Promise<void> {
    document.documentElement.lang = lang; // `main.tsx` sets it before render
    const client = createAuthClient({ baseURL: '/api/v1/auth' });
    await Promise.all([client.listOrganizations(), client.getActiveMember(), client.getConfig()]);
    await settle();
  }

  it('asks all three in the parse pass, header for header as the bearer fetch sends them', async () => {
    returningVisit();
    parse();
    expect(authReads()).toHaveLength(3);
    for (const [, init] of authReads()) {
      expect(init?.credentials).toBe('include');
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
      // The bearer fetch states the console's language (objectstack#45074): without it
      // here none of the three would be adopted, and each would be asked twice.
      expect(headers.get('Accept-Language')).toBe(LANG);
      expect(headers.has('X-Tenant-ID')).toBe(false);
    }
  });

  it('the auth client adopts each one: one request per read, answered by the parse-time one', async () => {
    returningVisit();
    readAnswer = (path) => json(path === ORG_LIST ? [{ id: ORG, name: 'Acme', slug: 'acme' }] : { from: 'parse', path });
    parse();
    await settle();
    document.documentElement.lang = LANG;
    const client = createAuthClient({ baseURL: '/api/v1/auth' });
    expect(await client.listOrganizations()).toEqual([{ id: ORG, name: 'Acme', slug: 'acme' }]);
    expect(await client.getActiveMember()).toMatchObject({ from: 'parse', path: MEMBER });
    await client.getConfig();
    for (const path of [ORG_LIST, MEMBER, CONFIG]) expect(calls(path)).toHaveLength(1);
  });

  it('objectstack#45074 — the whole boot, both wrappers: every read leaves the page once', async () => {
    returningVisit();
    parse();
    await settle();
    await consoleReads();
    await consoleI18nReads();
    await authClientReads();
    for (const path of [PERMISSIONS, LAUNCHER, APP_LIST, BUNDLE, TRANSLATIONS, LOCALES, ORG_LIST, MEMBER, CONFIG]) {
      expect(calls(path), path).toHaveLength(1);
    }
  });

  it('objectstack#45074 — first visit, no booted language kept: nothing early, and the client asks each once in its own', async () => {
    returningVisit();
    localStorage.removeItem('os:boot:lang');
    parse();
    await settle();
    expect(authReads()).toHaveLength(0);
    await authClientReads('ja');
    expect(authReads()).toHaveLength(3);
    for (const [, init] of authReads()) expect(new Headers(init?.headers).get('Accept-Language')).toBe('ja');
  });

  it('a language switch since the last load is a different question: the client asks itself', async () => {
    returningVisit();
    parse();
    await settle();
    await authClientReads('ja');
    for (const path of [ORG_LIST, MEMBER, CONFIG]) {
      expect(calls(path)).toHaveLength(2);
      expect(new Headers(calls(path)[1]![1]?.headers).get('Accept-Language')).toBe('ja');
    }
  });

  it('the member row is dropped when the session names another organization: the client asks itself', async () => {
    returningVisit();
    sessionAnswer = () => json({ ...SESSION_BODY, session: { ...SESSION_BODY.session, activeOrganizationId: 'org_other' } });
    parse();
    await settle();
    await authClientReads();
    expect(calls(MEMBER)).toHaveLength(2);
    expect(calls(ORG_LIST)).toHaveLength(1);
  });

  it('no stored organization: no member row early; off the shell routes: no config early', async () => {
    returningVisit();
    localStorage.removeItem(`auth-active-organization-id:u:${USER}`);
    window.history.replaceState({}, '', '/studio');
    parse();
    await settle();
    expect(calls(ORG_LIST)).toHaveLength(1);
    expect(calls(MEMBER)).toHaveLength(0);
    expect(calls(CONFIG)).toHaveLength(0);
  });

  it('a stale Bearer: the auth reads are aborted too, and the client asks each itself', async () => {
    returningVisit();
    sessionAnswer = () => json({ code: 'UNAUTHENTICATED' }, 401);
    parse();
    await settle();
    await settle();
    expect(authReads().every(([, init]) => init?.signal?.aborted)).toBe(true);
    await authClientReads();
    for (const path of [ORG_LIST, MEMBER, CONFIG]) expect(calls(path)).toHaveLength(2);
  });
});
