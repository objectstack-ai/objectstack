// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `setup-access` namespace: the words of Setup's access
 * pages (objectstack#44832), in every console language.
 *
 * ## What this is
 *
 * One group, `setupAccess`, as one PARTIAL pack per platform locale table tag —
 * `./<tag>.ts`, each the same shape as `../../locales/<tag>.ts` holding only
 * this group (`./zh-Hant.ts` generated from `./zh-Hans.ts` by `gen:zh-hant`).
 * One sub-group per surface:
 *
 *   - `setupAccess.positions.*` — the positions list, one position's page, its
 *     permission sets and its dialogs (app-shell's `views/setup/positions/`);
 *   - `setupAccess.members.*` — a position's Members tab and its dialogs
 *     (`views/setup/positions/members/`);
 *   - `setupAccess.upgradeNotices.*` — the upgrade notices page and its
 *     dialogs, and the banner and the row line that lead to it
 *     (`views/setup/upgradeNotices/`);
 *   - `setupAccess.directory.*` — what `views/setup/AccessDirectoryPage.tsx`
 *     says itself;
 *   - `setupAccess.accessOverview.*` — the access overview, its dialogs, and
 *     the list of who a save really affects (`views/setup/accessOverview/`);
 *   - `setupAccess.permissionSets.*` — the permission sets list, one set's
 *     page with its editor and its adjustments, and their dialogs
 *     (`views/setup/permission-sets/`);
 *   - `setupAccess.datasources.*` — the Datasources page and its dialogs
 *     (`views/metadata-admin/datasource/`), and whose rows an imported table
 *     holds (`external/OrganizationScopeChoice.tsx`), which Studio asks too.
 *
 *   - `setupAccess.assignmentRule.*` — the condition of the assignment-rule form
 *     (`views/setup/assignment-rule-form/`);
 *   - `setupAccess.sharingRule.*` — the sharing-rule form and the cells that name
 *     its recipient (`views/setup/sharing-rule-form/`).
 *
 * The pages ask for a word as `c('list.title')`, through the readers in
 * `views/setup/positions/`, which put the sub-group in front of the key.
 *
 * ## Counts
 *
 * A number that a word agrees with is `{{count}}` and its key is an i18next
 * plural family: the base key and one slot per plural category of the
 * catalogue's language (`_one`, `_few`, `_many`, …), so Arabic and Russian say
 * the noun in the right form. ⛔ Never a `{n|one|other}` pair, which has two
 * forms only. A number no word agrees with (after a colon, in parentheses) is
 * `{{n}}` or `{{m}}` and its key is one string; where a language would need
 * agreement for such a sentence, word it so the number stands after a colon.
 *
 * `{{who}}` takes a whole phrase (`remove.whoCount`, `remove.whoUnknown`, …).
 * A language that declines nouns puts it after a colon, in the nominative.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk under a ceiling.
 * No first load draws these pages.
 *
 * ⛔ A key that anything outside Setup's access pages reads belongs in the
 * pack, not here: a key here is only reachable under
 * {@link useSetupAccessNamespace}. `PACK_NAMESPACE_FRAMES` in
 * `ui/scripts/check-i18n-call-site-keys.mjs` names the directory they live in.
 *
 * ## `en` and `zh-Hans` have a subpath of their own
 *
 * A few of these dialogs also open in Studio, which speaks two languages only
 * (objectstack#25922). There they read `./en.ts` and `./zh-Hans.ts` directly,
 * through app-shell's `views/setup/positions/setupAccessWords.tsx`, so
 * the words are written once.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-setup-access-<tag>`). ⛔ Never collapse the loaders into a
 * template-literal `import()`; the registry's header says why. The runtime is
 * `../packNamespace.ts`, the one loader every pack-shaped namespace is built by.
 *
 * ## Which gates read it
 *
 * The same as `../settings-pages/`: every i18n gate that reads pack keys reads
 * `./<tag>.ts` beside `../../locales/<tag>.ts`, and `../../locales/index.ts`
 * hands out each language's pack merged with its catalogue here.
 * `../../__tests__/setup-access-namespace.test.ts` holds this module's own shape.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const SETUP_ACCESS_NAMESPACE = 'setup-access';

/** The pack groups its catalogues hold. */
export const SETUP_ACCESS_NAMESPACE_GROUPS: readonly string[] = Object.freeze([
  'setupAccess',
]);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const SETUP_ACCESS_NAMESPACE_PROBE_KEY = 'setupAccess.positions.list.title';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const SETUP_ACCESS_LOADERS: Readonly<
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

const setupAccess = createPackNamespace({
  name: SETUP_ACCESS_NAMESPACE,
  groups: SETUP_ACCESS_NAMESPACE_GROUPS,
  probeKey: SETUP_ACCESS_NAMESPACE_PROBE_KEY,
  loaders: SETUP_ACCESS_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const SETUP_ACCESS_LANGUAGE_CODES: readonly string[] = setupAccess.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isSetupAccessCatalogueLoaded: (code: string) => boolean = setupAccess.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadSetupAccessCatalogue: (code: string) => Promise<PackNamespaceCatalogue> =
  setupAccess.loadCatalogue;

/** What {@link useSetupAccessNamespace} answers. */
export type SetupAccessNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render Setup's access
 * pages in its current language, starting the fetch when it cannot. App-shell's
 * `SetupAccessFrame` is the frame that waits on it.
 */
export const useSetupAccessNamespace: () => SetupAccessNamespaceState = setupAccess.useNamespace;
