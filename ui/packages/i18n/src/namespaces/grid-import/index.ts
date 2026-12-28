// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `grid-import` namespace: the import wizard's strings.
 *
 * ## What this is
 *
 * The packs' `grid.import` and `console.identityImport` groups, moved out of
 * them into one PARTIAL pack per platform locale table tag — `./<tag>.ts`, each
 * the same shape as `../../locales/<tag>.ts` holding only these groups
 * (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`). The rest of
 * `grid.*` is read by the grid itself and stays in the packs.
 *
 * Only `@object-ui/plugin-grid`'s import wizard reads `grid.import`
 * (`ImportWizard.tsx` and `importIdentityRowErrors.ts`, whose sentences the
 * wizard draws). The exported `ImportWizard` is the frame: it renders the
 * wizard once {@link useGridImportNamespace} answers `ready`, so every host
 * that opens it is covered. Call sites do not change: they still ask
 * `t('grid.import.…')` of the default `translation` namespace.
 *
 * `console.identityImport` is what importing users adds to that wizard. Its one
 * reader, app-shell's `views/IdentityImportPanels.tsx`, is drawn in the
 * wizard's slots, so inside the same frame. The one label the wizard is handed
 * as a prop is read there too, under this namespace's hook
 * (`IdentityImportUnitLabel`).
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. These keys were paid on every
 * console page load for a dialog a person opens now and then.
 *
 * ⛔ A key another surface reads belongs in the pack, not here: a key here is
 * only reachable under {@link useGridImportNamespace}. `PACK_NAMESPACE_FRAMES`
 * in `ui/scripts/check-i18n-call-site-keys.mjs` names the two source
 * directories, and plugin-grid's `importWizardNamespace.test.tsx` holds the
 * files in them.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-grid-import-<tag>`). ⛔ Never collapse the loaders into a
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
export const GRID_IMPORT_NAMESPACE = 'grid-import';

/** The pack groups its catalogues hold. */
export const GRID_IMPORT_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['grid.import', 'console.identityImport']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const GRID_IMPORT_NAMESPACE_PROBE_KEY = 'grid.import.title';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const GRID_IMPORT_LOADERS: Readonly<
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

const gridImport = createPackNamespace({
  name: GRID_IMPORT_NAMESPACE,
  groups: GRID_IMPORT_NAMESPACE_GROUPS,
  probeKey: GRID_IMPORT_NAMESPACE_PROBE_KEY,
  loaders: GRID_IMPORT_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const GRID_IMPORT_LANGUAGE_CODES: readonly string[] = gridImport.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isGridImportCatalogueLoaded: (code: string) => boolean = gridImport.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadGridImportCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = gridImport.loadCatalogue;

/** What {@link useGridImportNamespace} answers. */
export type GridImportNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the import
 * wizard's strings in its current language, starting the fetch when it cannot.
 */
export const useGridImportNamespace: () => GridImportNamespaceState = gridImport.useNamespace;
