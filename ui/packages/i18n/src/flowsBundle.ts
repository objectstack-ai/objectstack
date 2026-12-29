/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The app's `flows` translation group, read back out of the i18next resource
 * tree the host already loaded — the ONE reader of that group in the UI.
 *
 * Every surface that names a flow in the reader's language reads it through
 * this module, so none can disagree about where the bundle lives: the
 * console's `FlowRunner` (the paused screen's field copy and option labels,
 * the flow's label, the resume's terminal toasts), the two flow-LAUNCH hosts
 * through `launchConsoleFlow` (objectui#12075), the flow designer's label
 * translations, and the stage-change confirms of the list cell and the record
 * page, which name the flows a move would start (objectstack#35928). It lives
 * here rather than in `@object-ui/app-shell` because the confirms' packages
 * do not depend on the console.
 *
 * The provider's `loadLanguage` hands the app's translation payload to
 * i18next (`transformSpecTranslations` forwards `flows` verbatim under the app
 * namespace), so there is no second loader. When the server declares a
 * fallback chain, the same loader records it beside the tree
 * (objectstack#36809, {@link withDeclaredFlowsFallback}), so a label the
 * active language lacks reads the fallback locale's text, as the server's
 * does. The fallback locales' `flows` groups are fetched on the first
 * {@link activeFlowsBundle} read in that language, not with the bundle
 * (objectstack#39930): a page that names no flow never asks for them.
 */

import { getI18n } from 'react-i18next';
import { platformLocaleTagOf } from '@objectstack/spec/browser-safe';
import type { ResolveOptions, TranslationBundle, TranslationData } from '@objectstack/spec/system';

/** The `flows` group of a spec `TranslationData` — typed by the spec, so the address below is checked against it. */
export type FlowsTranslation = NonNullable<TranslationData['flows']>;

/**
 * The one member of the i18next instance the bundle read needs. Optional,
 * because outside a provider react-i18next hands back a placeholder object
 * that has none — and then there is no bundle, only the authored copy.
 */
export interface TranslationResourceReader {
  getResourceBundle?: (lng: string, ns: string) => unknown;
  /**
   * Writes a deferred fallback locale's `flows` group into the tree once it is
   * fetched ({@link DeclaredFlowsFallback.deferred}). Absent: a deferred
   * locale is never fetched, and its rows stay out of the bundle.
   */
  addResourceBundle?: (lng: string, ns: string, resources: unknown, deep?: boolean, overwrite?: boolean) => unknown;
}

/**
 * The i18next instance react-i18next holds, as the reader the functions below
 * take: for a caller outside a component, which has no hook to read it from.
 * `undefined` when the host initialised none, and then a flow keeps its
 * authored label.
 */
export function activeTranslationResources(): TranslationResourceReader | undefined {
  return getI18n() as TranslationResourceReader | undefined;
}

/**
 * Where a language's resource tree carries the server's declared fallback
 * chain and the fallback locales' `flows` groups (objectstack#36809). The
 * console's loader writes it beside the app namespace when it loads a
 * language ({@link withDeclaredFlowsFallback}); {@link activeFlowsBundle} and
 * {@link flowsResolveOptions} read it. It holds no `flows` member of its own,
 * so the namespace scan below never mistakes it for an app namespace, and no
 * `objects` / `settings` member, so the label readers' scans skip it too.
 */
export const DECLARED_FLOWS_FALLBACK_KEY = '__declaredFlowsFallback';

/** What a language's tree holds under {@link DECLARED_FLOWS_FALLBACK_KEY}. */
export interface DeclaredFlowsFallback {
  /**
   * The active language NEGOTIATED against `GET /i18n/locales` `locales[].code`
   * (`resolveLocaleAmong(language, codes) ?? language`), the tag the server
   * hands the resolvers (`negotiatedTranslationLocale`, `@objectstack/rest`):
   * a `zh-Hans` console on a stack holding `zh-CN` resolves as `zh-CN`.
   * Absent: the active language as it is.
   */
  locale?: string;
  /** `GET /i18n/locales` `fallbackChain`: the locales the server consults after the requested one. */
  fallbackChain: string[];
  /** `GET /i18n/locales` `sourceLocale`: the authored language, the resolvers' `defaultLocale`. */
  defaultLocale?: string;
  /**
   * `GET /i18n/locales` `flowSourceLocales`: the authored language of each flow
   * of {@link flowNames} whose package is written in another one than
   * {@link defaultLocale}, by flow name (objectstack#44225). A flow of
   * {@link flowNames} not named here is written in {@link defaultLocale}; of
   * any other flow the server says nothing.
   */
  flowSourceLocales?: Record<string, string>;
  /**
   * `GET /i18n/locales` `fallbackFlows`: the flows that read the chain, those
   * whose package declares a source language (objectstack#43800). A flow not
   * named here reads the active language, then its authored copy. Absent: the
   * server did not say, and every flow reads the chain.
   */
  flowNames?: string[];
  /** Each fallback locale's `flows` group, keyed by the locale as the chain names it. */
  bundles: Record<string, { flows?: FlowsTranslation }>;
  /**
   * Fallback locales whose `flows` group was not fetched with the bundle
   * (objectstack#39930). The first {@link activeFlowsBundle} read in this
   * language asks the registered fetcher ({@link setDeclaredFlowsFetcher}) for
   * each one not yet in {@link DeclaredFlowsFallback.bundles}, once, and
   * writes the answers into `bundles` with one announced store write, which
   * re-renders every reader subscribed to store writes.
   */
  deferred?: string[];
}

/**
 * Fetches one fallback locale's `flows` group, or `undefined` when it has
 * none. The console registers it beside the deferred entry its loader writes.
 */
export type DeclaredFlowsFetcher = (locale: string) => Promise<FlowsTranslation | undefined>;

let declaredFlowsFetcher: DeclaredFlowsFetcher | undefined;

/** Names the fetcher deferred fallback locales are read through; `undefined` clears it. */
export function setDeclaredFlowsFetcher(fetcher: DeclaredFlowsFetcher | undefined): void {
  declaredFlowsFetcher = fetcher;
}

/**
 * The deferred locales already asked for, per store and language: each is
 * fetched at most once, whatever its answer, as the eager load did.
 */
const askedDeferred = new WeakMap<object, Map<string, Set<string>>>();

/**
 * `resources` (a language's app resource tree) with `fallback` laid beside
 * it under {@link DECLARED_FLOWS_FALLBACK_KEY}, or `resources` itself when
 * the server declares no chain. The one writer of that entry at load; a
 * deferred locale's group is added to its `bundles` later
 * ({@link DeclaredFlowsFallback.deferred}).
 */
export function withDeclaredFlowsFallback(
  resources: Record<string, unknown>,
  fallback: DeclaredFlowsFallback | undefined,
): Record<string, unknown> {
  if (!fallback || fallback.fallbackChain.length === 0) return resources;
  return { ...resources, [DECLARED_FLOWS_FALLBACK_KEY]: fallback };
}

function readTree(i18n: TranslationResourceReader | undefined, language: string): Record<string, unknown> | undefined {
  if (typeof i18n?.getResourceBundle !== 'function') return undefined;
  const tree = i18n.getResourceBundle(language, 'translation');
  return tree && typeof tree === 'object' ? (tree as Record<string, unknown>) : undefined;
}

function readDeclared(tree: Record<string, unknown> | undefined): DeclaredFlowsFallback | undefined {
  const entry = tree?.[DECLARED_FLOWS_FALLBACK_KEY] as Partial<DeclaredFlowsFallback> | undefined;
  if (!entry || typeof entry !== 'object' || !Array.isArray(entry.fallbackChain)) return undefined;
  const fallbackChain = entry.fallbackChain.filter((code): code is string => typeof code === 'string' && code.length > 0);
  if (fallbackChain.length === 0) return undefined;
  return {
    locale: typeof entry.locale === 'string' && entry.locale ? entry.locale : undefined,
    fallbackChain,
    defaultLocale: typeof entry.defaultLocale === 'string' && entry.defaultLocale ? entry.defaultLocale : undefined,
    flowNames: Array.isArray(entry.flowNames)
      ? entry.flowNames.filter((name): name is string => typeof name === 'string' && name.length > 0)
      : undefined,
    flowSourceLocales:
      entry.flowSourceLocales && typeof entry.flowSourceLocales === 'object' ? entry.flowSourceLocales : undefined,
    bundles: entry.bundles && typeof entry.bundles === 'object' ? entry.bundles : {},
    deferred: Array.isArray(entry.deferred)
      ? entry.deferred.filter((code): code is string => typeof code === 'string' && code.length > 0)
      : undefined,
  };
}

/**
 * Starts the fetch of each of `deferred` ({@link DeclaredFlowsFallback.deferred},
 * the ones not yet in `bundles`) `language` has not asked for yet.
 * Never writes synchronously: the answers land in one announced
 * `addResourceBundle` after the last fetch settles, and only when one of them
 * carries a `flows` group.
 */
function fetchDeferredFlows(i18n: TranslationResourceReader, language: string, deferred: readonly string[]): void {
  const fetcher = declaredFlowsFetcher;
  if (!fetcher || typeof i18n.addResourceBundle !== 'function') return;
  let byLanguage = askedDeferred.get(i18n);
  if (!byLanguage) askedDeferred.set(i18n, (byLanguage = new Map()));
  let asked = byLanguage.get(language);
  if (!asked) byLanguage.set(language, (asked = new Set()));
  const pending = deferred.filter((code) => !asked.has(code));
  if (pending.length === 0) return;
  for (const code of pending) asked.add(code);
  void Promise.all(
    pending.map(async (code): Promise<[string, FlowsTranslation] | undefined> => {
      try {
        const flows = await fetcher(code);
        return flows && typeof flows === 'object' ? [code, flows] : undefined;
      } catch (err) {
        console.warn(`[i18n] Failed to load fallback translations for '${code}':`, err);
        return undefined;
      }
    }),
  ).then((answers) => {
    const bundles: DeclaredFlowsFallback['bundles'] = {};
    for (const answer of answers) if (answer) bundles[answer[0]] = { flows: answer[1] };
    if (Object.keys(bundles).length === 0) return;
    i18n.addResourceBundle?.(language, 'translation', { [DECLARED_FLOWS_FALLBACK_KEY]: { bundles } }, true, true);
  });
}

/** One locale, case-insensitively, or two spellings of one platform table language (objectstack#39867). */
const sameTag = (a: string, b: string) => {
  const tag = platformLocaleTagOf(a);
  return a.toLowerCase() === b.toLowerCase() || (tag !== undefined && tag === platformLocaleTagOf(b));
};
const baseLanguage = (code: string) => code.split('-')[0].toLowerCase();

/** The language `flowName`'s own text is written in: its package's, else the deployment's (objectstack#44225). */
function authoredLocaleOf(declared: DeclaredFlowsFallback, flowName: string | undefined): string | undefined {
  const own: unknown = flowName ? declared.flowSourceLocales?.[flowName] : undefined;
  return typeof own === 'string' && own ? own : declared.defaultLocale;
}

/**
 * The spec `ResolveOptions` the flow-label readers hand the resolvers for
 * `flowName` in `language`: `{ locale: language }`, plus the server's declared
 * `fallbackChain` and `defaultLocale` when the loaded tree carries them, with
 * `locale` the language as the server negotiated it against its own locales
 * ({@link DeclaredFlowsFallback.locale}). The server's metadata translations
 * pass the same three (`metaTranslateOptions`, `@objectstack/rest`), so the
 * console and the server walk the same locales, and an alias of the authored
 * locale (`zh-Hans` for `zh-CN`) walks no chain on either side. With no
 * declared chain the answer is `{ locale: language }`: the requested locale,
 * then the authored copy.
 *
 * Name the flow whose text is read: `defaultLocale` is then the language its
 * own package is written in (objectstack#44225). Without a name it is the
 * deployment's, which is wrong for a flow of a package written in another.
 */
export function flowsResolveOptions(
  i18n: TranslationResourceReader | undefined,
  language: string,
  flowName?: string,
): ResolveOptions {
  const declared = readDeclared(readTree(i18n, language));
  return declared ? declaredResolveOptions(declared, language, flowName) : { locale: language };
}

function declaredResolveOptions(declared: DeclaredFlowsFallback, language: string, flowName?: string): ResolveOptions {
  const authored = authoredLocaleOf(declared, flowName);
  return {
    locale: declared.locale ?? language,
    fallbackChain: declared.fallbackChain,
    ...(authored ? { defaultLocale: authored } : {}),
  };
}

/**
 * The locales a lookup with `options` consults, in order — the walk the spec
 * resolvers run (`localeChain`, `packages/spec/src/system/locale-chain.ts`,
 * not exported): the requested locale, then the declared `fallbackChain`,
 * duplicates dropped. A reader of the authored language (`defaultLocale`) walks
 * no chain, and a reader of the same base
 * language in another script or region (`zh-TW` for `zh-CN`) walks only its
 * entries of that language: the authored text comes before another language's
 * (objectstack#43803). For the keys no spec resolver reads (a step's `nodes` /
 * `screens` label, a screen field's copy) and for the loader, which fetches no
 * bundle the walk leaves out; `flowLabels-fallback-chain-36809.test.ts` pins it
 * equal to the resolvers'.
 */
export function flowsLocaleChain(options: ResolveOptions): string[] {
  const locale = options.locale ?? 'en';
  const authored = options.defaultLocale || undefined;
  let fallbacks = options.fallbackChain ?? [];
  if (authored && sameTag(locale, authored)) fallbacks = [];
  else if (authored && baseLanguage(locale) === baseLanguage(authored)) {
    fallbacks = fallbacks.filter((code) => baseLanguage(code) === baseLanguage(locale));
  }
  return [...new Set([locale, ...fallbacks])];
}

/**
 * The `flows` groups that translate `flowName` for `language`, as a spec
 * `TranslationBundle`, or `undefined` when none does.
 *
 * The active language's row comes from the app namespace at the top of its
 * resource tree (`app` for a spec payload, whatever the payload named for an
 * already-namespaced one): the first namespace whose `flows` group addresses
 * this flow, keyed by the language as the server negotiated it when the loader
 * recorded one ({@link DeclaredFlowsFallback.locale}), else by `language`.
 * When the server declares a fallback chain (`GET /i18n/locales`
 * `fallbackChain`, objectstack#36809), each fallback locale whose `flows`
 * group addresses this flow adds its own row, keyed by the locale as the
 * chain names it, out of the entry the console's loader laid beside the tree
 * ({@link DECLARED_FLOWS_FALLBACK_KEY}). A fallback locale the loader
 * deferred ({@link DeclaredFlowsFallback.deferred}) is fetched on the first
 * read in `language` of a flow whose walk consults it, and adds its row once
 * its group lands; until then the answer holds the rows the tree already
 * carries. A flow the server left out of
 * `fallbackFlows` ({@link DeclaredFlowsFallback.flowNames}) adds no fallback
 * row: nobody said which language its authored copy is in (objectstack#43800).
 *
 * Ask the resolvers with {@link flowsResolveOptions} for the same flow: a string the active
 * language does not carry then reads the declared fallback locale's text,
 * and the authored copy only after the whole chain, as on the server. With no
 * declared chain the bundle holds the active language alone and the options
 * are `{ locale: language }`: requested locale, then the authored copy.
 */
export function activeFlowsBundle(
  i18n: TranslationResourceReader | undefined,
  language: string,
  flowName: string,
): TranslationBundle | undefined {
  if (!flowName) return undefined;
  const tree = readTree(i18n, language);
  if (!tree) return undefined;
  const bundle: TranslationBundle = {};
  const declared = readDeclared(tree);
  const readsChain = !declared?.flowNames || declared.flowNames.includes(flowName);
  // The deferred fallback groups arrive by a later store write; this read
  // answers from what the tree holds now (objectstack#39930).
  if (readsChain && declared?.deferred?.length && i18n) {
    // Only what this flow's readers walk: a flow written in the reader's
    // language never costs a page the fallback bundle (objectstack#44225).
    const walked = flowsLocaleChain(declaredResolveOptions(declared, language, flowName));
    fetchDeferredFlows(i18n, language, declared.deferred.filter((code) => walked.includes(code) && !declared.bundles[code]));
  }
  // The active row is keyed by the tag the resolvers are asked for
  // (`flowsResolveOptions`): the negotiated one when the server declared a chain.
  const active = declared?.locale ?? language;
  for (const [key, namespace] of Object.entries(tree)) {
    if (key === DECLARED_FLOWS_FALLBACK_KEY) continue;
    const flows = (namespace as { flows?: unknown } | null)?.flows;
    if (flows && typeof flows === 'object' && (flows as Record<string, unknown>)[flowName]) {
      bundle[active] = { flows: flows as FlowsTranslation };
      break;
    }
  }
  for (const code of readsChain ? (declared?.fallbackChain ?? []) : []) {
    if (sameTag(code, active) || bundle[code]) continue;
    const flows = declared?.bundles[code]?.flows;
    if (flows && typeof flows === 'object' && flows[flowName]) bundle[code] = { flows };
  }
  return Object.keys(bundle).length > 0 ? bundle : undefined;
}
