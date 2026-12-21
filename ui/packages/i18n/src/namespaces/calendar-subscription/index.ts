// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `calendarSubscription` namespace: the calendar
 * subscription dialog's strings (#39920).
 *
 * ## What this is
 *
 * The `calendarSubscription.*` group, kept out of the language packs in one
 * PARTIAL pack per platform locale table tag — `./<tag>.ts`, each the same
 * shape as `../../locales/<tag>.ts` with only the `calendarSubscription` group
 * in it (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`) —
 * fetched when a calendar view shows its subscribe button and deep-merged
 * into the page's i18next instance. The call sites ask
 * `t('calendarSubscription.…')` of the default `translation` namespace, and the
 * keys are there by the time `CalendarSubscribeButton` and
 * `CalendarSubscribeDialog` (`@object-ui/app-shell`) render past their
 * namespace frame.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, held under a ceiling
 * by `ui/scripts/check-eager-closure-budget.mjs` (`i18n-locale-en`). These
 * strings are paid on a calendar view only, in the language the member reads,
 * and never on every page load. The view-bar button's label
 * (`calendarSubscription.button`) is here too: the button draws once the
 * catalogue is resident. ⛔ A key a surface other than the calendar view's
 * subscribe button and its dialog reads belongs in the packs, not here.
 *
 * ## Residency
 *
 * Nothing here is resident: every catalogue is one literal `() => import()`,
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-calendar-subscription-<tag>`). ⛔ Never collapse the loaders into a
 * template-literal `import()`; the registry's header says why. The runtime is
 * `../packNamespace.ts`, the one loader every pack-shaped namespace is built by.
 *
 * ## Which gates read it
 *
 * The i18n gates under `ui/scripts/` read `./<tag>.ts` beside the packs, and
 * `../../locales/index.ts` (the all-packs door) hands out each language's pack
 * merged with its catalogue here, so the key-parity suites walk these keys.
 * `../../__tests__/calendar-subscription-namespace.test.ts` holds this
 * module's own shape.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** One language's catalogue: a partial pack holding the `calendarSubscription` group. */
export type CalendarSubscriptionCatalogue = PackNamespaceCatalogue;

/** The namespace's name — and the pack group its catalogues hold. */
export const CALENDAR_SUBSCRIPTION_NAMESPACE = 'calendarSubscription';

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const CALENDAR_SUBSCRIPTION_NAMESPACE_PROBE_KEY = 'calendarSubscription.warning';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. Keyed by platform locale table tag and typed on
 * the table: a tag the table gains without its catalogue here is a compile
 * error.
 */
const CALENDAR_SUBSCRIPTION_LOADERS: Readonly<
  Record<PlatformLocaleTag, () => Promise<{ default: CalendarSubscriptionCatalogue }>>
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

const calendarSubscription = createPackNamespace({
  name: CALENDAR_SUBSCRIPTION_NAMESPACE,
  groups: [CALENDAR_SUBSCRIPTION_NAMESPACE],
  probeKey: CALENDAR_SUBSCRIPTION_NAMESPACE_PROBE_KEY,
  loaders: CALENDAR_SUBSCRIPTION_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const CALENDAR_SUBSCRIPTION_LANGUAGE_CODES: readonly string[] = calendarSubscription.languageCodes;

/**
 * The tag of the catalogue that serves `lang` (`zh-CN` → `zh-Hans`, `pt` →
 * `pt-BR`), or `null` when `lang` is served by the `en` fallback.
 */
export const resolveCalendarSubscriptionLanguage: (lang: string | undefined) => string | null = calendarSubscription.resolveLanguage;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isCalendarSubscriptionCatalogueLoaded: (code: string) => boolean = calendarSubscription.isCatalogueLoaded;

/**
 * Fetch the catalogue `code` names and resolve it — memoised; a rejected load
 * is recorded, not memoised.
 */
export const loadCalendarSubscriptionCatalogue: (code: string) => Promise<CalendarSubscriptionCatalogue> = calendarSubscription.loadCatalogue;

/** What {@link useCalendarSubscriptionNamespace} answers. */
export type CalendarSubscriptionNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the
 * `calendarSubscription.*` strings in its current language, starting the fetch when it
 * cannot. `CalendarSubscribeDialog` renders nothing that reads a `calendarSubscription.*` key
 * until this answers `ready`.
 */
export const useCalendarSubscriptionNamespace: () => CalendarSubscriptionNamespaceState = calendarSubscription.useNamespace;
