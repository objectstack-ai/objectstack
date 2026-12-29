/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36809 — the console's flow labels follow the server's declared
 * fallback chain.
 *
 * The server resolves a flow label through the spec resolvers with
 * `{ locale, fallbackChain: [getFallbackLocale()], defaultLocale }`. The
 * console's loader lays the declared chain and the fallback locales' `flows`
 * groups beside the active language's tree (`withDeclaredFlowsFallback`), and
 * the readers (`activeFlowsBundle`, `flowsResolveOptions`,
 * `flowLabelTranslations`) hand the resolvers the same options. Pinned:
 *
 *  - with a declared fallback, a label the active language lacks reads the
 *    fallback locale's text, equal to the server's answer for the same bundle
 *    and options, for every label the readers serve (flow, approval step,
 *    plain node, untitled screen);
 *  - with no declared chain, nothing changes: the active language, then
 *    nothing (the caller keeps the authored label);
 *  - a request in the authored language walks no chain, as on the server;
 *  - the walk the readers run for the keys no spec resolver reads
 *    (`flowsLocaleChain`) visits the locales the resolvers visit.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveFlowApprovalStepLabel,
  translateFlow,
  type ResolveOptions,
  type TranslationBundle,
} from '@objectstack/spec/system';
import { createI18n } from '../i18n';
import { flowLabelTranslations } from '../flowLabels';
import {
  activeFlowsBundle,
  DECLARED_FLOWS_FALLBACK_KEY,
  flowsLocaleChain,
  flowsResolveOptions,
  setDeclaredFlowsFetcher,
  withDeclaredFlowsFallback,
  type FlowsTranslation,
  type TranslationResourceReader,
} from '../flowsBundle';

const FLOW = 'deal_review';
const approval = { id: 'manager_ok', type: 'approval' };
const plainNode = { id: 'score_deal', type: 'script' };
const untitledScreen = { id: 'collect_notes', type: 'screen', config: {} };

/** The active language (fr) translates only the plain node. */
const FR_FLOWS = { [FLOW]: { nodes: { score_deal: { label: 'Noter' } } } } as unknown as FlowsTranslation;
/** The declared fallback (en) translates everything. */
const EN_FLOWS = {
  [FLOW]: {
    label: 'Deal review',
    approvals: { manager_ok: { label: 'Manager approval' } },
    nodes: { score_deal: { label: 'Score' } },
    screens: { collect_notes: { title: 'Collect notes' } },
  },
} as unknown as FlowsTranslation;

/** What the server holds and resolves against: every locale's bundle. */
const SERVER_BUNDLE = { fr: { flows: FR_FLOWS }, en: { flows: EN_FLOWS } } as unknown as TranslationBundle;
const SERVER_OPTIONS: ResolveOptions = { locale: 'fr', fallbackChain: ['en'], defaultLocale: 'zh-CN' };

/** A reader whose `fr` tree is what the console's loader hands the provider. */
function reader(trees: Record<string, Record<string, unknown>>): TranslationResourceReader {
  return { getResourceBundle: (lng: string) => trees[lng] };
}

const declaredTree = withDeclaredFlowsFallback(
  { app: { flows: FR_FLOWS } },
  { fallbackChain: ['en'], defaultLocale: 'zh-CN', bundles: { en: { flows: EN_FLOWS } } },
);
const undeclaredTree = withDeclaredFlowsFallback({ app: { flows: FR_FLOWS } }, undefined);

function consoleLabels(i18n: TranslationResourceReader, language: string) {
  return flowLabelTranslations(activeFlowsBundle(i18n, language, FLOW), FLOW, language, flowsResolveOptions(i18n, language, FLOW));
}

describe('console flow labels follow a declared fallback chain (objectstack#36809)', () => {
  it('a label missing in the requested locale reads the fallback locale text, matching the server', () => {
    const t = consoleLabels(reader({ fr: declaredTree }), 'fr');
    // The server's answers, from the spec resolvers with the server's options.
    const serverFlowLabel = translateFlow<{ name: string; label?: string }>({ name: FLOW }, SERVER_BUNDLE, SERVER_OPTIONS).label;
    const serverApproval = resolveFlowApprovalStepLabel(SERVER_BUNDLE, FLOW, approval.id, undefined, SERVER_OPTIONS);
    expect(serverFlowLabel).toBe('Deal review');
    expect(serverApproval).toBe('Manager approval');
    expect(t?.flowLabel).toBe(serverFlowLabel);
    expect(t?.stepLabel(approval)).toBe(serverApproval);
    // The keys no spec resolver reads walk the same locales.
    expect(t?.stepLabel(untitledScreen)).toBe('Collect notes');
    expect(t?.screenTitle(untitledScreen)).toBe('Collect notes');
    // The requested locale still wins where it translates.
    expect(t?.stepLabel(plainNode)).toBe('Noter');
  });

  it('the readers hand the resolvers the server options', () => {
    expect(flowsResolveOptions(reader({ fr: declaredTree }), 'fr')).toEqual(SERVER_OPTIONS);
  });

  it('a flow only the fallback locale translates still yields a bundle', () => {
    const tree = withDeclaredFlowsFallback(
      { app: { flows: {} } },
      { fallbackChain: ['en'], bundles: { en: { flows: EN_FLOWS } } },
    );
    const i18n = reader({ fr: tree });
    expect(activeFlowsBundle(i18n, 'fr', FLOW)).toEqual({ en: { flows: EN_FLOWS } });
    expect(consoleLabels(i18n, 'fr')?.flowLabel).toBe('Deal review');
  });

  it('survives the real i18next store the provider writes into', () => {
    const instance = createI18n({ defaultLanguage: 'fr', detectBrowserLanguage: false });
    instance.addResourceBundle('fr', 'translation', declaredTree, true, true);
    expect(flowsResolveOptions(instance, 'fr')).toEqual(SERVER_OPTIONS);
    expect(consoleLabels(instance, 'fr')?.flowLabel).toBe('Deal review');
  });
});

describe('the flows that read the chain are the ones the server names (objectstack#43800)', () => {
  const treeNaming = (flowNames: string[] | undefined) =>
    reader({ fr: withDeclaredFlowsFallback(
      { app: { flows: FR_FLOWS } },
      { fallbackChain: ['en'], defaultLocale: 'zh-CN', ...(flowNames ? { flowNames } : {}), bundles: { en: { flows: EN_FLOWS } } },
    ) });

  it('a flow not named reads the active language, then nothing, as the server does', () => {
    const i18n = treeNaming(['another_flow']);
    expect(activeFlowsBundle(i18n, 'fr', FLOW)).toEqual({ fr: { flows: FR_FLOWS } });
    const t = consoleLabels(i18n, 'fr');
    expect(t?.flowLabel).toBeUndefined();
    expect(t?.stepLabel(approval)).toBeUndefined();
    expect(t?.stepLabel(plainNode)).toBe('Noter');
  });

  it('a flow named, or a server that names none, reads the chain', () => {
    expect(consoleLabels(treeNaming([FLOW]), 'fr')?.flowLabel).toBe('Deal review');
    expect(consoleLabels(treeNaming(undefined), 'fr')?.flowLabel).toBe('Deal review');
  });
});

describe('a flow is compared with the language its own package is written in (objectstack#44225)', () => {
  // The deployment is written in French, this flow's package in Japanese, and
  // the reader's bundle does not name the flow's label.
  const treeOf = (flowSourceLocales: Record<string, string> | undefined, locale = 'fr') =>
    reader({ [locale]: withDeclaredFlowsFallback(
      { app: { flows: FR_FLOWS } },
      { fallbackChain: ['en'], defaultLocale: 'fr', ...(flowSourceLocales ? { flowSourceLocales } : {}), bundles: { en: { flows: EN_FLOWS } } },
    ) });

  it.each(['fr', 'fr-CA'])('a %s reader of the Japanese flow reads the fallback text, as the server does', (locale) => {
    const i18n = treeOf({ [FLOW]: 'ja' }, locale);
    const options = flowsResolveOptions(i18n, locale, FLOW);
    expect(options).toEqual({ locale, fallbackChain: ['en'], defaultLocale: 'ja' });
    const t = flowLabelTranslations(activeFlowsBundle(i18n, locale, FLOW), FLOW, locale, options);
    expect(t?.flowLabel).toBe('Deal review');
    expect(t?.stepLabel(approval)).toBe('Manager approval');
    expect(t?.stepLabel(untitledScreen)).toBe('Collect notes');
  });

  it('a ja reader of that flow reads the authored copy, not the fallback', () => {
    const i18n = treeOf({ [FLOW]: 'ja' }, 'ja');
    const t = flowLabelTranslations(activeFlowsBundle(i18n, 'ja', FLOW), FLOW, 'ja', flowsResolveOptions(i18n, 'ja', FLOW));
    expect(t?.flowLabel).toBeUndefined();
  });

  it('a flow the map leaves out, and a server that serves no map, keep the deployment\'s language', () => {
    for (const map of [{ another_flow: 'ja' }, undefined]) {
      expect(flowsResolveOptions(treeOf(map), 'fr', FLOW)).toEqual({ locale: 'fr', fallbackChain: ['en'], defaultLocale: 'fr' });
    }
    // A flow named like an inherited member is not one the map names.
    expect(flowsResolveOptions(treeOf({ another_flow: 'ja' }), 'fr', 'constructor').defaultLocale).toBe('fr');
  });
});

describe('no declared chain: unchanged (objectstack#36809)', () => {
  it('the requested locale, then nothing — the caller keeps the authored label', () => {
    expect(undeclaredTree).not.toHaveProperty(DECLARED_FLOWS_FALLBACK_KEY);
    const i18n = reader({ fr: undeclaredTree, en: { app: { flows: EN_FLOWS } } });
    expect(flowsResolveOptions(i18n, 'fr')).toEqual({ locale: 'fr' });
    expect(activeFlowsBundle(i18n, 'fr', FLOW)).toEqual({ fr: { flows: FR_FLOWS } });
    const t = consoleLabels(i18n, 'fr');
    expect(t?.flowLabel).toBeUndefined();
    expect(t?.stepLabel(approval)).toBeUndefined();
    expect(t?.stepLabel(untitledScreen)).toBeUndefined();
    expect(t?.stepLabel(plainNode)).toBe('Noter');
  });

  it('an empty declared chain lays nothing', () => {
    expect(withDeclaredFlowsFallback({ app: {} }, { fallbackChain: [], bundles: {} })).toEqual({ app: {} });
  });
});

describe('a request in the authored language walks no chain (objectstack#36809)', () => {
  it('reads its own row, then nothing, as the server does', () => {
    const tree = withDeclaredFlowsFallback(
      { app: { flows: FR_FLOWS } },
      { fallbackChain: ['en'], defaultLocale: 'fr', bundles: { en: { flows: EN_FLOWS } } },
    );
    const t = consoleLabels(reader({ fr: tree }), 'fr');
    const serverOptions: ResolveOptions = { locale: 'fr', fallbackChain: ['en'], defaultLocale: 'fr' };
    expect(translateFlow<{ name: string; label?: string }>({ name: FLOW }, SERVER_BUNDLE, serverOptions).label).toBeUndefined();
    expect(t?.flowLabel).toBeUndefined();
    expect(t?.stepLabel(untitledScreen)).toBeUndefined();
    expect(t?.stepLabel(plainNode)).toBe('Noter');
  });
});

describe('flowsLocaleChain visits the locales the spec resolvers visit (objectstack#36809)', () => {
  // Each locale's row carries a label naming that locale, and only the rows
  // the case lists exist, so the resolver's answer names the first locale its
  // walk found; the chain's first listed locale must be the same one.
  const cases: Array<[string, ResolveOptions, string[]]> = [
    ['no chain', { locale: 'fr' }, ['de', 'en']],
    ['a chain', { locale: 'fr', fallbackChain: ['en'] }, ['de', 'en']],
    ['a two-entry chain', { locale: 'fr', fallbackChain: ['de', 'en'] }, ['en', 'de']],
    ['the authored request', { locale: 'fr', fallbackChain: ['en'], defaultLocale: 'FR' }, ['en']],
    ['a chain naming the request', { locale: 'en', fallbackChain: ['en'] }, ['en']],
    ['the authored request, another spelling', { locale: 'zh-Hans', fallbackChain: ['zh-HK', 'en'], defaultLocale: 'zh-CN' }, ['en']],
    ['the authored language in another script (objectstack#43803)', { locale: 'zh-TW', fallbackChain: ['en'], defaultLocale: 'zh-CN' }, ['en']],
    ['the authored language in another region', { locale: 'fr-CA', fallbackChain: ['en'], defaultLocale: 'fr' }, ['en']],
    ['the same, with a fallback of that language', { locale: 'pt-PT', fallbackChain: ['en', 'pt-BR'], defaultLocale: 'pt-BR' }, ['en', 'pt-BR']],
  ];
  it.each(cases)('%s', (_label, options, rows) => {
    const bundle = Object.fromEntries(
      rows.map((code) => [code, { flows: { [FLOW]: { approvals: { manager_ok: { label: code } } } } }]),
    ) as unknown as TranslationBundle;
    const resolved = resolveFlowApprovalStepLabel(bundle, FLOW, approval.id, undefined, options);
    const walked = flowsLocaleChain(options).find((code) => rows.includes(code));
    expect(walked).toBe(resolved);
  });
});

describe('a deferred fallback locale is fetched on the first read (objectstack#39930)', () => {
  const deferredTree = withDeclaredFlowsFallback(
    { app: { flows: FR_FLOWS } },
    { fallbackChain: ['en'], defaultLocale: 'zh-CN', bundles: {}, deferred: ['en'] },
  );

  function storeWith(tree: Record<string, unknown>) {
    const instance = createI18n({ defaultLanguage: 'fr', detectBrowserLanguage: false });
    instance.addResourceBundle('fr', 'translation', tree, true, true);
    return instance;
  }

  const nextWrite = (instance: ReturnType<typeof createI18n>) =>
    new Promise<void>((resolve) => instance.store.on('added', () => resolve()));

  afterEach(() => {
    setDeclaredFlowsFetcher(undefined);
    vi.restoreAllMocks();
  });

  it('the first read answers from the tree, fetches once, and one store write brings the server answer', async () => {
    const fetcher = vi.fn(async () => EN_FLOWS);
    setDeclaredFlowsFetcher(fetcher);
    const instance = storeWith(deferredTree);
    const written = nextWrite(instance);

    expect(activeFlowsBundle(instance, 'fr', FLOW)).toEqual({ fr: { flows: FR_FLOWS } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('en');
    // A second read before the answer lands asks for nothing more.
    activeFlowsBundle(instance, 'fr', FLOW);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await written;
    // The chain content equals the eager load's: the same answer as the declared tree above.
    expect(flowsResolveOptions(instance, 'fr')).toEqual(SERVER_OPTIONS);
    expect(consoleLabels(instance, 'fr')?.flowLabel).toBe('Deal review');
    expect(consoleLabels(instance, 'fr')?.stepLabel(approval)).toBe('Manager approval');
    expect(consoleLabels(instance, 'fr')?.stepLabel(plainNode)).toBe('Noter');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('a failed fetch writes nothing and is not retried', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetcher = vi.fn(async () => {
      throw new Error('offline');
    });
    setDeclaredFlowsFetcher(fetcher);
    const instance = storeWith(deferredTree);
    const onAdded = vi.fn();
    instance.store.on('added', onAdded);

    activeFlowsBundle(instance, 'fr', FLOW);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    activeFlowsBundle(instance, 'fr', FLOW);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(onAdded).not.toHaveBeenCalled();
    expect(consoleLabels(instance, 'fr')?.flowLabel).toBeUndefined();
  });

  it('a reader that cannot write, or no registered fetcher, fetches nothing', () => {
    const fetcher = vi.fn(async () => EN_FLOWS);
    setDeclaredFlowsFetcher(fetcher);
    expect(activeFlowsBundle(reader({ fr: deferredTree }), 'fr', FLOW)).toEqual({ fr: { flows: FR_FLOWS } });
    expect(fetcher).not.toHaveBeenCalled();

    setDeclaredFlowsFetcher(undefined);
    expect(activeFlowsBundle(storeWith(deferredTree), 'fr', FLOW)).toEqual({ fr: { flows: FR_FLOWS } });
  });
});
