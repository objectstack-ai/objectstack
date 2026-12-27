/**
 * objectstack#36809 — the console loader brings the server's declared
 * fallback chain along with the active language's bundle.
 *
 * `GET /api/v1/i18n/locales` names the chain (`fallbackChain`) and the
 * authored language (`sourceLocale`). The real loader reads both, fetches
 * each fallback locale's bundle unless the requested language is the authored
 * one, and lays the fallback `flows` groups beside the app namespace. Handed
 * to i18next the way `I18nProvider` does, the flow-label readers then answer
 * the fallback locale's text for a label the active language lacks, and the
 * resolvers' answer equals the server's for the same declaration. A server
 * that declares no chain gets exactly the old answer and no extra bundle read.
 *
 * objectstack#39930: the fallback bundles are no longer read with the active
 * one. The loader names them as deferred, and the first flow-label read in the
 * language fetches each once and writes its `flows` group into the tree, so a
 * boot whose first page names no flow never asks for them.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { translateFlow, type TranslationBundle } from '@objectstack/spec/system';
import {
  activeFlowsBundle,
  createI18n,
  DECLARED_FLOWS_FALLBACK_KEY,
  flowLabelTranslations,
  flowsResolveOptions,
  I18nProvider,
  useFlowLabelTranslations,
  useObjectTranslation,
} from '@object-ui/i18n';
import { TokenStorage } from '@object-ui/auth';
import { loadLanguage } from './loadLanguage';
import { publishAuthState } from './i18nSession';
import { __resetLocalesRead } from './localesRead';

const FLOW = 'deal_review';
const ZH = { flows: { [FLOW]: { nodes: { score_deal: { label: '评分' } } } } };
const EN = { flows: { [FLOW]: { label: 'Deal review', nodes: { score_deal: { label: 'Score' } } } } };

/** Serve the `/i18n` reads by URL, as the server would, and record each URL asked. */
function serve(locales: Record<string, unknown>, bundles: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      asked.push(url);
      if (url.endsWith('/api/v1/i18n/locales')) {
        return new Response(JSON.stringify({ success: true, data: locales }), { status: 200 });
      }
      const match = /\/api\/v1\/i18n\/translations\/([^/?]+)$/.exec(url);
      if (match && bundles[match[1]]) {
        return new Response(JSON.stringify({ success: true, data: { locale: match[1], translations: bundles[match[1]] } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }),
  );
  return asked;
}

const LOCALES = [{ code: 'zh-CN', label: 'zh-CN', isDefault: true }, { code: 'en', label: 'en', isDefault: false }, { code: 'ja-JP', label: 'ja-JP', isDefault: false }];

async function loaded(lang: string) {
  const resources = await loadLanguage(lang);
  const instance = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  instance.addResourceBundle(lang, 'translation', resources, true, true);
  return { resources, instance };
}

const askedEn = (asked: string[]) => asked.filter((url) => url.endsWith('/translations/en')).length;

/**
 * The first flow-label read in `lang`, and the store write it leads to: the
 * deferred fallback groups land in one announced `addResourceBundle`.
 */
async function firstFlowRead(instance: ReturnType<typeof createI18n>, lang: string) {
  const added = new Promise<void>((resolve) => instance.store.on('added', () => resolve()));
  activeFlowsBundle(instance, lang, FLOW);
  await added;
}

beforeEach(() => {
  publishAuthState({ isAuthenticated: true, isLoading: false });
});

afterEach(() => {
  // One /i18n/locales read per page load (cloud#4964): each case is its own page load.
  __resetLocalesRead();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  TokenStorage.clear();
});

describe('loadLanguage brings the declared fallback chain (objectstack#36809)', () => {
  it('a flow label the active language lacks reads the fallback locale text, matching the server', async () => {
    const asked = serve({ locales: LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'] }, { 'ja-JP': ZH, en: EN });
    const { instance } = await loaded('ja-JP');
    // The boot reads no fallback bundle; the first flow read does, once (objectstack#39930).
    expect(askedEn(asked)).toBe(0);
    await firstFlowRead(instance, 'ja-JP');
    expect(askedEn(asked)).toBe(1);

    const options = flowsResolveOptions(instance, 'ja-JP');
    expect(options).toEqual({ locale: 'ja-JP', fallbackChain: ['en'], defaultLocale: 'zh-CN' });
    const t = flowLabelTranslations(activeFlowsBundle(instance, 'ja-JP', FLOW), FLOW, 'ja-JP', options);

    const serverBundle = { 'ja-JP': ZH, en: EN } as unknown as TranslationBundle;
    const server = translateFlow<{ name: string; label?: string }>({ name: FLOW }, serverBundle, options).label;
    expect(server).toBe('Deal review');
    expect(t?.flowLabel).toBe(server);
    // The requested locale still wins where it translates.
    expect(t?.stepLabel({ id: 'score_deal', type: 'script' })).toBe('评分');
  });

  it('no declared chain: the old answer, and no fallback bundle is read', async () => {
    const asked = serve({ locales: LOCALES, sourceLocale: 'zh-CN' }, { 'ja-JP': ZH, en: EN });
    const { resources, instance } = await loaded('ja-JP');
    expect(resources).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);
    expect(asked.some((url) => url.endsWith('/translations/en'))).toBe(false);
    expect(flowsResolveOptions(instance, 'ja-JP')).toEqual({ locale: 'ja-JP' });
    const t = flowLabelTranslations(activeFlowsBundle(instance, 'ja-JP', FLOW), FLOW, 'ja-JP', flowsResolveOptions(instance, 'ja-JP'));
    expect(t?.flowLabel).toBeUndefined();
  });

  it('the authored language walks no chain, so its fallback bundle is not read', async () => {
    const asked = serve({ locales: LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'] }, { 'zh-CN': ZH, en: EN });
    const { resources } = await loaded('zh-CN');
    expect(resources).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);
    expect(asked.some((url) => url.endsWith('/translations/en'))).toBe(false);
  });

  it('a failing locale-list read degrades to the old answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/v1/i18n/locales')) return new Response('nope', { status: 500 });
        return new Response(JSON.stringify({ data: { locale: 'ja-JP', translations: ZH } }), { status: 200 });
      }),
    );
    const resources = await loadLanguage('ja-JP');
    expect(resources).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);
    expect(resources).toHaveProperty('app.flows');
  });
});

describe('the server names the flows that read the chain (objectstack#43800)', () => {
  const served = (fallbackFlows: string[]) =>
    serve({ locales: LOCALES, sourceLocale: 'en', fallbackChain: ['en'], fallbackFlows }, { 'ja-JP': ZH, en: EN });
  const flowLabelIn = (instance: ReturnType<typeof createI18n>) =>
    flowLabelTranslations(activeFlowsBundle(instance, 'ja-JP', FLOW), FLOW, 'ja-JP', flowsResolveOptions(instance, 'ja-JP'))?.flowLabel;

  it('a flow it leaves out keeps the authored label, and its read fetches no fallback bundle', async () => {
    const asked = served([]);
    const { instance } = await loaded('ja-JP');
    expect(flowLabelIn(instance)).toBeUndefined();
    // Its own language still answers.
    expect(activeFlowsBundle(instance, 'ja-JP', FLOW)).toEqual({ 'ja-JP': { flows: ZH.flows } });
    expect(askedEn(asked)).toBe(0);
  });

  it('a flow it names reads the chain', async () => {
    served([FLOW]);
    const { instance } = await loaded('ja-JP');
    await firstFlowRead(instance, 'ja-JP');
    expect(flowLabelIn(instance)).toBe('Deal review');
  });
});

describe('the server names the flows written in another language than the deployment (objectstack#44225)', () => {
  const OWN = 'order_close';
  const EN_BOTH = { flows: { ...EN.flows, [OWN]: { label: 'Close order' } } };
  const served = () =>
    serve(
      { locales: LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'], fallbackFlows: [FLOW, OWN], flowSourceLocales: { [FLOW]: 'ja' } },
      { 'zh-CN': ZH, 'zh-TW': ZH, 'ja-JP': ZH, en: EN_BOTH },
    );
  const labelIn = (instance: ReturnType<typeof createI18n>, lang: string, flow: string) =>
    flowLabelTranslations(activeFlowsBundle(instance, lang, flow), flow, lang, flowsResolveOptions(instance, lang, flow))?.flowLabel;

  it.each(['zh-CN', 'zh-TW'])('a %s console reads the fallback for the Japanese flow, and only that flow fetches it', async (lang) => {
    const asked = served();
    const { instance } = await loaded(lang);
    // A flow in the deployment's language: the authored copy, and nothing is asked for.
    expect(labelIn(instance, lang, OWN)).toBeUndefined();
    expect(askedEn(asked)).toBe(0);
    await firstFlowRead(instance, lang);
    expect(askedEn(asked)).toBe(1);
    expect(labelIn(instance, lang, FLOW)).toBe('Deal review');
    expect(labelIn(instance, lang, OWN)).toBeUndefined();
  });

  it('a Japanese console reads the Japanese flow as authored, and the Chinese one in the fallback', async () => {
    const asked = served();
    const { instance } = await loaded('ja-JP');
    expect(labelIn(instance, 'ja-JP', FLOW)).toBeUndefined();
    expect(askedEn(asked)).toBe(0);
    activeFlowsBundle(instance, 'ja-JP', OWN);
    await vi.waitFor(() => expect(labelIn(instance, 'ja-JP', OWN)).toBe('Close order'));
    expect(labelIn(instance, 'ja-JP', FLOW)).toBeUndefined();
  });
});

describe('the language is negotiated against the server locales first (objectstack#36809)', () => {
  // The server negotiates a request's tag against the locales it holds before
  // it resolves (`negotiatedTranslationLocale`, `@objectstack/rest`), so an
  // alias of the authored locale is the authored request and walks no chain.
  const ALIAS_LOCALES = [{ code: 'zh-CN', label: 'zh-CN', isDefault: true }, { code: 'en', label: 'en', isDefault: false }];

  it.each(['zh-Hans', 'zh'])('a %s console on a zh-CN-authored stack with fallback en shows the authored Chinese, as the server does', async (lang) => {
    const asked = serve({ locales: ALIAS_LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'] }, { [lang]: ZH, en: EN });
    const { resources, instance } = await loaded(lang);
    expect(asked.some((url) => url.endsWith('/translations/en'))).toBe(false);
    expect(resources).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);

    // The server: the request negotiated to zh-CN, the source locale, so its
    // own bundle and then the authored label answer.
    const serverBundle = { 'zh-CN': ZH, en: EN } as unknown as TranslationBundle;
    const server = translateFlow<{ name: string; label?: string }>(
      { name: FLOW, label: '交易审核 (authored)' },
      serverBundle,
      { locale: 'zh-CN', fallbackChain: ['en'], defaultLocale: 'zh-CN' },
    ).label;
    expect(server).toBe('交易审核 (authored)');

    const options = flowsResolveOptions(instance, lang);
    const consoleLabel = translateFlow<{ name: string; label?: string }>(
      { name: FLOW, label: '交易审核 (authored)' },
      activeFlowsBundle(instance, lang, FLOW),
      options,
    ).label;
    expect(consoleLabel).toBe(server);
  });

  it.each(['zh-CN', 'zh-Hans'])('a %s console on a server listing table tags (zh-Hans) with sourceLocale zh-CN walks no chain (objectstack#39867)', async (lang) => {
    // The providers list a language by its platform table tag, while the
    // stack's declaration keeps its spelling: the negotiated `zh-Hans` IS the
    // declared `zh-CN` source language, as the server's resolvers now read it.
    const TABLE_LOCALES = [{ code: 'zh-Hans', label: 'zh-Hans', isDefault: true }, { code: 'en', label: 'en', isDefault: false }];
    const asked = serve({ locales: TABLE_LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'] }, { [lang]: ZH, en: EN });
    const { resources, instance } = await loaded(lang);
    expect(asked.some((url) => url.endsWith('/translations/en'))).toBe(false);
    expect(resources).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);

    const serverBundle = { 'zh-Hans': ZH, en: EN } as unknown as TranslationBundle;
    const server = translateFlow<{ name: string; label?: string }>(
      { name: FLOW, label: '交易审核 (authored)' },
      serverBundle,
      { locale: 'zh-Hans', fallbackChain: ['en'], defaultLocale: 'zh-CN' },
    ).label;
    expect(server).toBe('交易审核 (authored)');
    const consoleLabel = translateFlow<{ name: string; label?: string }>(
      { name: FLOW, label: '交易审核 (authored)' },
      activeFlowsBundle(instance, lang, FLOW),
      flowsResolveOptions(instance, lang),
    ).label;
    expect(consoleLabel).toBe(server);
  });

  it('a zh-TW console on a zh-CN-authored stack shows the authored Chinese, as the server does, and fetches no en (objectstack#43803)', async () => {
    // The stack offers Traditional Chinese, but its bundle does not name this flow.
    const OFFERED = [...ALIAS_LOCALES, { code: 'zh-Hant', label: 'zh-Hant', isDefault: false }];
    const asked = serve({ locales: OFFERED, sourceLocale: 'zh-CN', fallbackChain: ['en'] }, { 'zh-TW': ZH, en: EN });
    const { instance } = await loaded('zh-TW');
    const options = flowsResolveOptions(instance, 'zh-TW');
    const authored = { name: FLOW, label: '交易审核 (authored)' };
    const consoleLabel = translateFlow<{ name: string; label?: string }>(authored, activeFlowsBundle(instance, 'zh-TW', FLOW), options).label;
    const server = translateFlow<{ name: string; label?: string }>(
      authored,
      { 'zh-Hant': ZH, en: EN } as unknown as TranslationBundle,
      { locale: 'zh-Hant', fallbackChain: ['en'], defaultLocale: 'zh-CN' },
    ).label;
    expect(server).toBe('交易审核 (authored)');
    expect(consoleLabel).toBe(server);
    // Its own bundle still answers where it translates.
    expect(flowLabelTranslations(activeFlowsBundle(instance, 'zh-TW', FLOW), FLOW, 'zh-TW', options)?.stepLabel({ id: 'score_deal', type: 'script' })).toBe('评分');
    expect(askedEn(asked)).toBe(0);
  });

  it('a ja console on a stack holding ja-JP resolves as ja-JP and still reads the fallback', async () => {
    const asked = serve(
      { locales: [...LOCALES.filter((l) => l.code !== 'ja-JP'), { code: 'ja-JP', label: 'ja-JP', isDefault: false }], sourceLocale: 'zh-CN', fallbackChain: ['en'] },
      { ja: ZH, en: EN },
    );
    const { instance } = await loaded('ja');
    expect(askedEn(asked)).toBe(0);
    await firstFlowRead(instance, 'ja');
    expect(askedEn(asked)).toBe(1);
    const options = flowsResolveOptions(instance, 'ja');
    expect(options).toEqual({ locale: 'ja-JP', fallbackChain: ['en'], defaultLocale: 'zh-CN' });
    const t = flowLabelTranslations(activeFlowsBundle(instance, 'ja', FLOW), FLOW, 'ja', options);
    expect(t?.flowLabel).toBe('Deal review');
    expect(t?.stepLabel({ id: 'score_deal', type: 'script' })).toBe('评分');
  });
});

describe('the fallback bundles wait for the first flow-label read (objectstack#39930)', () => {
  const CHAIN = { locales: LOCALES, sourceLocale: 'zh-CN', fallbackChain: ['en'] };

  /** A non-English page whose first route reads no flow label: it draws the language it runs in. */
  function NoFlowPage() {
    const { language } = useObjectTranslation();
    return <p>{language}</p>;
  }

  /** A page that names the flow: the fallback label, else the authored one. */
  function FlowTitle() {
    const translated = useFlowLabelTranslations(FLOW);
    return <h1>{translated?.flowLabel ?? 'deal_review (authored)'}</h1>;
  }

  function boot() {
    return createI18n({ defaultLanguage: 'ja-JP', detectBrowserLanguage: false });
  }

  it('a boot whose first route reads no flow label requests no fallback bundle', async () => {
    const asked = serve(CHAIN, { 'ja-JP': ZH, en: EN });
    const instance = boot();
    render(
      <I18nProvider instance={instance} loadLanguage={loadLanguage} persistLanguage={false}>
        <NoFlowPage />
      </I18nProvider>,
    );
    // The active bundle and the declared chain have landed …
    await vi.waitFor(() =>
      expect(instance.getResourceBundle('ja-JP', 'translation')).toHaveProperty([DECLARED_FLOWS_FALLBACK_KEY, 'deferred'], ['en']),
    );
    expect(asked.some((url) => url.endsWith('/translations/ja-JP'))).toBe(true);
    // … and the English bundle was never asked for.
    expect(askedEn(asked)).toBe(0);
  });

  it('the first flow-label read fetches the fallback once and re-renders with its text', async () => {
    const asked = serve(CHAIN, { 'ja-JP': ZH, en: EN });
    const instance = boot();
    render(
      <I18nProvider instance={instance} loadLanguage={loadLanguage} persistLanguage={false}>
        <FlowTitle />
      </I18nProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Deal review' })).toBeInTheDocument();
    expect(askedEn(asked)).toBe(1);
    // A later read answers from the tree and asks for nothing more.
    expect(activeFlowsBundle(instance, 'ja-JP', FLOW)).toHaveProperty('en');
    await Promise.resolve();
    expect(askedEn(asked)).toBe(1);
  });
});
