// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @object-ui/i18n — the `block-words` namespace: what seven blocks that are
 * never on the console's first screen say (objectstack#44828).
 *
 * ## What this is
 *
 * Seven groups as one PARTIAL pack per platform locale table tag —
 * `./<tag>.ts`, each the same shape as `../../locales/<tag>.ts` holding only
 * these groups (`./zh-Hant.ts` generated from `./zh-Hans.ts` by
 * `gen:zh-hant`):
 *
 *   - `chatWords`, read by `@object-ui/plugin-chatbot` (`chatWords.tsx`): the
 *     line under a running turn, a decision on a waiting action, the count of
 *     sources;
 *   - `appPages`, read by `@object-ui/plugin-designer` (`appPageWords.tsx`):
 *     what the create and edit app pages say about a save;
 *   - `embeddableForm`, read by `@object-ui/plugin-form`
 *     (`embeddableFormWords.ts`): what the embeddable form says around its
 *     fields;
 *   - `attachmentVersions`, read by `@object-ui/app-shell`
 *     (`AttachmentVersionDialogs.tsx`): what the attachments panel's version
 *     dialogs say (objectstack#46526);
 *   - `recordReadBasis`, read by `@object-ui/app-shell`
 *     (`RecordReadBasisNote.tsx`): why a record page offers a pending approver
 *     the decision alone (objectstack#46763);
 *   - `navUnknownName`, read by `@object-ui/app-shell` (`navUnknownName.tsx`):
 *     why a menu entry is greyed (objectstack#47788);
 *   - `delegationSaveQuestion`, read by `@object-ui/app-shell`
 *     (`delegationSaveQuestion.tsx`): the question before an approval delegation
 *     is saved with no end date (objectstack#48224).
 *
 * Each of those files is its package's frame: no word is drawn until
 * {@link useBlockWordsNamespace} has the page's language. One namespace and not
 * seven, because each group is a few short lines: a chunk apiece would cost
 * more than it saves.
 *
 * ## Why it is lazy
 *
 * `locales/en.ts` is the console's one EAGER catalogue, and
 * `ui/scripts/check-eager-closure-budget.mjs` holds its chunk,
 * `i18n-locale-en`, under a ceiling of its own. None of the blocks is on
 * the first screen.
 *
 * ⛔ A key another surface reads belongs in the pack, not here: a key here is
 * only reachable under {@link useBlockWordsNamespace}. `PACK_NAMESPACE_FRAMES`
 * in `ui/scripts/check-i18n-call-site-keys.mjs` names the packages.
 *
 * ## Residency
 *
 * Nothing here is resident. Every catalogue is one literal `() => import()` —
 * its own chunk (`apps/console/vite.config.ts` names them
 * `i18n-ns-block-words-<tag>`). ⛔ Never collapse the loaders into a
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
export const BLOCK_WORDS_NAMESPACE = 'block-words';

/** The pack groups its catalogues hold. */
export const BLOCK_WORDS_NAMESPACE_GROUPS: readonly string[] = Object.freeze(['chatWords', 'appPages', 'embeddableForm', 'attachmentVersions', 'recordReadBasis', 'navUnknownName', 'delegationSaveQuestion']);

/**
 * A key every catalogue defines and no pack does: whether an instance can
 * render the namespace in a language is whether it holds this key there.
 */
export const BLOCK_WORDS_NAMESPACE_PROBE_KEY = 'chatWords.responding';

/**
 * The catalogues, each fetched on demand — one literal specifier each, so each
 * one is a chunk of its own. ⛔ Read the header before touching the spelling.
 * Typed on the platform locale table: a tag the table gains without its
 * catalogue here is a compile error.
 */
const BLOCK_WORDS_LOADERS: Readonly<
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

const blockWords = createPackNamespace({
  name: BLOCK_WORDS_NAMESPACE,
  groups: BLOCK_WORDS_NAMESPACE_GROUPS,
  probeKey: BLOCK_WORDS_NAMESPACE_PROBE_KEY,
  loaders: BLOCK_WORDS_LOADERS,
});

/** Every language this namespace ships a catalogue for. */
export const BLOCK_WORDS_LANGUAGE_CODES: readonly string[] = blockWords.languageCodes;

/** Whether the catalogue `code` names is resident (no fetch needed). */
export const isBlockWordsCatalogueLoaded: (code: string) => boolean = blockWords.isCatalogueLoaded;

/** Fetch the catalogue `code` names — memoised; a rejected load is recorded, not memoised. */
export const loadBlockWordsCatalogue: (code: string) => Promise<PackNamespaceCatalogue> = blockWords.loadCatalogue;

/** What {@link useBlockWordsNamespace} answers. */
export type BlockWordsNamespaceState = PackNamespaceState;

/**
 * React hook: whether the page's i18next instance can render the blocks' words in
 * its current language, starting the fetch when it cannot.
 */
export const useBlockWordsNamespace: () => BlockWordsNamespaceState = blockWords.useNamespace;
