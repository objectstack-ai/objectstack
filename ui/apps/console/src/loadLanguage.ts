/**
 * Load application-specific translations for a given language from the API.
 *
 * The @objectstack/spec REST API (`/api/v1/i18n/translations/:locale`) wraps
 * its response in the standard envelope: `{ data: { locale, translations } }`.
 * We extract `data.translations` when present, and fall back to the raw JSON
 * for mock / local-dev environments that may return flat translation objects.
 *
 * The actual TranslationData → flat namespace transform lives in
 * `@object-ui/i18n` (`transformSpecTranslations`) so that downstream forks
 * stay in lock-step with new spec scopes (e.g. `_views`, `_actions`, …)
 * without having to maintain their own copy of the transform.
 *
 * The read waits for this page load's session answer and is made only when
 * signed in, with the session's credentials (objectui#12034, see
 * `./i18nSession.ts`). Signed out, it requests nothing and answers `{}`, so the
 * sign-in page renders from the built-in packs.
 *
 * ## The server's declared fallback chain rides along (objectstack#36809)
 *
 * The server resolves translated metadata through the deployment's declared
 * fallback chain: the requested locale, then each fallback, then the authored
 * text. `GET /api/v1/i18n/locales` names that chain (`fallbackChain`), the
 * authored language (`sourceLocale`) and the locales the server holds
 * (`locales[].code`). The loader reads them beside the bundle and first
 * negotiates `lang` against those codes, as the server negotiates a request's
 * tag before it resolves (`resolveLocaleAmong(lang, codes) ?? lang`;
 * `negotiatedTranslationLocale` in `@objectstack/rest`): a `zh-Hans` or `zh`
 * console on a stack holding `zh-CN` is the `zh-CN` request. Unless that
 * negotiated language is the authored one (the server walks no chain then; for
 * the same language in another script or region it leaves the other languages
 * out of it, objectstack#43803; and a flow whose package is written in another
 * language is named with it in `flowSourceLocales`, objectstack#44225),
 * it lays the chain beside the app namespace (`withDeclaredFlowsFallback`,
 * `@object-ui/i18n`), where the flow-label readers find it, so a flow label
 * `lang` does not carry reads the fallback locale's text, as the server's own
 * reads do. A server that declares no chain costs nothing more: the locale
 * list is the page load's one shared read (`./localesRead.ts`, cloud#4964),
 * the one `loadLocales` makes for the globe menu, and the answer is exactly
 * what it was. Either extra read failing degrades to that same answer.
 *
 * The authored language itself is laid beside the bundle too
 * (`withSourceLanguage`, objectstack#46634): for its readers, the label lookups
 * take a changed label off the served definition, not off the bundle.
 *
 * The fallback locales' bundles are NOT fetched here (objectstack#39930): the
 * chain names them as deferred, and the first flow-label read in `lang`
 * fetches each one through `fetchFallbackFlows`, once, keeping its `flows`
 * group. A page that names no flow never asks for them.
 */
import {
  flowsLocaleChain,
  isSpecTranslationData,
  setDeclaredFlowsFetcher,
  transformSpecTranslations,
  withDeclaredFlowsFallback,
  withSourceLanguage,
  type DeclaredFlowsFallback,
  type FlowsTranslation,
} from '@object-ui/i18n';
import { platformLocaleTagOf, resolveLocaleAmong } from '@objectstack/spec/browser-safe';
import { i18nFetch, whenSessionAnswered } from './i18nSession';
import { readLocales } from './localesRead';

const serverUrl = () => import.meta.env.VITE_SERVER_URL || '';

/** `data.translations` out of the spec envelope, else the raw JSON (a mock or local-dev server). */
async function fetchTranslations(lang: string): Promise<Record<string, unknown> | null> {
  const res = await i18nFetch(`${serverUrl()}/api/v1/i18n/translations/${lang}`);
  if (!res.ok) {
    console.warn(`[i18n] Failed to load translations for '${lang}': HTTP ${res.status}`);
    return null;
  }
  const json = await res.json();
  if (json?.data?.translations && typeof json.data.translations === 'object') {
    return json.data.translations as Record<string, unknown>;
  }
  return json;
}

interface DeclaredChain {
  /** Empty when the server declares no chain. */
  fallbackChain: string[];
  /** The flows that read the chain; absent when the server did not say (objectstack#43800). */
  fallbackFlows?: string[];
  sourceLocale?: string;
  /** The flows of `fallbackFlows` whose package is written in another language than `sourceLocale`, with that language (objectstack#44225). */
  flowSourceLocales?: Record<string, string>;
  /** `locales[].code`: what the server negotiates a request's tag against. */
  codes: string[];
}

/**
 * The declared chain, authored language and held locales off
 * `GET /api/v1/i18n/locales`, or `null` when the read fails.
 */
async function fetchDeclaredChain(): Promise<DeclaredChain | null> {
  try {
    // The page load's one `/i18n/locales` read, shared with `loadLocales`
    // (`./localesRead.ts`, cloud#4964).
    const answer = await readLocales();
    if (!answer.ok) return null;
    const json = answer.body as { data?: unknown } | null;
    const body = (json?.data && typeof json.data === 'object' ? json.data : json) as {
      fallbackChain?: unknown;
      fallbackFlows?: unknown;
      sourceLocale?: unknown;
      flowSourceLocales?: unknown;
      locales?: unknown;
    } | null;
    const chain: unknown[] = Array.isArray(body?.fallbackChain) ? body.fallbackChain : [];
    const fallbackChain = chain.filter((code): code is string => typeof code === 'string' && code.length > 0);
    const fallbackFlows = Array.isArray(body?.fallbackFlows)
      ? body.fallbackFlows.filter((name): name is string => typeof name === 'string')
      : undefined;
    const sourceLocale = typeof body?.sourceLocale === 'string' && body.sourceLocale ? body.sourceLocale : undefined;
    const flowSources = body?.flowSourceLocales && typeof body.flowSourceLocales === 'object' ? body.flowSourceLocales : {};
    const flowSourceLocales = Object.fromEntries(
      Object.entries(flowSources).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1]),
    );
    const descriptors: unknown[] = Array.isArray(body?.locales) ? body.locales : [];
    const codes = descriptors
      .map((d) => (d && typeof d === 'object' ? (d as { code?: unknown }).code : undefined))
      .filter((code): code is string => typeof code === 'string' && code.length > 0);
    return { fallbackChain, fallbackFlows, sourceLocale, flowSourceLocales, codes };
  } catch {
    return null;
  }
}

/**
 * One locale, case-insensitively — and, #39867, two spellings of one platform
 * table language are one locale: the server lists `zh-Hans` while the stack may
 * declare `sourceLocale: 'zh-CN'`, the same rule the server's resolvers apply.
 */
const sameTag = (a: string, b: string) => {
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const tag = platformLocaleTagOf(a);
  return tag !== undefined && tag === platformLocaleTagOf(b);
};

/** One fallback locale's `flows` group, fetched when a flow label is first read. */
async function fetchFallbackFlows(code: string): Promise<FlowsTranslation | undefined> {
  const translations = await fetchTranslations(code);
  const flows = translations?.flows;
  return flows && typeof flows === 'object' ? (flows as FlowsTranslation) : undefined;
}

/**
 * The declared chain to lay beside `lang`'s bundle, its fallback locales
 * deferred to the first flow-label read, or `undefined` when there is nothing
 * to lay: no declared chain, or `lang`, negotiated against the server's
 * locales, is the authored language (the resolvers walk no chain for it) and
 * no flow is written in another one the reader walks the chain for.
 */
function declaredFlowsFallback(lang: string, declared: DeclaredChain | null): DeclaredFlowsFallback | undefined {
  if (!declared || declared.fallbackChain.length === 0) return undefined;
  const locale = resolveLocaleAmong(lang, declared.codes) ?? lang;
  // Only the locales the readers walk: a `zh-TW` console on a `zh-CN`-authored
  // stack reads the authored text before `en`, so it never fetches `en` (#43803).
  // One walk for each language a flow is written in (objectstack#44225).
  const flowSources = declared.flowSourceLocales ?? {};
  const walked = [declared.sourceLocale, ...Object.values(flowSources)].flatMap((defaultLocale) =>
    flowsLocaleChain({ locale, fallbackChain: declared.fallbackChain, defaultLocale }),
  );
  const deferred = [...new Set(walked)].filter((code) => !sameTag(code, locale));
  if (deferred.length === 0 && declared.sourceLocale && sameTag(locale, declared.sourceLocale)) return undefined;
  if (deferred.length > 0) setDeclaredFlowsFetcher(fetchFallbackFlows);
  return {
    locale,
    fallbackChain: declared.fallbackChain,
    ...(declared.sourceLocale ? { defaultLocale: declared.sourceLocale } : {}),
    ...(Object.keys(flowSources).length > 0 ? { flowSourceLocales: flowSources } : {}),
    ...(declared.fallbackFlows ? { flowNames: declared.fallbackFlows } : {}),
    bundles: {},
    ...(deferred.length > 0 ? { deferred } : {}),
  };
}

export async function loadLanguage(lang: string): Promise<Record<string, unknown>> {
  if (!(await whenSessionAnswered())) return {};
  try {
    const [translations, declared] = await Promise.all([fetchTranslations(lang), fetchDeclaredChain()]);
    if (!translations) return {};
    if (!isSpecTranslationData(translations)) return translations;
    return withSourceLanguage(
      withDeclaredFlowsFallback(
        transformSpecTranslations(translations),
        declaredFlowsFallback(lang, declared),
      ),
      declared?.sourceLocale,
    );
  } catch (err) {
    console.warn(`[i18n] Failed to load translations for '${lang}':`, err);
    return {};
  }
}
