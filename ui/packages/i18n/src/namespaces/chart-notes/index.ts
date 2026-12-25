// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `chart-notes` namespace: what a chart says when it
 * cannot draw all it was given (objectstack#44828).
 *
 * ## What this is
 *
 * One group, `chartNotes`, as one PARTIAL pack per platform locale table tag —
 * `./<tag>.ts`, each the same shape as `../../locales/<tag>.ts` holding only
 * this group (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`).
 * The sentences a chart draws in place of its plot (no row has the field it
 * plots, nothing above zero to size) or under it (rows left out, an axis drawn
 * on another side than its `position` names).
 *
 * Only `@object-ui/plugin-charts` reads it (`chartNotes.tsx`), whose
 * `ChartNote` is the frame: it draws a sentence once
 * {@link useChartNotesNamespace} answers `ready`.
 *
 * ## Holes
 *
 * `{{key}}`, `{{field}}`, `{{fields}}`, `{{axis}}` and their like take metadata
 * keys and field names, which the chart draws as code where the language puts
 * them. They are never declined, so word the sentence around them. `{{count}}`
 * selects an i18next plural slot; `{{total}}` does not, so where a language
 * inflects a noun by number put `{{total}}` after a colon.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. A chart that draws everything
 * it was given needs none of these.
 *
 * ⛔ A key another surface reads belongs in the pack, not here: a key here is
 * only reachable under {@link useChartNotesNamespace}. `PACK_NAMESPACE_FRAMES`
 * in `ui/scripts/check-i18n-call-site-keys.mjs` names the package.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-chart-notes-<tag>`). ⛔ Never collapse the loaders into a
 * template-literal `import()`; the registry's header says why. The runtime and
 * the gates that read these files are the other pack-shaped namespaces': see
 * `../packNamespace.ts` and `../organization/index.ts`.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const CHART_NOTES_NAMESPACE = 'chart-notes';

/** The pack groups its catalogues hold. */
export const CHART_NOTES_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['chartNotes']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const CHART_NOTES_NAMESPACE_PROBE_KEY = 'chartNotes.noType';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const CHART_NOTES_LOADERS: Readonly<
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

const chartNotes = createPackNamespace({
  name: CHART_NOTES_NAMESPACE,
  groups: CHART_NOTES_NAMESPACE_GROUPS,
  probeKey: CHART_NOTES_NAMESPACE_PROBE_KEY,
  loaders: CHART_NOTES_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const CHART_NOTES_LANGUAGE_CODES: readonly string[] = chartNotes.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isChartNotesCatalogueLoaded: (code: string) => boolean = chartNotes.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadChartNotesCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = chartNotes.loadCatalogue;

/** What {@link useChartNotesNamespace} answers. */
export type ChartNotesNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render a chart's notes in
 * its current language, starting the fetch when it cannot.
 */
export const useChartNotesNamespace: () => ChartNotesNamespaceState = chartNotes.useNamespace;
