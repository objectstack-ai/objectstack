// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `grid-range` namespace: what a list says of a paste or
 * a clear over its cells (objectstack#45404), and what a column takes when it
 * refuses a pasted text.
 *
 * ## What this is
 *
 * The `grid.range` group, one PARTIAL pack per platform locale table tag —
 * `./<tag>.ts`, each the same shape as `../../locales/<tag>.ts` holding only
 * this group (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`).
 * It was never in the packs: `locales/en.ts` is the console's one EAGER
 * catalogue, under a ceiling of its own
 * (`ui/scripts/check-eager-closure-budget.mjs`), and a list says none of this
 * before a person has pasted.
 *
 * `grid.range.selectedMissing` is the bulk action window's: how many of the
 * selected records are gone after a refused run (objectstack#45728). It is said
 * as rarely, so it is kept out of the eager pack here too; the window fetches
 * the catalogue when it opens. `resultWaiting` and `waitingRecords` are that
 * window's too, for a flow that waits for a timer or an approval
 * (objectstack#48595).
 *
 * Only `@object-ui/plugin-grid` reads it. The grid fetches it once its cells
 * can be selected (`GridRangeStrings` in `objectGridRangeSave.tsx`) and waits
 * for nothing: a sentence asked for before the catalogue has landed, or after
 * its fetch failed, is the grid's own English default, never a raw key.
 *
 * ⛔ A key another surface reads belongs in the pack, not here.
 *
 * Every catalogue is one literal `() => import()`, its own chunk
 * (`apps/console/vite.config.ts` names them `i18n-ns-grid-range-<tag>`). ⛔
 * Never collapse the loaders into a template-literal `import()`; the
 * registry's header says why. The runtime is `../packNamespace.ts`.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const GRID_RANGE_NAMESPACE = 'grid-range';

/** The pack groups its catalogues hold. */
export const GRID_RANGE_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['grid.range']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const GRID_RANGE_NAMESPACE_PROBE_KEY = 'grid.range.nothing';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const GRID_RANGE_LOADERS: Readonly<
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

const gridRange = createPackNamespace({
  name: GRID_RANGE_NAMESPACE,
  groups: GRID_RANGE_NAMESPACE_GROUPS,
  probeKey: GRID_RANGE_NAMESPACE_PROBE_KEY,
  loaders: GRID_RANGE_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const GRID_RANGE_LANGUAGE_CODES: readonly string[] = gridRange.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isGridRangeCatalogueLoaded: (code: string) => boolean = gridRange.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadGridRangeCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = gridRange.loadCatalogue;

/** What {@link useGridRangeNamespace} answers. */
export type GridRangeNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the
 * strings of a range write in its current language, starting the fetch when it
 * cannot.
 */
export const useGridRangeNamespace: () => GridRangeNamespaceState = gridRange.useNamespace;
