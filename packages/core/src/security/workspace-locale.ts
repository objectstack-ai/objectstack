// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47175] The language of a request that names none, where nobody set one in
 * the Localization setting: the app's declared `i18n.defaultLocale`, before the
 * platform's `en-US` placeholder. The order is ruling 6913660232, parameter 3,
 * the one `organization-locale.ts` reads an organization's texts by, so a
 * refusal and a `ctx.text` of one answer speak one language.
 *
 * `resolveLocalizationContext` answers `en-US` both for a language somebody
 * chose and for none, and its answer is cached per organization and user. It
 * marks the second kind here ({@link markLocaleUnset}), and the one assembly of
 * an execution context asks for the app's default only for a marked answer and
 * only when the request names no language ({@link workspaceLocaleOf}). So every
 * door that assembles a context answers alike, with no read added and nothing
 * to hand over, and a request that names a language keeps the ladder it had.
 *
 * The mark is the answer's identity: a copy of an answer carries none and reads
 * the placeholder. It is no field, because `resolveLocalizationContext` is
 * published and its other readers ask for a time zone or a currency.
 */

/**
 * The engine's slot for the kernel's `i18n` service, assigned by
 * `ObjectQLPlugin` and looked up at use, so a service `AppPlugin` registers
 * later in the boot is still found. A wiring seam, named by its `Symbol.for`
 * key on the other side: ⛔ not exported by any package. An empty slot (a host
 * without the plugin) leaves the placeholder.
 */
const I18N_SERVICE_SOURCE_SLOT = Symbol.for('objectstack.objectql.i18nServiceSource');

/** A localization answer whose `locale` nobody chose → the engine it was read through. */
const unsetLocaleAnswers = new WeakMap<object, unknown>();

/** Mark `answer` as holding the placeholder rather than a choice, and return it. */
export function markLocaleUnset<T extends object>(answer: T, ql: unknown): T {
  unsetLocaleAnswers.set(answer, ql);
  return answer;
}

/**
 * The settings service's refusal of a namespace or key nobody REGISTERED —
 * `SETTINGS_UNKNOWN_NAMESPACE` / `SETTINGS_UNKNOWN_KEY`, as `@objectstack/objectql`'s
 * home-localization bridge reads them: a setting nobody could have set. Any
 * other throw leaves it unknown whether somebody did.
 */
export function isUnregisteredSetting(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'SETTINGS_UNKNOWN_NAMESPACE' || code === 'SETTINGS_UNKNOWN_KEY';
}

/** The app's declared default language off the `i18n` service, probed. */
export function appDefaultLocale(i18n: unknown): string | undefined {
  const service = i18n as { getDefaultLocale?: unknown } | null | undefined;
  if (!service || typeof service.getDefaultLocale !== 'function') return undefined;
  try {
    const declared = (service.getDefaultLocale as () => unknown).call(service);
    return (typeof declared === 'string' && declared.trim()) || undefined;
  } catch {
    // Optional on the contract and best-effort at every reader: no answer.
    return undefined;
  }
}

/** The app's default language, through the engine `localization` was read with; `undefined` where its `locale` was chosen. */
function appDefaultOverPlaceholder(localization: object): string | undefined {
  const source = (unsetLocaleAnswers.get(localization) as Record<symbol, unknown> | null | undefined)?.[I18N_SERVICE_SOURCE_SLOT];
  if (typeof source !== 'function') return undefined;
  let i18n: unknown;
  try {
    i18n = (source as () => unknown)();
  } catch {
    // The kernel has no `i18n` service.
    return undefined;
  }
  const declared = appDefaultLocale(i18n);
  // `en` is also what an i18n service answers for an app that declares no
  // default. It is the placeholder's own language, so the placeholder stands.
  return declared === 'en' ? undefined : declared;
}

/**
 * The workspace's language for a request: `localization.locale`, except where
 * nobody chose that one and the request names none either
 * (`requestLocale === undefined`), which reads the app's declared default.
 */
export function workspaceLocaleOf(
  localization: { readonly locale?: string } | undefined,
  requestLocale: string | undefined,
): string | undefined {
  if (!localization) return undefined;
  const declared = requestLocale === undefined ? appDefaultOverPlaceholder(localization) : undefined;
  return declared ?? localization.locale;
}
