// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `list-fields` namespace: what a list says while an
 * administrator creates or edits a field on it (objectstack#45521).
 *
 * ## What this is
 *
 * The `list.newField` and `list.editField` groups, one PARTIAL pack per
 * platform locale table tag — `./<tag>.ts`, each the same shape as
 * `../../locales/<tag>.ts` holding only these groups (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`).
 * It was never in the packs: `locales/en.ts` is the console's one EAGER
 * catalogue, under a ceiling of its own
 * (`ui/scripts/check-eager-closure-budget.mjs`), and only an administrator who
 * may change the object is offered any of this.
 *
 * Only `@object-ui/app-shell` reads it. An object's list page fetches it once
 * its reader may create a field there, and shows the entry when it has
 * answered; the sentences the design mode's save says carry English defaults.
 *
 * ⛔ A key another surface reads belongs in the pack, not here.
 *
 * Every catalogue is one literal `() => import()`, its own chunk
 * (`apps/console/vite.config.ts` names them `i18n-ns-list-fields-<tag>`). ⛔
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
export const LIST_FIELDS_NAMESPACE = 'list-fields';

/** The pack groups its catalogues hold. */
export const LIST_FIELDS_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['list.newField', 'list.editField']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const LIST_FIELDS_NAMESPACE_PROBE_KEY = 'list.newField.entry';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const LIST_FIELDS_LOADERS: Readonly<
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

const listFields = createPackNamespace({
  name: LIST_FIELDS_NAMESPACE,
  groups: LIST_FIELDS_NAMESPACE_GROUPS,
  probeKey: LIST_FIELDS_NAMESPACE_PROBE_KEY,
  loaders: LIST_FIELDS_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const LIST_FIELDS_LANGUAGE_CODES: readonly string[] = listFields.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isListFieldsCatalogueLoaded: (code: string) => boolean = listFields.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadListFieldsCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = listFields.loadCatalogue;

/** What {@link useListFieldsNamespace} answers. */
export type ListFieldsNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the
 * strings of creating a field on a list in its current language, starting the fetch when it
 * cannot.
 */
export const useListFieldsNamespace: () => ListFieldsNamespaceState = listFields.useNamespace;
