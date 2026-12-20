// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `organization` namespace: the organization management
 * pages' strings.
 *
 * ## What this is
 *
 * Part of the packs' `organization` group, moved out of them into one PARTIAL
 * pack per platform locale table tag — `./<tag>.ts`, each the same shape as
 * `../../locales/<tag>.ts` holding only these keys (`./zh-Hant.ts` generated
 * from `./zh-Hans.ts` by `gen:zh-hant`):
 *
 *   - `organization.tabs.*`, `organization.members.*`,
 *     `organization.invitations.*` (bar `expiresAt`),
 *     `organization.settings.*`, `organization.backToList`,
 *     `organization.notFound`, `organization.notFoundDescription` — one
 *     organization's Members, Invitations and Settings pages and the layout
 *     around them (`/organizations/:slug/*`);
 *   - `organization.accept.*` — the invitation page
 *     (`/accept-invitation/:invitationId`).
 *
 * All of them are read only in app-shell's `console/organizations/manage/`,
 * whose pages render their bodies under app-shell's generic
 * `I18nNamespaceGate`, which waits for {@link useOrganizationNamespace}.
 * Call sites do not change: they still ask `t('organization.…')` of the
 * default `translation` namespace.
 *
 * ## What stayed in the packs, and why
 *
 * The rest of the group is read OUTSIDE those pages, on surfaces no frame
 * waits for, so it stays resident:
 *
 *   - `organization.current.*`, `organization.switcher.*` — the shell's
 *     workspace switcher and current-organization indicator, on every page;
 *   - `organization.roles.*` — `ORG_ROLE_LABELS` in `@object-ui/auth`, read
 *     wherever a role is named, the organizations list included;
 *   - `organization.errors.*`, `organization.viewPlans` — the create dialog
 *     (`console/organizations/CreateWorkspaceDialog.tsx`), which the
 *     organizations list opens on the first-run naming step after sign-up;
 *   - `organization.pendingInvitations.*`, `organization.invitations.expiresAt`
 *     — the organizations list's pending-invitations section.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. These keys were paid on every
 * console page load for pages no first load (sign-in, the shell, home, a
 * record's list or detail) draws. Moved here they are paid by the visitor who
 * opens one, in the language they read.
 *
 * ⛔ A key that a surface outside `console/organizations/manage/` reads
 * belongs in the pack, not here: a key here is only reachable under
 * {@link useOrganizationNamespace}. `PACK_NAMESPACE_FRAMES` in
 * `ui/scripts/check-i18n-call-site-keys.mjs` names the directory, and refuses
 * a call site outside it that reads a key only this namespace defines.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-organization-<tag>`). ⛔ Never collapse the loaders into a
 * template-literal `import()`; the registry's header says why. The runtime —
 * residency, the `en` fallback catalogue, the frame's hook — is
 * `../packNamespace.ts`, the one loader every pack-shaped namespace is built
 * by.
 *
 * ## Which gates read it
 *
 * The same as `../marketplace/`: every i18n gate that reads pack keys reads
 * `./<tag>.ts` beside `../../locales/<tag>.ts` (through `PACK_NAMESPACE_FRAMES`)
 * and refuses a key defined in both; `../../locales/index.ts` (the all-packs
 * door) hands out each language's pack merged with its catalogue here, so
 * every suite that walks `builtInLocales` still walks these keys.
 * `../../__tests__/organization-lazy-namespace.test.ts` holds this module's own
 * shape.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const ORGANIZATION_NAMESPACE = 'organization';

/** The pack groups (and single keys) its catalogues hold. */
export const ORGANIZATION_NAMESPACE_GROUPS: readonly string[] = Object.freeze([
  'organization.backToList',
  'organization.notFound',
  'organization.notFoundDescription',
  'organization.tabs',
  'organization.members',
  'organization.invitations',
  'organization.settings',
  'organization.accept',
]);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const ORGANIZATION_NAMESPACE_PROBE_KEY = 'organization.settings.generalTitle';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const ORGANIZATION_LOADERS: Readonly<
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

const organization = createPackNamespace({
  name: ORGANIZATION_NAMESPACE,
  groups: ORGANIZATION_NAMESPACE_GROUPS,
  probeKey: ORGANIZATION_NAMESPACE_PROBE_KEY,
  loaders: ORGANIZATION_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const ORGANIZATION_LANGUAGE_CODES: readonly string[] = organization.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isOrganizationCatalogueLoaded: (code: string) => boolean = organization.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadOrganizationCatalogue: (code: string) => Promise<PackNamespaceCatalogue> =
  organization.loadCatalogue;

/** What {@link useOrganizationNamespace} answers. */
export type OrganizationNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the organization
 * management pages' strings in its current language, starting the fetch when
 * it cannot. App-shell's `I18nNamespaceGate`, handed this hook's answer by
 * each organization management page, is the frame that waits on it.
 */
export const useOrganizationNamespace: () => OrganizationNamespaceState = organization.useNamespace;
