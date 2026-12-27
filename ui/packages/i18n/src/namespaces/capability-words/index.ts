// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `capability-words` namespace: what each curated
 * platform capability permits.
 *
 * ## What this is
 *
 * The packs' `capability.description` group, moved out of them into one PARTIAL
 * pack per platform locale table tag — `./<tag>.ts`, each the same shape as
 * `../../locales/<tag>.ts` holding only this group (`./zh-Hant.ts` generated
 * from `./zh-Hans.ts` by `gen:zh-hant`). The rest of `capability.*`
 * (`administratorNotice`, `group`, `label`) is read by position pickers and
 * lists as well, and stays in the packs.
 *
 * One reader asks for it, `capabilityDescriptionOf` in `@object-ui/fields`'
 * `CapabilityMultiSelectField.tsx`, for two surfaces: the permission set
 * editor's system functions tab, which app-shell draws under
 * `I18nNamespaceGate`, and the picker's hover text, which waits for nothing: a
 * description asked for before the catalogue has landed, or after its fetch
 * failed, is the English one the capability registry serves, never a raw key.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. These sentences were paid on
 * every console page load for a tab an administrator opens.
 *
 * ⛔ A key another surface reads belongs in the pack, not here.
 *
 * Every catalogue is one literal `() => import()`, its own chunk
 * (`apps/console/vite.config.ts` names them `i18n-ns-capability-words-<tag>`).
 * ⛔ Never collapse the loaders into a template-literal `import()`; the
 * registry's header says why. The runtime is `../packNamespace.ts`.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const CAPABILITY_WORDS_NAMESPACE = 'capability-words';

/** The pack groups its catalogues hold. */
export const CAPABILITY_WORDS_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['capability.description']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const CAPABILITY_WORDS_NAMESPACE_PROBE_KEY = 'capability.description.manage_users';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const CAPABILITY_WORDS_LOADERS: Readonly<
  Record<PlatformLocaleTag, () => Promise<{ default: PackNamespaceCatalogue }>>
> = Object.freeze({
  en: () => import('./en.js'),
  'zh-Hans': () => import('./zh-Hans.js'),
  'zh-Hant': () => import('./zh-Hant.js'),
  es: () => import('./es.js'),
  ar: () => import('./ar.js'),
  fr: () => import('./fr.js'),
  'pt-BR': () => import('./pt-BR.js'),
  ru: () => import('./ru.js'),
  de: () => import('./de.js'),
  ja: () => import('./ja.js'),
  ko: () => import('./ko.js'),
});

const capabilityWords = createPackNamespace({
  name: CAPABILITY_WORDS_NAMESPACE,
  groups: CAPABILITY_WORDS_NAMESPACE_GROUPS,
  probeKey: CAPABILITY_WORDS_NAMESPACE_PROBE_KEY,
  loaders: CAPABILITY_WORDS_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const CAPABILITY_WORDS_LANGUAGE_CODES: readonly string[] = capabilityWords.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isCapabilityWordsCatalogueLoaded: (code: string) => boolean = capabilityWords.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadCapabilityWordsCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = capabilityWords.loadCatalogue;

/** What {@link useCapabilityWordsNamespace} answers. */
export type CapabilityWordsNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the capability
 * descriptions in its current language, starting the fetch when it cannot.
 */
export const useCapabilityWordsNamespace: () => CapabilityWordsNamespaceState = capabilityWords.useNamespace;
