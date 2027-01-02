// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `settings-pages` namespace: the strings of
 * settings pages that no first load draws.
 *
 * ## What this is
 *
 * Whole groups of the packs, moved out of them into one PARTIAL pack per
 * platform locale table tag — `./<tag>.ts`, each the same shape as
 * `../../locales/<tag>.ts` holding only these groups (`./zh-Hant.ts` generated
 * from `./zh-Hans.ts` by `gen:zh-hant`):
 *
 *   - `linkedAccounts.*` — the account app's Linked accounts page
 *     (`console/linked-accounts/LinkedAccountsPage.tsx`);
 *   - `connectorConnections.*` — Setup's Connector connections page
 *     (`views/setup/ConnectorConnectionsPage.tsx`);
 *   - `publicFormsSetup.*` — Setup's Public forms page
 *     (`views/setup/PublicFormsSetupPage.tsx`);
 *   - `mobileApp.*` — the account app's Mobile App page
 *     (`console/mobile-app/MobileAppPage.tsx`);
 *   - `notificationSettings.*` and `slackLink.*` — the account app's
 *     Notification Settings page and its Slack section
 *     (`console/notification-settings/`);
 *   - `slackSetup.*` — Setup's Slack page (`views/setup/SlackSetupPage.tsx`);
 *   - `aiModelStatus.*` — the AI model panel a cloud page draws
 *     (`console/diagnostics/CloudAiModelStatus.tsx`);
 *   - `connectorCredentials.*` — Setup's Connector credentials page
 *     (`views/setup/ConnectorCredentialsPage.tsx`, with
 *     `CredentialValueForm.tsx`) and the credential step after a marketplace
 *     install (`console/marketplace/ConnectorCredentialsStep.tsx`);
 *   - `recycleBin.page.*` — Setup's Recycle bin page
 *     (`views/setup/RecycleBinPage.tsx`). `recycleBin.refusal.*`, why a restore
 *     was refused, stays in the packs: the record lists say it too;
 *   - `cloudConnection.*` — Setup's Cloud Connection panel
 *     (`console/cloud-connection/CloudConnectionPanel.tsx`) and the Connect
 *     button of the Connector connections page.
 *   - `companyOrganization.*` — the Organization section of Setup's Company
 *     Information page
 *     (`apps/console/src/pages/settings/organization/CompanyOrganizationSection.tsx`),
 *     which waits for {@link useSettingsPagesNamespace} itself: the page under
 *     it reads none of these words.
 *   - `usersList.*` — the heading of the Organization role column of Setup's
 *     Users list (`views/organizationRoleColumn.tsx`), which reads it off the
 *     catalogue it loads itself: no `t()` call asks for it.
 *
 * Each other page, that step and that panel renders its body under app-shell's generic `I18nNamespaceGate`,
 * which waits for {@link useSettingsPagesNamespace}. Call sites do not change:
 * they still ask `t('linkedAccounts.…')` of the default `translation`
 * namespace.
 *
 * They share one namespace because each group is small: a namespace apiece
 * would be a loader and eleven chunks of under a kilobyte for every page.
 * `notificationChannels.*` stays in the packs: a field widget reads it too.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. These keys were paid on every
 * console page load for pages no first load draws.
 *
 * ⛔ A key that anything outside these pages reads belongs in the pack,
 * not here: a key here is only reachable under
 * {@link useSettingsPagesNamespace}. `PACK_NAMESPACE_FRAMES` in
 * `ui/scripts/check-i18n-call-site-keys.mjs` names the directories they
 * live in, and refuses a call site outside them that reads a key only this
 * namespace defines. `views/setup/` holds other pages too, which no frame waits
 * for: ⛔ none of them reads a key from here.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-settings-pages-<tag>`). ⛔ Never collapse the loaders into a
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
 * `../../__tests__/settings-pages-namespace.test.ts` holds this module's own
 * shape.
 */
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import {
  createPackNamespace,
  type PackNamespaceCatalogue,
  type PackNamespaceState,
} from '../packNamespace.js';

/** The namespace's name. */
export const SETTINGS_PAGES_NAMESPACE = 'settings-pages';

/** The pack groups its catalogues hold, as dotted paths. */
export const SETTINGS_PAGES_NAMESPACE_GROUPS: readonly string[] = Object.freeze([
  'linkedAccounts',
  'connectorConnections',
  'publicFormsSetup',
  'mobileApp',
  'notificationSettings',
  'slackLink',
  'slackSetup',
  'aiModelStatus',
  'connectorCredentials',
  'recycleBin.page',
  'cloudConnection',
  'companyOrganization',
  'usersList',
]);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const SETTINGS_PAGES_NAMESPACE_PROBE_KEY = 'linkedAccounts.title';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const SETTINGS_PAGES_LOADERS: Readonly<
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

const settingsPages = createPackNamespace({
  name: SETTINGS_PAGES_NAMESPACE,
  groups: SETTINGS_PAGES_NAMESPACE_GROUPS,
  probeKey: SETTINGS_PAGES_NAMESPACE_PROBE_KEY,
  loaders: SETTINGS_PAGES_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const SETTINGS_PAGES_LANGUAGE_CODES: readonly string[] = settingsPages.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isSettingsPagesCatalogueLoaded: (code: string) => boolean = settingsPages.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadSettingsPagesCatalogue: (code: string) => Promise<PackNamespaceCatalogue> =
  settingsPages.loadCatalogue;

/** What {@link useSettingsPagesNamespace} answers. */
export type SettingsPagesNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render these pages'
 * strings in its current language, starting the fetch when it cannot.
 * App-shell's `I18nNamespaceGate`, handed this hook's answer by each page, is
 * the frame that waits on it.
 */
export const useSettingsPagesNamespace: () => SettingsPagesNamespaceState = settingsPages.useNamespace;
