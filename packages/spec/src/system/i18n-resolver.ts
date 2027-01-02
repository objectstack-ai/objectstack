// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * I18n Resolver
 *
 * Convention-based label lookup helpers for views and actions.
 *
 * Developers author plain English `label`s in metadata
 * (`*.view.ts`, `*.actions.ts`); these helpers translate at render time using
 * the standardized keys:
 *
 *   objects.<object>._views.<view_key>.label
 *   objects.<object>._views.<view_key>.description
 *   objects.<object>._actions.<action_name>.label
 *   objects.<object>._actions.<action_name>.description
 *   objects.<object>._actions.<action_name>.confirmText
 *   objects.<object>._actions.<action_name>.successMessage
 *   objects.<object>._actions.<action_name>.disabledReason
 *   objects.<object>._actions.<action_name>.submitText
 *   objects.<object>._actions.<action_name>.cancelText
 *   objects.<object>._actions.<action_name>.outcomeMessages.<outcome>
 *   objects.<object>._actions.<action_name>.notices.<notice_name>.title / .body
 *   objects.<object>._actions.<action_name>.params.<param_name>.label
 *   objects.<object>._actions.<action_name>.params.<param_name>.helpText
 *   objects.<object>._actions.<action_name>.params.<param_name>.placeholder
 *   objects.<object>._actions.<action_name>.params.<param_name>.options.<value>
 *   objects.<object>._tabs.<tab_name>.label
 *   objects.<object>._relatedLists.<list>.label
 *   objects.<object>._sections.<section_name>.label
 *   objects.<object>._sections.<section_name>.description
 *   objects.<object>._sections.<section_name>.fields.<field>.label
 *   objects.<object>._sections.<section_name>.fields.<field>.placeholder
 *   objects.<object>._sections.<section_name>.fields.<field>.helpText
 *
 * `<list>` is the literal `list` of an object-form `relatedLists` entry on that
 * object (`object.field` is one key), see `translateObject`.
 *
 * `<section_name>` is a form section's own `name` — the served form view's
 * `config.sections[]`, see {@link translateView}. A section authored without a
 * `name` has no key and keeps its authored text, its entries' copy included.
 * `<field>` is a section entry's own `field` — the override copy one entry of
 * that section authors over the object field it renders.
 *
 * `<view_key>` is the BARE authoring key (`listViews.<key>`, or the default
 * list/form key) — never the `<object>.<key>` identity the registry assigns a
 * served view document. `resolveViewLabel` derives the bare key from that
 * identity, so the same bundle serves both hand-built and served views (#4854),
 * and `translateObject` reads the same keys for the views an object document
 * embeds in its `listViews`, by their record key.
 *
 * An action's copy lives at ONE address, chosen by the action's own
 * `objectName` — never by the object a caller renders it under. A bound action
 * reads only its `objects.<object>._actions.<action_name>` keys above. An
 * object-less action (no `objectName`) reads only:
 *
 *   globalActions.<action_name>.label / .description / .confirmText /
 *     .successMessage / .disabledReason / .submitText / .cancelText /
 *     .outcomeMessages.<outcome> / .notices.<notice_name>.title / .body /
 *     .params.<param_name>.* / .resultDialog.* /
 *     .preflight.fields.<path> / .preflight.columns.<path>.<column_path>
 *
 * That is the declaration `TranslationDataSchema.globalActions` makes: global
 * translations are for object-less actions. A `globalActions` entry that names
 * a bound action is never read, and `os validate` refuses it with the
 * object-scoped key to write instead. See {@link actionTranslationNode}.
 *
 * Lookup order: requested locale → each entry of `fallbackChain` → literal
 * `label` from the metadata — except that a request for the language the
 * labels are authored in (`ResolveOptions.defaultLocale`: the deployment's
 * `sourceLocale`, else its `defaultLocale`) never walks the chain: the
 * authored label IS that locale's text (#15711, #33634), so it answers right
 * after the requested locale's own bundle. A request for the same base language
 * in another script or region (`zh-TW` for `zh-CN`) walks only the chain's
 * entries of that language, so another language's text never answers before the
 * authored label (#43803). See `locale-chain.ts`. Helpers never throw — they always return at minimum the
 * metadata literal so unconfigured languages gracefully degrade.
 *
 * ## The OTHER half of `I18nLabel`, and where it lives
 *
 * This file resolves form **1** of {@link I18nLabelSchema} — a plain-string
 * label whose translations live in a bundle, addressed by the conventions
 * above. Form **2**, the inline locale map (`{ en: 'Owner', 'zh-CN': '负责人' }`)
 * the author writes into the metadata document itself, is resolved by
 * `ui/i18n-label-resolver.ts`'s `resolveI18nLabel` (#6765, #6761 ruling B) —
 * the shared seat for that rule, kept in lockstep with objectui's
 * `pickLocalized` by an executed parity table.
 *
 * They compose, inline map first: objectui's own call sites read
 * `translateLabel(pickLocalized(label, language), language)`, i.e. collapse the
 * map to a string, then look that string up in the bundle. A caller holding an
 * `I18nLabel` that may be either form wants `resolveI18nLabel` before anything
 * here.
 */

import { mapFlowNodeList } from '../conversions/walk.js';
import { flowScreenFieldOptionKey } from '../automation/flow-screen-option-key.js';
// The slot positions come through their zod-free twin (pinned equal to
// `pageComponentSlotPositions()` by test), which keeps this whole module
// zod-free: `./browser-safe` serves its locale and flow helpers (#40029).
import { DATASET_MEMBER_DESCRIPTION_MAX_LENGTH } from '../ui/dataset-member-description-limit.js';
import { datasetSynonymHolder } from '../ui/dataset-term.js';
import { PAGE_COMPONENT_SLOT_POSITIONS } from '../ui/page-component-slot-positions.js';
import { templateSlotSource } from '../automation/flow-text-slot-template.js';
import { localeChain } from './locale-chain.js';
import { PLATFORM_LOCALE_TAGS, platformLocaleTagOf } from './platform-locales.js';
import { mergeNavKeywords } from './i18n-nav-keywords.js';
import { overlayActionNotices, type ActionNoticeLike } from './i18n-action-notices.js';
import { SYSTEM_FIELD_DESCRIPTIONS } from './system-field-descriptions.js';

import type {
  PlatformTranslationBundle,
  TranslationBundle,
  TranslationData,
} from './translation.zod';

/**
 * Minimal view shape consumed by `resolveViewLabel`.
 *
 * Covers BOTH shapes that reach the resolver (#4854):
 *
 *   1. a hand-constructed view (`{ name, label, objectName }`) — the shape
 *      callers assemble when they already know the object;
 *   2. the **served view document**, which is what
 *      `GET /api/v1/meta/view?object=…` actually returns. That document is the
 *      `ExpandedViewItem` produced by `expandViewContainer`
 *      (`ui/view.zod.ts`) and registered verbatim by the ObjectQL engine
 *      (`engine.ts` boot loop) — it binds its object at top-level `object` and
 *      namespaces `name` to `<object>.<viewKey>`.
 */
export interface ViewLike {
  /**
   * View identity. The served document namespaces this to `<object>.<viewKey>`
   * (`crm_account.account_gallery`); translations key on the bare `<viewKey>`,
   * so the object prefix is stripped before lookup — see
   * {@link viewTranslationKey}.
   */
  name: string;
  label?: string;
  description?: string;
  /** Object the view is bound to. Required for translation lookup. */
  objectName?: string;
  /**
   * The bound object as the SERVED document spells it. `expandViewContainer`
   * stamps `object` (never `objectName`) onto every expanded ViewItem, so this
   * — not `objectName` — is the field a real `/meta/view` response carries.
   */
  object?: string;
  /** Some view definitions name the bound object via `data.object`. */
  data?: { object?: string };
  /**
   * Served ViewItems nest the authored view config here, which carries its own
   * `data.object` for views that retarget another object. Read only as a last
   * resort — a default `form` config carries no `data` at all, which is why
   * top-level `object` is the load-bearing field.
   *
   * It is also where a list view's `bulkActionDefs[]` live — `ViewItemSchema`
   * puts the whole `ListViewSchema` under `config`, and `expandViewContainer`
   * does the same for a container-authored view, so `config.bulkActionDefs` is
   * the ONE address a served def has. See {@link translateView}.
   *
   * A served FORM view's `sections[]` live here too, for the same reason:
   * `ViewItemSchema`'s form arm puts the whole `FormViewSchema` under
   * `config`, so `config.sections` is where a section's heading is served.
   */
  config?: { data?: { object?: string }; bulkActionDefs?: unknown; [key: string]: unknown };
}

/**
 * Minimal form-section shape consumed by {@link translateView} —
 * `FormSectionSchema` (`ui/view.zod.ts`) narrowed to what the overlay reads.
 * `label` stays `unknown` because the schema declares it an `I18nLabel`: a
 * plain string or an inline locale map, both of them authored text.
 */
interface FormSectionLike {
  /** `FormSectionSchema.name` — the `_sections` key. */
  name?: unknown;
  label?: unknown;
  description?: unknown;
  /** `FormSectionSchema.fields` — a bare field name, or an entry object. */
  fields?: unknown;
  [key: string]: unknown;
}

/**
 * Minimal form-section entry shape consumed by {@link translateView} —
 * `FormFieldSchema` (`ui/view.zod.ts`) narrowed to the override copy the
 * overlay reads. The three are `I18nLabel`s, so they stay `unknown`.
 */
interface FormSectionEntryLike {
  /** `FormFieldSchema.field` — the `_sections.<section>.fields` key. */
  field?: unknown;
  label?: unknown;
  placeholder?: unknown;
  helpText?: unknown;
  [key: string]: unknown;
}

/** The override copy a section entry carries, each one keyed by its own name. */
type FormSectionEntryAttr = 'label' | 'placeholder' | 'helpText';

/**
 * Minimal bulk-action-def shape consumed by {@link translateView} —
 * `BulkActionDefSchema` (`ui/bulk-action.zod.ts`) narrowed to the copy this
 * resolver overlays.
 */
export interface BulkActionDefLike {
  /** `BulkActionDefSchema.name` — the `bulkActions` key. */
  name?: string;
  label?: string;
  /**
   * A `template` slot (#24798): the bare string, or the parsed
   * `{ dialect: 'template', source }` envelope a served view carries.
   */
  confirmText?: string | { dialect: 'template'; source: string };
  confirmLabel?: string;
  params?: Array<BulkActionParamLike>;
  [key: string]: unknown;
}

/** Minimal bulk-action param shape consumed by {@link translateView}. */
export interface BulkActionParamLike {
  /** `BulkActionParamSchema.name` — the `params` key. */
  name?: string;
  label?: string;
  /** A bulk param spells its hint `help`; an ACTION param spells it `helpText`. */
  help?: string;
  placeholder?: string;
  [key: string]: unknown;
}

/** Minimal action shape consumed by the action resolvers. */
export interface ActionLike {
  name: string;
  label?: string;
  /**
   * `ActionSchema.description` — the explanatory line under the title in the
   * action's param dialog. A `template` slot (#27948) like `confirmText`: the
   * bare string, or the parsed envelope a served action carries; a
   * translation replaces either with the bundle's sentence.
   */
  description?: string | { dialect: 'template'; source: string };
  /**
   * `template` slots (#24814): the bare string, or the parsed
   * `{ dialect: 'template', source }` envelope a served action carries. A
   * translation replaces either with the bundle's sentence, a string; with no
   * translation the authored value is answered as it is.
   */
  confirmText?: string | { dialect: 'template'; source: string };
  successMessage?: string | { dialect: 'template'; source: string };
  /**
   * `ActionSchema.disabledReason` (#26619) — the display-only reason a greyed
   * action shows. Narrowed to `string` for the same reason `label` is.
   */
  disabledReason?: string;
  /**
   * `ActionSchema.submitText` (#27944) — the param dialog's submit button
   * label. Narrowed to `string` for the same reason `label` is.
   */
  submitText?: string;
  /**
   * `ActionSchema.cancelText` (#28519) — the dismiss button label of the
   * action's confirm or param dialog. Narrowed to `string` for the same reason
   * `label` is.
   */
  cancelText?: string;
  /**
   * `ActionSchema.outcomeMessages` — success copy per handler `outcome`, each
   * entry a `template` slot like `successMessage` (#27948).
   */
  outcomeMessages?: Record<string, string | { dialect: 'template'; source: string }>;
  /**
   * `ActionSchema.notices` (#39182) — the notices the action's confirm or
   * param dialog draws, keyed by notice name; overlaid by
   * `overlayActionNotices` (`i18n-action-notices.ts`).
   */
  notices?: Record<string, ActionNoticeLike>;
  /** `ActionSchema.params` — the param dialog's own copy. */
  params?: ActionParamLike[];
  /** When omitted, the action is treated as global. */
  objectName?: string;
  /** Post-success reveal dialog (see `Action.resultDialog` in ui/action.zod). */
  resultDialog?: ResultDialogLike;
  /** Param-dialog preflight read (see `Action.preflight` in ui/action.zod). */
  preflight?: PreflightLike;
}

/**
 * Minimal action-param shape consumed by {@link translateAction} —
 * `ActionParamSchema` (`ui/action.zod.ts`) narrowed to the copy this resolver
 * overlays.
 *
 * The translation node is keyed by the param's `name`, falling back to `field`
 * when a field-backed param names no key of its own. That fallback is not a
 * convenience: it is the SAME collection rule the linter validates against
 * (`checkActionParams`, `packages/lint/src/validate-translation-references.ts`),
 * so every key the linter accepts is a key this resolver finds — the two halves
 * cannot disagree about which params are addressable.
 */
export interface ActionParamLike {
  /** `ActionParamSchema.name` — the `params` translation key. */
  name?: string;
  /** `ActionParamSchema.field` — the translation key when `name` is omitted. */
  field?: string;
  label?: string;
  /**
   * An ACTION param spells its hint `helpText`; a BULK param spells it `help`.
   * A `template` slot (#27948): the bare string or the parsed envelope.
   */
  helpText?: string | { dialect: 'template'; source: string };
  placeholder?: string;
  /**
   * `ActionParamSchema.options[]` is an ARRAY of entries while the translation
   * side is a `value -> label` MAP, so the overlay matches on `value` — the
   * same shape mismatch `translateObject`'s field options resolve across.
   */
  options?: Array<{ value?: string | number | boolean; label?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

/**
 * One row of the fields an action shows from a server answer — the
 * `{ path, label?, columns? }` row `resultDialog.fields` and
 * `preflight.fields` share. `columns` is a `format: 'table'` field's cells,
 * each with its own header `label` (#34652).
 */
interface AnswerFieldLike {
  path: string;
  label?: string;
  columns?: Array<{ path: string; label?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

/** Minimal result-dialog shape consumed by `resolveActionResultDialog`. */
export interface ResultDialogLike {
  title?: string;
  description?: string;
  acknowledge?: string;
  fields?: AnswerFieldLike[];
  [key: string]: unknown;
}

/**
 * Minimal preflight shape consumed by `resolveActionPreflight` — the panel's
 * `fields` rows, the same `{ path, label?, columns? }` row `resultDialog.fields`
 * carries.
 */
export interface PreflightLike {
  fields?: AnswerFieldLike[];
  [key: string]: unknown;
}

/** Optional resolver settings. */
export interface ResolveOptions {
  /** BCP-47 locale code; defaults to `'en'`. */
  locale?: string;
  /**
   * Ordered fallback locales to consult after `locale` and before returning
   * the literal label.
   *
   * [#14882] This is the deployment's DECLARED chain, supplied by the caller
   * that can see the declaration: the serving layer reads
   * `II18nService.getFallbackLocale()` (`i18n.fallbackLocale`, else
   * `defaultLocale` — the collapse both boot paths perform) and passes it
   * here, so a `zh-CN` workspace resolves `zh-CN → zh-CN → authored label`
   * and a courtesy `en` bundle is consulted only when `en` is requested.
   * Every entry is consulted BEFORE the authored label, so an entry the
   * deployment did not declare is a locale that can outrank the author —
   * for every NON-default request. A request for {@link defaultLocale} never
   * reaches the chain (#15711), and one for the same base language in another
   * script or region reaches only the entries of that language (#43803).
   *
   * [#15711] Defaults to `[]` — "requested locale, then the authored label"
   * — when the caller declares nothing at all (no `fallbackChain` key), and
   * an explicit `[]` reads the same. Nothing falls to `en` because a literal
   * said so: a chain is consulted only when someone declared it. (Before
   * #15711 a chain-less caller got a literal `['en']`.)
   */
  fallbackChain?: string[];
  /**
   * [#15711 · #33634] The language the deployment's metadata labels are
   * authored in: its declared `i18n.sourceLocale`, else `i18n.defaultLocale`
   * (the two coincide unless an app authored in one language defaults its
   * users to another). Named for the second because that was the only value
   * before `sourceLocale` existed. When `locale` names it
   * (BCP-47 tags compare case-insensitively, the same rule
   * {@link resolveBundleLocale} applies), the resolvers consult the requested
   * locale's own bundle and then answer with the authored label: the chain
   * is NOT walked, because the authored label IS that locale's text.
   * That is what `os i18n check` already claims when it reports the source
   * locale as fully covered by authored text, and what a stack declaring
   * `defaultLocale: 'zh-CN'` with a reflexive `fallbackLocale: 'en'` needs so
   * its courtesy `en` bundle cannot outrank the author for a `zh-CN` request
   * (ruled on #15711 — the contract question #14882 left open).
   *
   * [#43803] A reader of the same base language in another script or region
   * (`zh-TW` for `zh-CN`, `fr-CA` for `fr`) can read the authored label too, so
   * no other language's fallback answers before it. Their own bundle still
   * comes first, and nothing is converted between scripts.
   *
   * Supplied by the caller that can see the declaration: the serving layer
   * reads `II18nService.getSourceLocale()`, else `getDefaultLocale()`.
   * Absent, no request is the authored one and every request walks
   * `locale → fallbackChain → authored`.
   * A bundle entry for the authored locale still wins when one is shipped
   * (`os i18n extract --locales=<default>` keeps working; it is optional).
   */
  defaultLocale?: string;
}

/**
 * [#8284] Options for the metadata-DOCUMENT translators
 * ({@link translateMetadataDocument} and the per-type functions it dispatches
 * to), adding the packaged base document the catalog-vs-explicit-override rule
 * compares against.
 *
 * Separate from {@link ResolveOptions} because the per-attribute resolvers
 * (`resolveViewLabel`, `resolveActionLabel`, …) answer "what does the bundle
 * say" and have no document to compare anything to. Only a translator holding
 * a whole document can ask whether that document still carries what the
 * package shipped.
 */
export interface TranslateDocumentOptions extends ResolveOptions {
  /**
   * The PACKAGED (code-layer) base document this one was resolved from — the
   * owner's own declaration, BEFORE `objectExtensions` are folded on
   * (ADR-0029 D9.2) and before any tenant `sys_metadata` overlay. For an
   * object, its `validations` also carry the rules each code extender ships
   * (#27559), since a rule's packaged message is the message of whichever code
   * layer shipped that rule name, and its `fields` also carry each field a
   * code extender ADDS under a name the owner does not declare, as that
   * extender ships it — the catalog rows for such a field can only translate
   * what its extender ships, and, where the owner declares `relatedLists`,
   * those `relatedLists` carry each entry a code extender's list placement
   * (`place`) splices in, as the fold splices it, so a placed tab's `label`
   * reads the catalog. Its scalars and every field the owner declares
   * stay the owner's: an extension's `fieldPatches` are never folded in, so a
   * patched owner field still reads as diverged. Whether a placement applies
   * is judged on the OWNER here and on the served object's base layer (a
   * tenant overlay's own `relatedLists`, else the owner's) by the fold: where
   * only a tenant overlay declares `relatedLists`, the served placed tab has
   * no packaged counterpart, so it reads as authored and the deployment
   * catalog does not translate its `label`.
   *
   * Supplied by the serving layer, which is the only one that knows it; when
   * it is absent the translators behave exactly as they did before #8284 (the
   * catalog applies unconditionally), because "no baseline known" is not
   * evidence that a value was authored.
   *
   * See {@link translateObject} for the rule it feeds.
   *
   * For a declared override from the base's paired `.custom` package
   * (ADR-0146 D2) it is the BASE package's item — the document the override
   * replaces, as the read would serve it without the override — never the
   * override itself. Every document translator reads it, each string against
   * its packaged counterpart: see {@link labelCatalogs} for the order.
   */
  packagedBase?: unknown;
  /**
   * The translations the served item's paired `.custom` package ships itself
   * (ADR-0146 D2/D3), locale-keyed as `bundle` is — that package's own
   * `translation` items and nothing else.
   *
   * Needed because `bundle` cannot say where a string came from: the serving
   * layer hands the translators one catalog per locale, every package's code
   * bundle and every authored `translation` row deep-merged with the package
   * ids dropped. Only this option lets a translation the pair ships outrank
   * the override's own text, which outranks the base's translation — the
   * order {@link labelCatalogs} applies to every translatable string of the
   * document translators.
   *
   * Absent, every translator answers exactly as it does without it.
   */
  pairBundle?: TranslationBundle;
  /**
   * [#33952, ADR-0146 D10] The translations each CODE package that patches
   * the served object's fields (`objectExtensions[].fieldPatches`) ships
   * itself, one entry per such package, the one whose patch the served object
   * carries first:
   *
   *  - `patchedBase` — {@link packagedBase} with THAT package's `fieldPatches`
   *    applied and no other's: the text the package writes on each slot it
   *    patches;
   *  - `bundle` — that package's own translations, locale-keyed as `bundle`
   *    is, its package kept.
   *
   * Needed for the reason {@link pairBundle} is: `bundle` is every package's
   * translations deep-merged with the package ids dropped, so the key a
   * patching package translates its patch under
   * (`objects.<object>.fields.<field>.label`) is the key the owner translates
   * its own text under, and which one the merged catalog holds is load order.
   * Only {@link translateObject} reads it, and only on a field slot the served
   * value changed against {@link packagedBase}: when that value is exactly
   * what an entry's `patchedBase` carries (the one comparison,
   * {@link scalarOverridesPackagedBase}'s), the slot reads that package's
   * translations below the pair's ({@link labelCatalogs}' order gains the
   * middle rank: the pair's translation, then the patching package's, then
   * the served text). The owner's translation never applies to a patched
   * slot. A value no entry carries (a tenant's rename) keeps the order
   * without it.
   *
   * Supplied by the serving layer, which reads which package patches what
   * off the registry; nothing is stamped on the document (ADR-0029 D9.2a).
   * Absent or empty, every translator answers exactly as it does without it.
   */
  patchBundles?: ReadonlyArray<{ readonly patchedBase: unknown; readonly bundle: TranslationBundle }>;
  /**
   * [#46993] The translations an organization stored in the environment, for
   * the reader's own language alone (keyed by `locale`): `bundle` holds them
   * merged with every shipped one, and cannot say which is which.
   *
   * Only {@link translateObject} reads it, and only for a text the served
   * object changed against {@link packagedBase}: a stored translation is that
   * customer's own word for the thing in that language, so it is shown instead
   * of the changed text, while a shipped one translates the text that is gone.
   * It ranks below {@link pairBundle} and above {@link patchBundles}.
   *
   * Built by `itemTranslateOptions`, which leaves it out for a reader of the
   * language the object is written in. Absent, a changed text stands.
   */
  storedBundle?: TranslationBundle;
}

/**
 * [ADR-0146 D2] The two catalogs a document translator reads one string from,
 * built once per document by {@link labelCatalogs}.
 */
interface LabelCatalogs {
  /**
   * For a string the served document did NOT change against its packaged
   * base: the pair's translations laid over the deployment catalog, locale
   * by locale along the chain.
   */
  readonly unchanged: TranslationBundle | undefined;
  /**
   * For a string the override changed: the pair's own translations, and no
   * other catalog.
   */
  readonly changed: TranslationBundle | undefined;
}

/**
 * [ADR-0146 D2] Label precedence on an overridden item — one order for every
 * translatable string of every document translator (ruling record
 * 6631250894):
 *
 *  1. a translation the paired `.custom` package ships
 *     ({@link TranslateDocumentOptions.pairBundle});
 *  2. the override's own text;
 *  3. the base's translation.
 *
 * A string the override did not change still takes the base's translation:
 * whether a string changed is the ONE comparison every translator already
 * asks, {@link valueOverridesPackagedBase} against
 * {@link TranslateDocumentOptions.packagedBase}, and {@link catalogFor} turns
 * its answer into the catalog the string is read from:
 *
 *  - **changed** — the pair's own translations only, along the locale chain;
 *    no entry keeps the override's text, because the deployment catalog
 *    translates the BASE's text;
 *  - **unchanged** — locale by locale, the pair's translation and then the
 *    deployment catalog's. Interleaved, not pair-first across the chain, so a
 *    pair that ships only `en` never displaces the base's `zh-CN` on a string
 *    it left alone.
 *
 * [#33952] A field slot of an object that a code package's `fieldPatches`
 * changed sits one rank lower in the same order: the pair's translation, then
 * that patching package's own ({@link TranslateDocumentOptions.patchBundles},
 * read by {@link translateObject} through {@link patchCatalogsOf}), then the
 * served text.
 *
 * With no `pairBundle` — or one that answers none of the chain's locales — the
 * unchanged catalog IS `bundle` (the same reference) and the changed one is
 * empty, which is exactly what every translator did
 * before the option existed: a changed string keeps its text, an unchanged
 * one reads `bundle`. With no `packagedBase` nothing counts as changed.
 *
 * [#36373] For a report `label` / `description` and a widget `title`, an
 * inline locale map whose entry for the requested locale differs from the
 * base's also counts as changed ({@link slotRead}).
 */
function labelCatalogs(
  bundle: TranslationBundle | undefined,
  opts: TranslateDocumentOptions | undefined,
): LabelCatalogs {
  const pair = opts?.pairBundle;
  if (!pair) return { unchanged: bundle, changed: undefined };
  const chain = localeChain(opts);
  const pairData = chain.map((code) => pickData(pair, code));
  // A pair that answers none of the chain's locales adds nothing to read, so
  // the catalogs are the ones without it — the same references, which is what
  // keeps "no bundle" handing back the input document untouched.
  if (pairData.every((data) => data === undefined)) return { unchanged: bundle, changed: undefined };
  // Keyed by the chain's own codes, each resolved against both bundles the
  // way `pickData` resolves it, so every lookup on the result hits exactly.
  // A code neither bundle answers gets `{}`: a bare miss would let
  // `pickData` re-resolve the code against the OTHER codes kept here.
  const unchanged: Record<string, TranslationData> = {};
  chain.forEach((code, index) => {
    unchanged[code] = overlayTranslationData(pickData(bundle, code), pairData[index]) ?? {};
  });
  return { unchanged: unchanged as TranslationBundle, changed: pair };
}

/**
 * [#46993] `catalog` with the stored translations
 * ({@link TranslateDocumentOptions.storedBundle}) laid over it in the reader's
 * own language, and the pair's kept first. For a CHANGED text only.
 */
function withStoredTranslations(
  catalog: TranslationBundle | undefined,
  opts: TranslateDocumentOptions | undefined,
): TranslationBundle | undefined {
  const stored = opts?.storedBundle;
  if (!stored) return catalog;
  const [own, ...others] = localeChain(opts);
  const next: Record<string, TranslationData> = {
    [own]: overlayTranslationData(
      overlayTranslationData(pickData(catalog, own), pickData(stored, own)),
      pickData(opts?.pairBundle, own),
    ) ?? {},
  };
  // `{}` for a language the catalog does not hold, as in `labelCatalogs`.
  for (const code of others) next[code] = pickData(catalog, code) ?? {};
  return next as TranslationBundle;
}

/** The catalog a string is read from: {@link labelCatalogs}' rule, by whether the override changed it. */
function catalogFor(catalogs: LabelCatalogs, changed: boolean): TranslationBundle | undefined {
  return changed ? catalogs.changed : catalogs.unchanged;
}

/**
 * [#33952] One {@link TranslateDocumentOptions.patchBundles} entry, ready to
 * read: the patching package's base, and the catalog a slot carrying its text
 * reads — the pair's translations laid over that package's, locale by locale
 * along the chain, as {@link labelCatalogs} lays the pair over the deployment
 * catalog (so the pair keeps its first rank, and a pair that ships only `en`
 * never displaces the package's `zh-CN`). The stored translations sit between
 * the two ({@link withStoredTranslations}).
 */
interface PatchCatalog {
  readonly base: Record<string, unknown>;
  readonly catalog: TranslationBundle | undefined;
}

/**
 * The {@link PatchCatalog}s of `opts`, in its order. An entry with no object
 * base is dropped: with no base, nothing can show that a slot carries its
 * package's text.
 */
function patchCatalogsOf(opts: TranslateDocumentOptions | undefined): readonly PatchCatalog[] {
  const sources = opts?.patchBundles;
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const out: PatchCatalog[] = [];
  for (const source of sources) {
    const base = asRecord(source?.patchedBase);
    if (base === undefined) continue;
    out.push({ base, catalog: withStoredTranslations(labelCatalogs(source.bundle, opts).unchanged, opts) });
  }
  return out;
}

/**
 * `top` laid over `under`, one locale's translation data: nested groups merge
 * key by key, and a non-empty leaf of `top` replaces `under`'s. An empty
 * string is no translation (every lookup here reads only non-empty strings),
 * so it never masks the leaf beneath it. Neither input is mutated; a branch
 * `top` does not reach keeps `under`'s reference.
 */
function overlayTranslationData(
  under: TranslationData | undefined,
  top: TranslationData | undefined,
): TranslationData | undefined {
  if (top === undefined) return under;
  if (under === undefined) return top;
  return overlayRecord(under as Record<string, unknown>, top as Record<string, unknown>) as TranslationData;
}

function overlayRecord(under: Record<string, unknown>, top: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...under };
  for (const [key, value] of Object.entries(top)) {
    if (value === undefined || value === '') continue;
    const below = asRecord(under[key]);
    const above = asRecord(value);
    next[key] = below !== undefined && above !== undefined ? overlayRecord(below, above) : value;
  }
  return next;
}

/**
 * Resolve a requested locale code against the locales actually present in a
 * bundle, applying BCP-47 fallback so callers that pass a base language
 * (e.g. `zh`) or a differently-cased / region-qualified variant still hit the
 * available data (e.g. `zh-CN`). The ladder is {@link resolveLocaleAmong}'s,
 * run over the bundle's keys; `resolveLocale` in `@objectstack/core` runs the
 * same function, so the two cannot answer differently.
 *
 * Order: exact → case-insensitive → platform table language →
 * base-language → variant-expansion.
 * Returns the matched bundle key, or `undefined` when nothing matches.
 *
 * Exported so sibling locale-keyed constant tables in this package — the
 * built-in validation message catalog (`validation-message.ts`) — match locales
 * by the same rules instead of accreting a third copy of this ladder.
 */
export function resolveBundleLocale(
  bundle: Record<string, unknown>,
  requested: string,
): string | undefined {
  // 1. Exact match (fast path). An own key only: an `Object.prototype`
  // member name (`constructor`, `toString`, `__proto__`) is found on every
  // plain-object bundle and is never a locale the bundle registered.
  if (Object.prototype.hasOwnProperty.call(bundle, requested) && bundle[requested] !== undefined) {
    return requested;
  }
  return resolveLocaleAmong(requested, Object.keys(bundle));
}

/**
 * Resolve a requested locale code against a list of available locale codes:
 * the one locale-matching ladder of the platform. {@link resolveBundleLocale}
 * runs it over a bundle's keys, and `resolveLocale` in `@objectstack/core`
 * is this function.
 *
 * 1. Exact match.
 * 2. Case-insensitive match (`zh-cn` → `zh-CN`): BCP-47 tags are
 *    case-insensitive.
 * 3. The same platform table language (`platformLocaleTagOf`, which reads
 *    the table's read aliases): `zh-TW`, `zh-HK` and `zh-MO` reach a
 *    `zh-Hant` key; `zh`, `zh-CN`, `zh-SG` and `zh-Hans` reach a `zh-CN` (or
 *    `zh-Hans`) key; `ja` reaches `ja-JP`. A key spelled as the table tag
 *    itself wins, else the first key the table maps to that tag. Registration
 *    order cannot hand a Traditional reader the Simplified key, or the other
 *    way round, while the bundle holds both. A code the table does not know
 *    (`es-MX`, `pt-PT`, `en-GB`) skips this step.
 * 4. Base-language match (`en-GB` → `en`).
 * 5. Variant expansion (`es-MX` → `es-ES`; the first registered variant
 *    wins). A `zh-TW` request still reaches `zh-CN` here when the list holds
 *    no Traditional key: a related language beats none.
 *
 * Returns the matched code, or `undefined` when nothing matches.
 */
export function resolveLocaleAmong(
  requested: string,
  available: readonly string[],
): string | undefined {
  if (available.length === 0) return undefined;

  // 1. Exact match.
  if (available.includes(requested)) return requested;

  const lower = requested.toLowerCase();
  // 2. Case-insensitive match (e.g. `zh-cn` → `zh-CN`).
  const caseMatch = available.find((code) => code.toLowerCase() === lower);
  if (caseMatch) return caseMatch;

  // 3. The same platform table language (e.g. `zh-TW` → `zh-Hant`).
  const tag = platformLocaleTagOf(requested);
  if (tag !== undefined) {
    const folded = tag.toLowerCase();
    const tagMatch = available.find((code) => code.toLowerCase() === folded)
      ?? available.find((code) => platformLocaleTagOf(code) === tag);
    if (tagMatch) return tagMatch;
  }

  const base = lower.split('-')[0];
  // 4. Base-language match (e.g. `zh-CN` → `zh`).
  const baseMatch = available.find((code) => code.toLowerCase() === base);
  if (baseMatch) return baseMatch;

  // 5. Variant expansion (e.g. `zh` → `zh-CN`; first registered variant wins).
  const variantMatch = available.find((code) => code.toLowerCase().split('-')[0] === base);
  if (variantMatch) return variantMatch;

  return undefined;
}

function pickData<D>(
  bundle: Record<string, D> | undefined,
  locale: string,
): D | undefined {
  if (!bundle) return undefined;
  // An own key only, as in `resolveBundleLocale`: an inherited member is
  // never bundle data, so `constructor` reads as an unknown code, not a function.
  const exact = Object.prototype.hasOwnProperty.call(bundle, locale) ? bundle[locale] : undefined;
  if (exact !== undefined) return exact;
  const resolved = resolveBundleLocale(bundle, locale);
  return resolved !== undefined ? bundle[resolved] : undefined;
}

/**
 * The object a view binds to, across every shape that reaches this resolver.
 *
 * `objectName` / `data.object` alone could never match a served document
 * (#4854): the view-document composer `expandViewContainer` emits `object` at
 * the top level and leaves the authored config — including its `data` — nested
 * under `config`, so the lookup bailed at the `!objectName` guard for every
 * view authored through `defineView`. The order here mirrors the i18n
 * extractor's own `viewObjectName` (`packages/cli/src/utils/i18n-extract.ts`),
 * so the surface that WRITES `_views` keys and the resolver that READS them
 * agree on which field identifies the object.
 */
function viewObjectName(view: ViewLike): string | undefined {
  return view.objectName ?? view.object ?? view.data?.object ?? view.config?.data?.object;
}

/**
 * The `_views` key a view's translations live under: the **bare** view key.
 *
 * Translation bundles key on the authoring key (`objects.<object>._views.<key>`
 * — what `pushViewEntries` in the i18n extractor writes, and what every shipped
 * bundle carries), while the served document namespaces `name` to
 * `<object>.<key>` because that is the registry's globally-unique identity
 * (`ViewItemNameSchema`). Stripping the object prefix decodes that composition;
 * it is not an alias. A name without the prefix — a hand-constructed view — is
 * already bare and passes through untouched.
 *
 * Deliberately does NOT consult `config.name`. The bare key is the *container
 * key* (`listViews.<key>`), which `expandViewContainer` puts in the name and
 * nowhere else; `config.name` is an optional, author-supplied field that is
 * absent from every view in the repo's own apps and, when present on a
 * colliding view, names a DIFFERENT view than the one being resolved. One key,
 * derived from the identity the registry actually assigned.
 */
function viewTranslationKey(view: ViewLike, objectName: string): string {
  const prefix = `${objectName}.`;
  return view.name.startsWith(prefix) ? view.name.slice(prefix.length) : view.name;
}

/**
 * One string off a view's `objects.<object>._views.<viewKey>` node, across the
 * locale chain — `undefined` when no locale carries it.
 *
 * The ONE read of that address. Both view channels go through it: a served
 * view document ({@link resolveViewLabel}, {@link resolveViewDescription},
 * keyed by {@link viewTranslationKey}) and a view embedded in an object
 * document's `listViews` ({@link translateObject}, keyed by its record key).
 * Both keys are the bare authoring key the i18n extractor's `pushViewEntries`
 * writes, so one lookup serves both — ⛔ never a second key convention.
 */
function lookupViewText(
  bundle: TranslationBundle | undefined,
  objectName: string,
  viewKey: string,
  attr: 'label' | 'description' | 'title',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.objects?.[objectName]?._views?.[viewKey]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Resolve a translated view label, falling back to the literal `view.label`
 * (or `view.name`) when no translation is available.
 */
export function resolveViewLabel(
  bundle: TranslationBundle | undefined,
  view: ViewLike,
  opts?: ResolveOptions,
): string {
  const fallback = view.label ?? view.name;
  const objectName = viewObjectName(view);
  if (!objectName) return fallback;
  return lookupViewText(bundle, objectName, viewTranslationKey(view, objectName), 'label', opts) ?? fallback;
}

/**
 * Resolve a translated view description, returning `undefined` when neither a
 * translation nor a literal description is set.
 */
export function resolveViewDescription(
  bundle: TranslationBundle | undefined,
  view: ViewLike,
  opts?: ResolveOptions,
): string | undefined {
  const objectName = viewObjectName(view);
  if (!objectName) return view.description;
  return lookupViewText(bundle, objectName, viewTranslationKey(view, objectName), 'description', opts)
    ?? view.description;
}

/**
 * Minimal filter-preset tab shape consumed by {@link resolveTabLabel} —
 * `ViewTabSchema` (`ui/view.zod.ts`) narrowed to what the lookup reads.
 */
export interface ViewTabLike {
  /** Tab identifier (snake_case) — the `_tabs` key. */
  name: string;
  label?: string;
  /** Referenced list view name, when the tab is a saved-view shortcut. */
  view?: string;
  [key: string]: unknown;
}

/**
 * Resolve a translated filter-preset tab label (#5377).
 *
 * Lookup order, per locale in the chain:
 *
 *  1. `objects.<object>._tabs.<tab_name>.label` — the explicit translation.
 *  2. `objects.<object>._views.<tab.view>.label` — for a tab that references a
 *     saved view, the view's own translated label. This is the path that
 *     already worked before `_tabs` existed (the console follows `tabs[].view`
 *     and reads the referenced view's label), so it is preserved rather than
 *     replaced: an app that translated its views and never wrote a `_tabs`
 *     entry keeps rendering exactly what it rendered before.
 *  3. The literal `tab.label`, then `tab.name`.
 *
 * A `filter`-only tab — legal under `ViewTabSchema`, and the shape the showcase
 * authors — has no step 2, which is precisely why it had no translation path at
 * all before this. Each step is evaluated across the whole locale chain in
 * order, so an explicit `_tabs` entry in ANY locale of the chain outranks a
 * view label: the more specific key wins over the inherited one, the same
 * precedence `translatePage` gives component-id copy over page-name copy.
 */
export function resolveTabLabel(
  bundle: TranslationBundle | undefined,
  objectName: string | undefined,
  tab: ViewTabLike,
  opts?: ResolveOptions,
): string {
  return lookupTabLabel(bundle, objectName, tab, opts)
    ?? (typeof tab.label === 'string' ? tab.label : tab.name);
}

/**
 * The bundle-only half of {@link resolveTabLabel}: `undefined` when neither
 * `_tabs` nor the referenced view's label carries a translation.
 *
 * `translatePage` needs this distinction rather than the resolved string.
 * Since #5728 a `label` may itself be an inline locale map, which is already
 * multilingual and is the author's own resolution route — overwriting it with
 * `resolveTabLabel`'s string fallback would flatten a four-language label down
 * to one. Writing only when the bundle actually answered leaves that shape
 * untouched.
 */
function lookupTabLabel(
  bundle: TranslationBundle | undefined,
  objectName: string | undefined,
  tab: ViewTabLike,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle || !objectName || typeof tab.name !== 'string' || tab.name.length === 0) {
    return undefined;
  }
  const chain = localeChain(opts);

  for (const code of chain) {
    const candidate = pickData(bundle, code)?.objects?.[objectName]?._tabs?.[tab.name]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }

  if (typeof tab.view === 'string' && tab.view.length > 0) {
    for (const code of chain) {
      const candidate = pickData(bundle, code)?.objects?.[objectName]?._views?.[tab.view]?.label;
      if (typeof candidate === 'string' && candidate.length > 0) return candidate;
    }
  }

  return undefined;
}

/**
 * The ONE translation node an action resolves through, in one locale's data.
 * Every action lookup below reads its leaf off this node, so they cannot
 * disagree about the address.
 *
 * The address is keyed on the action's OWN `objectName`:
 *
 *  - a bound action reads only `objects.<objectName>._actions.<name>`;
 *  - an object-less action reads only `globalActions.<name>`.
 *
 * A bound action never falls back to `globalActions`. The declaration
 * `TranslationDataSchema.globalActions` scopes that group to object-less
 * actions, and the translation linter refuses a `globalActions` key that names
 * a bound action, at error level, as never read. A fallback here would make
 * that refused key work at runtime.
 *
 * An object document's inline action carries no `objectName`, and is bound to
 * the object that declares it. {@link translateObject} scopes it to that object
 * before it reaches here.
 */
function actionTranslationNode(
  data: TranslationData | undefined,
  action: ActionLike,
): NonNullable<TranslationData['globalActions']>[string] | undefined {
  if (!data) return undefined;
  return action.objectName
    ? data.objects?.[action.objectName]?._actions?.[action.name]
    : data.globalActions?.[action.name];
}

function lookupActionField(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  field: 'label' | 'description' | 'confirmText' | 'successMessage' | 'disabledReason' | 'submitText' | 'cancelText',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = actionTranslationNode(pickData(bundle, code), action)?.[field];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Resolve a translated action label, falling back to the literal `action.label`
 * (or `action.name`) when no translation is available.
 */
export function resolveActionLabel(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  opts?: ResolveOptions,
): string {
  return (
    lookupActionField(bundle, action, 'label', opts) ??
    action.label ??
    action.name
  );
}

/**
 * Resolve a translated confirmation prompt for an action, returning
 * `undefined` if neither the bundle nor the action defines one. With no
 * translation the authored value is answered as written — on a parsed action
 * the `template` envelope (#24814), which the console's runner reads.
 */
export function resolveActionConfirm(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  opts?: ResolveOptions,
): ActionLike['confirmText'] {
  return lookupActionField(bundle, action, 'confirmText', opts) ?? action.confirmText;
}

/**
 * Look up the translated `resultDialog` node for an action in a single
 * locale's data, at the action's one address ({@link actionTranslationNode}).
 * The node's `fields` record is keyed by the LITERAL result-field path
 * (`"user.email"`), and its `columns` record by that path and then the
 * column's literal path, so both are indexed directly — never split on `.`.
 */
function lookupActionResultDialogNode(
  data: TranslationData | undefined,
  action: ActionLike,
):
  | {
      title?: string;
      description?: string;
      acknowledge?: string;
      fields?: Record<string, string>;
      columns?: Record<string, Record<string, string>>;
    }
  | undefined {
  return actionTranslationNode(data, action)?.resultDialog;
}

/**
 * [#34652] Overlay a `format: 'table'` field's column header labels, each
 * looked up by the column's literal `path` through `lookup` (which walks the
 * locale chain). A column with no translated string keeps its authored
 * `label` — an inline per-locale map included — and a field that declares no
 * `columns` is answered as the same reference.
 */
function overlayAnswerColumnLabels<F extends AnswerFieldLike>(
  field: F,
  lookup: (columnPath: string) => string | undefined,
): F {
  if (!Array.isArray(field.columns)) return field;
  const columns = field.columns.map((column) => {
    if (!column || typeof column.path !== 'string') return column;
    const label = lookup(column.path);
    return label !== undefined ? { ...column, label } : column;
  });
  return { ...field, columns };
}

function lookupActionResultDialogText(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  pick: (node: NonNullable<ReturnType<typeof lookupActionResultDialogNode>>) => string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const node = lookupActionResultDialogNode(pickData(bundle, code), action);
    if (!node) continue;
    const value = pick(node);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Resolve a translated copy of an action's `resultDialog`, overlaying
 * `title` / `description` / `acknowledge`, per-field `label`s (keyed by
 * the literal field path) and a table field's column header `label`s (from
 * `resultDialog.columns.<path>.<column_path>`, #34652) when translations
 * exist. Returns the original spec untouched (same reference) when the action
 * has no `resultDialog`; otherwise a shallow copy with translated strings
 * merged in.
 */
export function resolveActionResultDialog<T extends ResultDialogLike>(
  bundle: TranslationBundle | undefined,
  action: ActionLike & { resultDialog?: T },
  opts?: ResolveOptions,
): T | undefined {
  const spec = action.resultDialog;
  if (!spec) return spec;
  const title = lookupActionResultDialogText(bundle, action, (n) => n.title, opts) ?? spec.title;
  const description =
    lookupActionResultDialogText(bundle, action, (n) => n.description, opts) ?? spec.description;
  const acknowledge =
    lookupActionResultDialogText(bundle, action, (n) => n.acknowledge, opts) ?? spec.acknowledge;
  const fields = Array.isArray(spec.fields)
    ? spec.fields.map((field) => {
        if (!field || typeof field.path !== 'string') return field;
        const label =
          lookupActionResultDialogText(bundle, action, (n) => n.fields?.[field.path], opts) ??
          field.label;
        const withColumns = overlayAnswerColumnLabels(field, (columnPath) =>
          lookupActionResultDialogText(bundle, action, (n) => n.columns?.[field.path]?.[columnPath], opts),
        );
        return label !== undefined ? { ...withColumns, label } : withColumns;
      })
    : spec.fields;
  return {
    ...spec,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(acknowledge !== undefined ? { acknowledge } : {}),
    ...(fields !== undefined ? { fields } : {}),
  };
}

/**
 * Resolve a translated copy of an action's `preflight`, overlaying each
 * declared field's `label` from `…preflight.fields.<path>` (keyed by the
 * literal field path, indexed directly and never split on `.`) and a table
 * field's column header labels from `…preflight.columns.<path>.<column_path>`,
 * exactly as {@link resolveActionResultDialog} overlays `resultDialog.fields`
 * and `resultDialog.columns`. Returns the
 * original spec untouched (same reference) when the action has no `preflight`
 * or it declares no `fields` — the panel then shows the answer as JSON and
 * reads no label; otherwise a shallow copy with translated labels merged in.
 */
export function resolveActionPreflight<T extends PreflightLike>(
  bundle: TranslationBundle | undefined,
  action: ActionLike & { preflight?: T },
  opts?: ResolveOptions,
): T | undefined {
  const spec = action.preflight;
  if (!spec || !Array.isArray(spec.fields)) return spec;
  const fields = spec.fields.map((field) => {
    if (!field || typeof field.path !== 'string') return field;
    const label =
      lookupActionPreflightText(bundle, action, (n) => n.fields?.[field.path], opts) ?? field.label;
    const withColumns = overlayAnswerColumnLabels(field, (columnPath) =>
      lookupActionPreflightText(bundle, action, (n) => n.columns?.[field.path]?.[columnPath], opts),
    );
    return label !== undefined ? { ...withColumns, label } : withColumns;
  });
  return { ...spec, fields };
}

function lookupActionPreflightText(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  pick: (node: NonNullable<NonNullable<ReturnType<typeof actionTranslationNode>>['preflight']>) => string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const node = actionTranslationNode(pickData(bundle, code), action)?.preflight;
    if (!node) continue;
    const value = pick(node);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Resolve a translated success message for an action, returning `undefined`
 * if neither the bundle nor the action defines one. With no translation the
 * authored value is answered as written, as {@link resolveActionConfirm} does.
 */
export function resolveActionSuccess(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  opts?: ResolveOptions,
): ActionLike['successMessage'] {
  return (
    lookupActionField(bundle, action, 'successMessage', opts) ??
    action.successMessage
  );
}

/**
 * The translated `outcomeMessages` map of an action (#21095), or `undefined`
 * when the action declares none.
 *
 * Overlaid KEY BY KEY, and only for outcomes the action itself declares: the
 * map's keys are the closed set of `outcome` facts the handler reports, so a
 * bundle cannot add an outcome — a translated entry for an undeclared key is
 * never selected by anything and is not copied in. Each declared key resolves
 * the way {@link lookupActionField} resolves `successMessage`: at the action's
 * one address ({@link actionTranslationNode}), so
 * `objects.<object>._actions.<action>.outcomeMessages.<outcome>` for a bound
 * action and `globalActions.<action>.outcomeMessages.<outcome>` for an
 * object-less one, per locale in the chain, falling back to the authored copy.
 * The `${result.*}` tokens in a message are the renderer's to interpolate — a
 * translation carries them verbatim.
 */
function resolveActionOutcomeMessages(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  opts?: ResolveOptions,
): ActionLike['outcomeMessages'] {
  const declared = action.outcomeMessages;
  if (!declared || typeof declared !== 'object') return undefined;
  if (!bundle) return declared;
  const chain = localeChain(opts);
  let out: NonNullable<ActionLike['outcomeMessages']> | undefined;
  for (const outcome of Object.keys(declared)) {
    for (const code of chain) {
      const candidate = actionTranslationNode(pickData(bundle, code), action)?.outcomeMessages?.[outcome];
      if (typeof candidate === 'string' && candidate.length > 0) {
        out ??= { ...declared };
        out[outcome] = candidate;
        break;
      }
    }
  }
  return out ?? declared;
}

/**
 * The `params.<param>` translation node for one action, in one locale's data —
 * at the action's one address ({@link actionTranslationNode}), the same
 * address {@link lookupActionField} reads.
 */
function lookupActionParamNode(
  data: TranslationData | undefined,
  action: ActionLike,
  paramName: string,
): NonNullable<
  NonNullable<NonNullable<NonNullable<TranslationData['objects']>[string]['_actions']>[string]['params']>
>[string] | undefined {
  return actionTranslationNode(data, action)?.params?.[paramName];
}

/**
 * One string off an action param's translation node, across the locale chain.
 * `undefined` when no locale carries it — the caller then leaves the authored
 * value in place rather than overwriting it with a fallback.
 */
function lookupActionParamText(
  bundle: TranslationBundle | undefined,
  action: ActionLike,
  paramName: string,
  pick: (node: NonNullable<ReturnType<typeof lookupActionParamNode>>) => unknown,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const node = lookupActionParamNode(pickData(bundle, code), action, paramName);
    if (!node) continue;
    const value = pick(node);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Overlay the bundle's `params` copy onto an action's authored `params[]`,
 * returning the SAME array reference when nothing matched.
 *
 * Reference identity is load-bearing rather than tidy, exactly as it is for
 * {@link translateBulkActionDefs}: {@link translateAction} uses it to decide
 * whether to write a `params` key at all, so an action with no param
 * translations comes back with the very array it was authored with.
 *
 * A bundle key naming a param the action does NOT declare is ignored here —
 * the walk is over the declared params, never over the bundle's keys. That
 * asymmetry is deliberate: the linter already reports the unknown key with a
 * did-you-mean (`checkActionParams`), and a resolver that invented a param
 * from a translation file would put a control in the dialog that the action
 * cannot receive.
 */
function translateActionParams(
  action: ActionLike,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): ActionLike['params'] {
  const params = action.params;
  if (!Array.isArray(params) || !bundle) return params;
  let changed = false;
  const next = params.map((param) => {
    if (!param || typeof param !== 'object') return param;
    // `name` with `field` fallback — `checkActionParams`' collection rule.
    const paramName =
      (typeof param.name === 'string' && param.name.length > 0 ? param.name : undefined) ??
      (typeof param.field === 'string' && param.field.length > 0 ? param.field : undefined);
    if (!paramName) return param;
    const text = (pick: (node: NonNullable<ReturnType<typeof lookupActionParamNode>>) => unknown) =>
      lookupActionParamText(bundle, action, paramName, pick, opts);

    const label = text((n) => n.label);
    const helpText = text((n) => n.helpText);
    const placeholder = text((n) => n.placeholder);

    let options = param.options;
    if (Array.isArray(param.options)) {
      let optionsChanged = false;
      const nextOptions = param.options.map((opt) => {
        if (!opt || typeof opt !== 'object' || opt.value === undefined) return opt;
        const key = String(opt.value);
        const translated = text((n) => n.options?.[key]);
        if (translated === undefined) return opt;
        optionsChanged = true;
        return { ...opt, label: translated };
      });
      if (optionsChanged) options = nextOptions;
    }

    if (
      label === undefined && helpText === undefined && placeholder === undefined
      && options === param.options
    ) {
      return param;
    }
    changed = true;
    return {
      ...param,
      ...(label !== undefined ? { label } : {}),
      ...(helpText !== undefined ? { helpText } : {}),
      ...(placeholder !== undefined ? { placeholder } : {}),
      ...(options !== param.options ? { options } : {}),
    };
  });
  return changed ? next : params;
}

/**
 * The `_views.<key>.bulkActions` node for one def, in one locale's data.
 */
function lookupBulkActionNode(
  data: TranslationData | undefined,
  objectName: string,
  viewKey: string,
  defName: string,
): NonNullable<NonNullable<NonNullable<TranslationData['objects']>[string]['_views']>[string]['bulkActions']>[string] | undefined {
  return data?.objects?.[objectName]?._views?.[viewKey]?.bulkActions?.[defName];
}

/**
 * One string off a bulk-action def's translation node, across the locale chain.
 * `undefined` when no locale carries it — the caller then leaves the authored
 * value in place rather than overwriting it with a fallback.
 */
function lookupBulkActionText(
  bundle: TranslationBundle | undefined,
  objectName: string,
  viewKey: string,
  defName: string,
  pick: (node: NonNullable<ReturnType<typeof lookupBulkActionNode>>) => unknown,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const node = lookupBulkActionNode(pickData(bundle, code), objectName, viewKey, defName);
    if (!node) continue;
    const value = pick(node);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Overlay the bundle's `bulkActions` copy onto a list view's authored
 * `bulkActionDefs[]`, returning the SAME array reference when nothing matched.
 *
 * Reference identity is load-bearing rather than tidy: `translateView` uses it
 * to decide whether to rebuild `config` at all, so a view with no bulk
 * translations comes back with its config object untouched.
 *
 * `packagedConfig` is the `config` of the view's packaged base (`undefined`
 * when no base was supplied, `{}` when the base carries none): each def and
 * each param is found in it by the `name` the bundle addresses it by
 * ({@link packagedPart}), and a string that diverged from its packaged
 * counterpart is authored and keeps its value (#20731, see
 * {@link translateView}).
 */
function translateBulkActionDefs(
  defs: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  viewKey: string,
  opts: ResolveOptions | undefined,
  packagedConfig: Record<string, unknown> | undefined,
): unknown {
  if (!Array.isArray(defs) || !catalogs.unchanged) return defs;
  let changed = false;
  const next = defs.map((raw) => {
    const def = raw as BulkActionDefLike;
    if (!def || typeof def !== 'object' || typeof def.name !== 'string' || def.name.length === 0) {
      return raw;
    }
    const defName = def.name;
    const packagedDef = packagedPart(packagedConfig, 'bulkActionDefs', (candidate) => candidate.name === defName);
    // The catalog's string for `attr`, read from the catalog `labelCatalogs`
    // assigns by whether the authored value diverged from `packaged`'s;
    // `undefined` leaves the authored value in place.
    const text = (
      packaged: Record<string, unknown> | undefined,
      attr: string,
      authored: unknown,
      pick: (node: NonNullable<ReturnType<typeof lookupBulkActionNode>>) => unknown,
    ) => lookupBulkActionText(
      catalogFor(catalogs, valueOverridesPackagedBase(packaged, attr, authored)),
      objectName, viewKey, defName, pick, opts,
    );

    const label = text(packagedDef, 'label', def.label, (n) => n.label);
    // `confirmText` is a template slot (#24798): the authored side and the
    // packaged side may each be a bare string or the parsed envelope, so both
    // are compared by their `source` — an unchanged envelope still takes the
    // catalog, and a diverged one keeps the authored sentence.
    const confirmText = text(
      packagedDef ? { confirmText: templateSlotSource(packagedDef.confirmText) } : undefined,
      'confirmText',
      templateSlotSource(def.confirmText),
      (n) => n.confirmText,
    );
    const confirmLabel = text(packagedDef, 'confirmLabel', def.confirmLabel, (n) => n.confirmLabel);

    let params = def.params;
    if (Array.isArray(def.params)) {
      let paramsChanged = false;
      const nextParams = def.params.map((param) => {
        if (!param || typeof param !== 'object' || typeof param.name !== 'string' || param.name.length === 0) {
          return param;
        }
        const paramName = param.name;
        const packagedParam = packagedPart(packagedDef, 'params', (candidate) => candidate.name === paramName);
        const pLabel = text(packagedParam, 'label', param.label, (n) => n.params?.[paramName]?.label);
        const pHelp = text(packagedParam, 'help', param.help, (n) => n.params?.[paramName]?.help);
        const pPlaceholder = text(packagedParam, 'placeholder', param.placeholder, (n) => n.params?.[paramName]?.placeholder);
        if (pLabel === undefined && pHelp === undefined && pPlaceholder === undefined) return param;
        paramsChanged = true;
        return {
          ...param,
          ...(pLabel !== undefined ? { label: pLabel } : {}),
          ...(pHelp !== undefined ? { help: pHelp } : {}),
          ...(pPlaceholder !== undefined ? { placeholder: pPlaceholder } : {}),
        };
      });
      if (paramsChanged) params = nextParams;
    }

    if (
      label === undefined && confirmText === undefined && confirmLabel === undefined
      && params === def.params
    ) {
      return raw;
    }
    changed = true;
    return {
      ...def,
      ...(label !== undefined ? { label } : {}),
      ...(confirmText !== undefined ? { confirmText } : {}),
      ...(confirmLabel !== undefined ? { confirmLabel } : {}),
      ...(params !== def.params ? { params } : {}),
    };
  });
  return changed ? next : defs;
}

/**
 * One string off a form section's `objects.<object>._sections.<section>` node,
 * across the locale chain — `undefined` when no locale carries it, and the
 * caller then leaves the authored value in place.
 *
 * A `form` item passes its `formName`: its own
 * `forms.<form>.sections.<section>` node is read first, across the whole
 * locale chain, and `_sections` is the object-level default after it
 * (ADR-0159 D8), the order {@link translateForm} reads `title` in.
 */
function lookupSectionText(
  bundle: TranslationBundle | undefined,
  objectName: string,
  sectionName: string,
  attr: 'label' | 'description',
  opts: ResolveOptions | undefined,
  formName?: string,
): string | undefined {
  if (!bundle) return undefined;
  if (formName !== undefined) {
    const own = lookupFormText(bundle, formName, ['sections', sectionName, attr], opts);
    if (own !== undefined) return own;
  }
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.objects?.[objectName]?._sections?.[sectionName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * One string off a form section entry's
 * `objects.<object>._sections.<section>.fields.<field>` node, across the
 * locale chain — `undefined` when no locale carries it, and the caller then
 * leaves the authored value in place. A `form` item's `formName` reads
 * `forms.<form>.sections.<section>.fields.<field>` first, as
 * {@link lookupSectionText} does.
 */
function lookupSectionEntryText(
  bundle: TranslationBundle | undefined,
  objectName: string,
  sectionName: string,
  fieldName: string,
  attr: FormSectionEntryAttr,
  opts: ResolveOptions | undefined,
  formName?: string,
): string | undefined {
  if (!bundle) return undefined;
  if (formName !== undefined) {
    const own = lookupFormText(bundle, formName, ['sections', sectionName, 'fields', fieldName, attr], opts);
    if (own !== undefined) return own;
  }
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.objects?.[objectName]?._sections?.[sectionName]
      ?.fields?.[fieldName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Whether a section authored this piece of copy — a non-empty string, or (for
 * an `I18nLabel` heading) an inline locale map.
 */
function sectionCopyAuthored(value: unknown): boolean {
  return (typeof value === 'string' && value.length > 0) || asRecord(value) !== undefined;
}

/**
 * The object a form view's section headings are keyed under: the form's OWN
 * binding (`config.data.object`) first, then the view's.
 *
 * That is the order the two surfaces that WRITE and CHECK `_sections` keys
 * already use — the i18n extractor (`walkObjectSections`,
 * `packages/cli/src/utils/i18n-extract.ts`) and the translation linter
 * (`collectViewRecord`, `packages/lint/src/validate-translation-references.ts`)
 * both bind a form's sections to the form's own `data.object` before the
 * container's — so the key read here is the key they scaffold and accept.
 */
function formSectionObjectName(config: Record<string, unknown>, viewObject: string): string {
  const own = asRecord(config.data)?.object;
  return typeof own === 'string' && own.length > 0 ? own : viewObject;
}

/**
 * Overlay `objects.<object>._sections.<section>.{label,description}` onto a
 * form view's authored `sections[]`, and
 * `objects.<object>._sections.<section>.fields.<field>.{label,placeholder,helpText}`
 * onto each entry of a section's `fields[]`, returning the SAME array
 * reference when nothing matched (so {@link translateView} rebuilds `config`
 * only when a section moved).
 *
 * Three rules. The first and the third are the ones its sibling translators
 * already follow ({@link translateBulkActionDefs} keys each def by its own
 * `name` and keeps a diverged string); the second is the sections' own —
 * {@link resolveViewDescription} returns a catalog description the view never
 * authored, and {@link translateBulkActionDefs} has no authored-copy guard:
 *
 *  - **The key is the section's own `name`**, ⛔ never a slug of its label: a
 *    section without a `name` has no `_sections` key (`FormSectionSchema.name`
 *    exists for that lookup), so it is returned exactly as authored.
 *  - **Only authored copy is translated.** A section that authors no `label`
 *    is an untitled section and one that authors no `description` draws
 *    nothing under its heading, so the catalog never ADDS either: the public
 *    form renderer draws a heading only where one was authored, and a heading
 *    conjured here would draw on the anonymous route alone.
 *  - **The catalog loses to an explicit override** (#20731, ADR-0029 D9.2a):
 *    each section is found in the packaged base's `config.sections` by the
 *    `name` the bundle addresses it by ({@link packagedPart}), and a string
 *    that diverged from its packaged counterpart keeps its value
 *    ({@link valueOverridesPackagedBase}; ⛔ never a second comparison). A
 *    section the base does not carry was authored after the fact.
 *
 * A section's entries follow the same three rules, one level down
 * ({@link translateFormSectionEntries}): the key is the entry's own `field`
 * under its section's `name`, only the copy the entry authors is translated,
 * and a string that diverged from the packaged section's entry for the same
 * `field` keeps its value.
 */
function translateFormSections(
  sections: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  opts: ResolveOptions | undefined,
  packagedConfig: Record<string, unknown> | undefined,
  formName?: string,
): unknown {
  if (!Array.isArray(sections)) return sections;
  let changed = false;
  const next = sections.map((raw) => {
    const section = asRecord(raw) as FormSectionLike | undefined;
    if (section === undefined || typeof section.name !== 'string' || section.name.length === 0) return raw;
    const sectionName = section.name;
    const packagedSection = packagedPart(packagedConfig, 'sections', (candidate) => candidate.name === sectionName);
    const text = (attr: 'label' | 'description', authored: unknown): string | undefined =>
      !sectionCopyAuthored(authored)
        ? undefined
        : lookupSectionText(
          catalogFor(catalogs, valueOverridesPackagedBase(packagedSection, attr, authored)),
          objectName, sectionName, attr, opts, formName,
        );

    const label = text('label', section.label);
    const description = text('description', section.description);
    const fields = translateFormSectionEntries(
      section.fields,
      catalogs,
      objectName,
      sectionName,
      opts,
      packagedSection,
      formName,
    );
    if (label === undefined && description === undefined && fields === section.fields) return raw;
    changed = true;
    return {
      ...section,
      ...(label !== undefined ? { label } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(fields !== section.fields ? { fields } : {}),
    };
  });
  return changed ? next : sections;
}

/**
 * Overlay `objects.<object>._sections.<section>.fields.<field>.{label,placeholder,helpText}`
 * onto one named section's `fields[]`, returning the SAME array reference when
 * nothing matched. The three rules are {@link translateFormSections}' own, one
 * level down:
 *
 *  - **The key is the entry's own `field`** under its section's `name`. A bare
 *    field-name entry authors no copy (the object field's own label renders,
 *    translated through `objects.<object>.fields.<field>`), so only an entry
 *    object is read; sub-`fields` of a composite entry are not addressed.
 *  - **Only authored copy is translated.** An entry that overrides no
 *    `placeholder` keeps the field's own; the catalog never adds one.
 *  - **The catalog loses to an explicit override** (ADR-0029 D9.2a): each
 *    entry is found in the packaged section's `fields` by its `field`
 *    ({@link packagedPart}), and a string that diverged from its packaged
 *    counterpart keeps its value ({@link valueOverridesPackagedBase}).
 */
function translateFormSectionEntries(
  entries: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  sectionName: string,
  opts: ResolveOptions | undefined,
  packagedSection: Record<string, unknown> | undefined,
  formName?: string,
): unknown {
  if (!Array.isArray(entries)) return entries;
  let changed = false;
  const next = entries.map((raw) => {
    const entry = asRecord(raw) as FormSectionEntryLike | undefined;
    if (entry === undefined || typeof entry.field !== 'string' || entry.field.length === 0) return raw;
    const fieldName = entry.field;
    const packagedEntry = packagedPart(packagedSection, 'fields', (candidate) => candidate.field === fieldName);
    const text = (attr: FormSectionEntryAttr): string | undefined =>
      !sectionCopyAuthored(entry[attr])
        ? undefined
        : lookupSectionEntryText(
          catalogFor(catalogs, valueOverridesPackagedBase(packagedEntry, attr, entry[attr])),
          objectName, sectionName, fieldName, attr, opts, formName,
        );

    const label = text('label');
    const placeholder = text('placeholder');
    const helpText = text('helpText');
    if (label === undefined && placeholder === undefined && helpText === undefined) return raw;
    changed = true;
    return {
      ...entry,
      ...(label !== undefined ? { label } : {}),
      ...(placeholder !== undefined ? { placeholder } : {}),
      ...(helpText !== undefined ? { helpText } : {}),
    };
  });
  return changed ? next : entries;
}

/**
 * A form's translated thank-you panel (`FormViewSchema.submitBehavior`) — the
 * ONE comparison both of its carriers run, each supplying its own address as
 * `lookup`:
 *
 *  - a `form` item, at `submitBehavior`, read from
 *    `forms.<name>.submitBehavior.{title,message}` ({@link translateForm});
 *  - a page `object-form` component, at `properties.submitBehavior` (the form
 *    view's member by reference), read from
 *    `pages.<page>.components.<id>.submitBehavior.{title,message}`
 *    ({@link translatePage}).
 *
 * Returns `behavior` itself (the same reference) when nothing applies, so the
 * caller can tell "unchanged" by identity:
 *
 *  - only a `kind: 'thank-you'` member is translated — the other three kinds
 *    author no copy, and a `redirect`'s `url` is never display text;
 *  - only AUTHORED copy is translated — a non-empty string. A panel without a
 *    `title` or `message` gains none, so the console's default wording stays
 *    in charge of it;
 *  - an explicit override beats the catalog (ADR-0029 D9.2a), judged per
 *    string against the packaged view's `config.submitBehavior` by
 *    {@link valueOverridesPackagedBase}; a packaged view with no
 *    `submitBehavior` makes every served string an authored one;
 *  - a missing key keeps the authored string.
 */
function translateFormSubmitBehavior(
  behavior: unknown,
  catalogs: LabelCatalogs,
  lookup: (catalog: TranslationBundle | undefined, attr: SubmitBehaviorCopyKey) => string | undefined,
  packagedConfig: Record<string, unknown> | undefined,
): unknown {
  const served = asRecord(behavior);
  if (!served || served.kind !== 'thank-you') return behavior;
  const packaged = packagedConfig === undefined ? undefined : asRecord(packagedConfig.submitBehavior) ?? {};
  const text = (attr: SubmitBehaviorCopyKey): string | undefined => {
    const value = served[attr];
    if (typeof value !== 'string' || value.length === 0) return undefined;
    return lookup(catalogFor(catalogs, valueOverridesPackagedBase(packaged, attr, value)), attr);
  };
  const title = text('title');
  const message = text('message');
  if (title === undefined && message === undefined) return behavior;
  return {
    ...served,
    ...(title !== undefined ? { title } : {}),
    ...(message !== undefined ? { message } : {}),
  };
}

/** The two strings a thank-you panel authors, and so the two its translation carries. */
type SubmitBehaviorCopyKey = 'title' | 'message';

/**
 * Apply the active locale to a view metadata document by overwriting `label`
 * and `description` with translated values when available, and overlaying the
 * selection-bar copy of the view's `config.bulkActionDefs[]`. The original
 * document is not mutated; a shallow copy is returned. Useful for translating
 * metadata at the API boundary so any client (Studio, app-shell, plain HTTP)
 * receives already-localized labels.
 *
 * ## Why the bulk-action defs are translated HERE
 *
 * A `bulkActionDefs` entry is part of the VIEW document — it is not an action
 * document, so it never reaches {@link translateAction} and nothing else in the
 * pipeline sees it. Before this, a fully translated app still drew
 * `已选择 1 项 · Complete · Skip · 清除` in the selection bar: the def's `label`
 * is a plain `z.string()` that reaches the grid verbatim
 * (`ui/bulk-action.zod.ts`'s module header explains why it must stay one), so
 * the source-locale string was the only string there was.
 *
 * Overlaying at this boundary keeps the wire value a plain string — the
 * renderer's contract is unchanged; only its content is now the caller's
 * language.
 *
 * `config` is the one address a served def has: both `ViewItemSchema` and
 * `expandViewContainer` put the whole `ListViewSchema` under `config`. The
 * object is rebuilt only when a def actually gained a translation, so a view
 * with none comes back with the very same `config` reference.
 *
 * ## [#20731] The catalog LOSES to an explicit override — ADR-0029 D9.2a
 *
 * The catalog (`objects.<object>._views.<viewKey>`) is the packaged
 * translation of the PACKAGED view. Consulting it first overwrote every
 * string authored on top of that view — measured: an org overlay on the
 * showcase's packaged `showcase_task.in_progress` (ADR-0126 Regime O, "yours
 * to edit directly") changed its label to `In Progress (edited-20680)`, the
 * metadata protocol's item and list reads both served the edit, an `en`
 * reader got it, and a `zh-CN` reader — admin or member, item or list — got
 * `进行中`, the catalog's translation of the label the package shipped.
 *
 * So every string here follows the rule {@link translateDashboard} and
 * {@link translateObject} follow, by the same comparison
 * ({@link valueOverridesPackagedBase}; ⛔ never a second one): the catalog
 * applies only while the served value still equals the one in
 * {@link TranslateDocumentOptions.packagedBase}, which the serving layer
 * supplies — the packaged view before any tenant overlay,
 * `getPackagedViewBase` on the metadata protocol, looked up by the served
 * view's registry identity (the qualified `<object>.<viewKey>` name, never the
 * bare key the catalog uses, which another object's view may share). The view
 * `label` and `description` are judged against the base's; each bulk-action
 * def's `label` / `confirmText` / `confirmLabel` and each of its params'
 * `label` / `help` / `placeholder` against the def and param the base carries
 * under the same `name` — the key the bundle addresses them by — and a def or
 * param the base does not carry was authored after the fact and counts as
 * diverged. No base supplied is the pre-#20731 behaviour, unchanged: the
 * catalog applies.
 *
 * ## [ADR-0159 D7] A view is a list
 *
 * A view serves lists only since @objectstack/spec 19: a form is a `form`
 * item, translated by {@link translateForm} from `forms.<name>`. The form
 * strings a view used to carry under `config` (`sections`, `title`,
 * `submitBehavior`) and their `_views.<viewKey>.title` / `.submitBehavior`
 * tails are no longer read here.
 */
export function translateView<T extends ViewLike>(
  view: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  const base = asRecord(opts?.packagedBase);
  const catalogs = labelCatalogs(bundle, opts);
  // A changed string reads the pair's catalog only, and falls back to its own
  // value: `resolveViewLabel` / `resolveViewDescription` answer the view's
  // own text on a miss.
  const label = resolveViewLabel(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', view.label)),
    view,
    opts,
  );
  const description = resolveViewDescription(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', view.description)),
    view,
    opts,
  );

  let config = view.config;
  const objectName = viewObjectName(view);
  if (config && typeof config === 'object' && catalogs.unchanged && objectName) {
    // The base's own `config` — `{}` when the base is known but carries none,
    // so every def on the served view then counts as authored.
    const packagedConfig = base === undefined ? undefined : asRecord(base.config) ?? {};
    const defs = translateBulkActionDefs(
      config.bulkActionDefs,
      catalogs,
      objectName,
      viewTranslationKey(view, objectName),
      opts,
      packagedConfig,
    );
    if (defs !== config.bulkActionDefs) config = { ...config, bulkActionDefs: defs };
  }

  return {
    ...view,
    label,
    ...(description !== undefined ? { description } : {}),
    ...(config !== view.config ? { config } : {}),
  };
}

/** Minimal `form` item shape consumed by {@link translateForm}. */
export interface FormLike {
  name: string;
  object: string;
  label?: string;
  description?: string;
  title?: string;
  sections?: unknown;
  submitBehavior?: unknown;
  [key: string]: any;
}

/** One string off `forms.<name>` (a path below it), across the locale chain. */
function lookupFormText(
  bundle: TranslationBundle | undefined,
  formName: string,
  path: readonly string[],
  opts: ResolveOptions | undefined,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    let node: any = (pickData(bundle, code) as { forms?: Record<string, unknown> } | undefined)?.forms?.[formName];
    for (const key of path) node = node?.[key];
    if (typeof node === 'string' && node.length > 0) return node;
  }
  return undefined;
}

/**
 * [ADR-0159 D8] Apply the active locale to a `form` item.
 *
 * Every string reads `forms.<name>`. The form tails a form defined in a view
 * had under `objects.<object>._views.<key>` (`title`, and the thank-you
 * panel's `submitBehavior`) were tombstoned in @objectstack/spec 19 and are
 * no longer read: the 19 conversion moves them to `forms.<name>`. Section
 * copy reads `forms.<name>.sections.<section>` first and keeps
 * `objects.<object>._sections.<section>` as its object-level default, key by
 * key ({@link translateFormSections}). The override rule is the view's:
 * a string authored on top of the packaged form keeps its text against the
 * catalog (ADR-0029 D9.2a, {@link valueOverridesPackagedBase}).
 */
export function translateForm<T extends FormLike>(
  form: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (typeof form.name !== 'string' || typeof form.object !== 'string') return form;
  const base = asRecord(opts?.packagedBase);
  const catalogs = labelCatalogs(bundle, opts);
  const name = form.name;
  const objectName = form.object;
  const own = (attr: 'label' | 'description'): string | undefined => {
    const value = form[attr];
    if (typeof value !== 'string' || value.length === 0) return undefined;
    return lookupFormText(catalogFor(catalogs, valueOverridesPackagedBase(base, attr, value)), name, [attr], opts);
  };
  const label = own('label');
  const description = own('description');
  let title: unknown = form.title;
  if (typeof form.title === 'string' && form.title.length > 0) {
    const catalog = catalogFor(catalogs, valueOverridesPackagedBase(base, 'title', form.title));
    title = lookupFormText(catalog, name, ['title'], opts) ?? form.title;
  }
  const submitBehavior = translateFormSubmitBehavior(
    form.submitBehavior,
    catalogs,
    (catalog, attr) => lookupFormText(catalog, name, ['submitBehavior', attr], opts),
    base,
  );
  const sections = catalogs.unchanged
    ? translateFormSections(form.sections, catalogs, formSectionObjectName(form, objectName), opts, base, name)
    : form.sections;
  if (label === undefined && description === undefined && title === form.title
    && submitBehavior === form.submitBehavior && sections === form.sections) {
    return form;
  }
  return {
    ...form,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(title !== form.title ? { title } : {}),
    ...(submitBehavior !== form.submitBehavior ? { submitBehavior } : {}),
    ...(sections !== form.sections ? { sections } : {}),
  };
}

/**
 * Apply the active locale to an action metadata document by overwriting
 * `label`, `description`, `confirmText`, `successMessage`, `disabledReason`,
 * `submitText` (for an action that declares `params`), `cancelText` (for an
 * action that declares `confirmText` or `params`), each declared
 * `outcomeMessages` entry, each declared notice's `title` / `body` (for an
 * action that declares `confirmText` or `params`), the `params[]` copy, the `resultDialog` copy and
 * the `preflight` panel's field labels with translated values when available. The
 * original document is not mutated; a shallow copy is returned.
 *
 * ## Why `description` and `params` are overlaid HERE
 *
 * They were declared and validated long before they were applied, and the
 * asymmetry is what made them expensive: `TranslationItemSchema` declares
 * `_actions.<action>.description` and `_actions.<action>.params.<param>.{label,
 * helpText, placeholder, options}`, and the translation linter validates BOTH —
 * `checkActionParams` even reports a param key the action does not declare, with
 * a did-you-mean naming the declared ones. An author had every reason to believe
 * the keys worked, and they parsed, and they linted, and they resolved to
 * nothing: a Chinese deployment got a Chinese button that opened an English form,
 * because an action's `description` is its dialog subtitle and `params[].label` /
 * `.placeholder` / `.helpText` are the entire parameter dialog.
 *
 * `params` is overlaid by the param's `name`, falling back to `field` — see
 * {@link ActionParamLike} for why that fallback is the linter's rule and not a
 * convenience.
 */
export function translateAction<T extends ActionLike>(
  action: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  const label = resolveActionLabel(bundle, action, opts);
  const description = lookupActionField(bundle, action, 'description', opts) ?? action.description;
  const confirmText = resolveActionConfirm(bundle, action, opts);
  const successMessage = resolveActionSuccess(bundle, action, opts);
  // [#26619] Display-only copy, overlaid exactly like `description`: the
  // bundle's sentence when there is one, else the authored value as written.
  const disabledReason = lookupActionField(bundle, action, 'disabledReason', opts) ?? action.disabledReason;
  // [#27944] The param dialog's button, overlaid like `description` — but only
  // for an action that opens that dialog, a non-empty `params`, the way
  // `resolveActionResultDialog` reads nothing for an action with no dialog.
  // `ActionSchema` refuses the key anywhere else, so the guard only decides
  // whether a bundle can give a button to a dialog that never opens: never.
  const submitText = Array.isArray(action.params) && action.params.length > 0
    ? lookupActionField(bundle, action, 'submitText', opts) ?? action.submitText
    : action.submitText;
  // [#28519] The dismiss button, overlaid the same way, for an action that
  // opens either dialog that carries it: the confirm dialog of a declared
  // `confirmText`, or the param dialog of a non-empty `params`. Judged on the
  // AUTHORED `confirmText`, the declaration `ActionSchema` judges the key
  // against, so a bundle cannot give a button to a dialog that never opens.
  const opensDialog = action.confirmText != null || (Array.isArray(action.params) && action.params.length > 0);
  const cancelText = opensDialog
    ? lookupActionField(bundle, action, 'cancelText', opts) ?? action.cancelText
    : action.cancelText;
  const outcomeMessages = resolveActionOutcomeMessages(bundle, action, opts);
  // [#39182] The notices either dialog draws, overlaid notice by notice for
  // the notices the action declares, and only for an action that opens one of
  // those dialogs, judged like `cancelText` above. The lookup reads the
  // action's one address across the locale chain.
  const notices = opensDialog && bundle
    ? overlayActionNotices(action.notices, (notice, leaf) => {
      for (const code of localeChain(opts)) {
        const candidate = actionTranslationNode(pickData(bundle, code), action)?.notices?.[notice]?.[leaf];
        if (typeof candidate === 'string' && candidate.length > 0) return candidate;
      }
      return undefined;
    })
    : action.notices;
  const resultDialog = resolveActionResultDialog(bundle, action, opts);
  // [#31885] The preflight panel's field labels, overlaid like the result
  // dialog's: only for the fields the action declares.
  const preflight = resolveActionPreflight(bundle, action, opts);
  const params = translateActionParams(action, bundle, opts);
  return {
    ...action,
    label,
    ...(description !== undefined ? { description } : {}),
    ...(confirmText !== undefined ? { confirmText } : {}),
    ...(successMessage !== undefined ? { successMessage } : {}),
    ...(disabledReason !== undefined ? { disabledReason } : {}),
    ...(submitText !== undefined ? { submitText } : {}),
    ...(cancelText !== undefined ? { cancelText } : {}),
    ...(outcomeMessages !== action.outcomeMessages ? { outcomeMessages } : {}),
    ...(notices !== action.notices ? { notices } : {}),
    ...(resultDialog !== undefined ? { resultDialog } : {}),
    ...(preflight !== action.preflight ? { preflight } : {}),
    ...(params !== action.params ? { params } : {}),
  };
}

/**
 * The dispatch table {@link translateMetadataDocument} routes on — and the one
 * declaration of "which metadata types get localized at all".
 *
 * It is a table rather than an `if` chain so the type list is readable as data
 * by callers that need to know the answer BEFORE calling. `@objectstack/rest`
 * needed exactly that and kept a hand-copied `TRANSLATABLE_META_TYPES` set
 * under a "keep in sync with the type dispatch" comment; it is now derived from
 * {@link TRANSLATABLE_METADATA_TYPES} instead, so adding a translator here
 * reaches the REST boundary with nothing else to remember (#3786) — beyond its
 * name in {@link TRANSLATED_METADATA_TYPE_NAMES}, which the type check asks for.
 */
type MetadataDocumentTranslator = (
  doc: any,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
) => any;

/**
 * The metadata types the dispatch table below translates, as data that names
 * no translator. {@link TRANSLATABLE_METADATA_TYPES} is built from THIS list,
 * not from the table's keys: a reader of the set (the console asks it before
 * every metadata read) would otherwise reach every translator and every schema
 * they read, and keep them all in its bundle. The table `satisfies` a record
 * keyed by exactly these names, so a translator added there without its name
 * here, or a name here with no translator, fails the type check.
 */
const TRANSLATED_METADATA_TYPE_NAMES = [
  'view',
  'action',
  'object',
  'app',
  'dashboard',
  'dataset',
  'page',
  'picklist',
  'position',
  'permission',
  'capability',
  'sharing_rule',
  'queue',
  'knowledge_source',
  'report',
  'book',
  'mapping',
  'form',
] as const;

const METADATA_DOCUMENT_TRANSLATORS: Readonly<Record<string, MetadataDocumentTranslator>> = {
  view: translateView,
  action: translateAction,
  object: translateObject,
  app: translateApp,
  dashboard: translateDashboard,
  // A dataset's measure labels are drawn on the dashboard, under every metric
  // tile and on every chart axis (#14253). Registering it HERE, with its name
  // in `TRANSLATED_METADATA_TYPE_NAMES` (the type check asks for both), is the
  // whole wiring — `TRANSLATABLE_METADATA_TYPES` is built from that list, and
  // `@objectstack/rest` reads the set.
  dataset: translateDataset,
  page: translatePage,
  picklist: translatePicklist,
  // The security catalog's two display surfaces: the console's `position-ref`
  // and `permission-ref` pickers list `GET /meta/position` and
  // `GET /meta/permission`, so registering here (and in the name list) is the
  // whole wiring.
  position: translatePosition,
  permission: translatePermissionSet,
  // The permission-set editors, the position page and every capability picker
  // read `GET /meta/capability`, so registering here (and in the name list) is
  // the whole wiring.
  capability: translateCapability,
  // The list of rules apps ship, its Clone dialog and the source column of a
  // record share read `GET /meta/sharing_rule`, so registering here (and in
  // the name list) is the whole wiring.
  sharing_rule: translateSharingRule,
  // Every console queue picker, the change-owner dialog and a queue member's
  // label read the declared queues from `GET /meta/queue`, so registering
  // here (and in the name list) is the whole wiring.
  queue: translateQueue,
  // A knowledge source's name and description, `GET /meta/knowledge_source`.
  // Its stored copy on the sync-state row is overlaid by the knowledge service.
  knowledge_source: translateKnowledgeSource,
  // The console's report index and report page both read `GET /meta/report`,
  // so registering here (and in the name list) is the whole wiring.
  report: translateReport,
  // A doc book's title and section titles: the console's docs portal builds
  // its sidebar from `GET /meta/book`, and the tree route translates the book
  // it resolves through this same table (`createMetaBookTreeAnswer`).
  book: translateBook,
  // A named import mapping's label: the console's import wizard offers each
  // mapping by label from `GET /meta/mapping`, so registering here (and in
  // the name list) is the whole wiring.
  mapping: translateMapping,
  // [ADR-0159 D8] A `form` item, translated from `forms.<name>`. The fallback
  // read of its old-shape `_views` tails left with their tombstones in
  // protocol 19.
  form: translateForm,
} satisfies Record<(typeof TRANSLATED_METADATA_TYPE_NAMES)[number], MetadataDocumentTranslator>;

/**
 * Metadata types whose user-facing labels {@link translateMetadataDocument}
 * localizes. Equal to the dispatch table's keys — the type check above holds
 * the two together — never restate it.
 */
export const TRANSLATABLE_METADATA_TYPES: ReadonlySet<string> = new Set<string>(TRANSLATED_METADATA_TYPE_NAMES);

/**
 * Generic metadata translator: dispatches to `translateView` /
 * `translateAction` based on metadata type. Returns the original document
 * unchanged for unrecognised types.
 *
 * @param type Canonical metadata type string (see `MetadataTypeSchema`).
 * @param doc The metadata document to translate.
 * @param bundle Translation bundle (typically loaded from the i18n service).
 * @param opts Locale + fallback chain, plus the packaged base document
 *   ({@link TranslateDocumentOptions.packagedBase}) when the serving layer can
 *   supply it.
 */
export function translateMetadataDocument(
  type: string,
  doc: any,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): any {
  if (!doc || typeof doc !== 'object') return doc;
  const translate = METADATA_DOCUMENT_TRANSLATORS[type];
  return translate ? translate(doc, bundle, opts) : doc;
}

// ────────────────────────────────────────────────────────────────────────────
// App metadata resolvers (label / description / navigation labels)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal navigation-node shape consumed by `translateApp`. */
export interface NavNodeLike {
  id?: string;
  label?: string;
  children?: NavNodeLike[];
  [key: string]: any;
}

/** Minimal app metadata shape consumed by `translateApp`. */
export interface AppLike {
  name: string;
  label?: string;
  description?: string;
  navigation?: NavNodeLike[];
  [key: string]: any;
}

function lookupAppAttr(
  bundle: TranslationBundle | undefined,
  appName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.apps?.[appName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupNavLabel(
  bundle: TranslationBundle | undefined,
  appName: string,
  navId: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.apps?.[appName]?.navigation?.[navId]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * The packaged base's navigation nodes and `areas` by `id` — the key
 * `apps.<app>.navigation.<id>` addresses either by, at any depth — with
 * {@link packagedPart}'s three answers per node: `undefined` for every id when
 * no base was supplied, `{}` for an id the known base does not carry (a node
 * authored after the fact), the packaged node otherwise. The first node of an
 * id, depth-first, wins; the walk stops at {@link MAX_NESTED_COMPONENT_DEPTH}
 * levels, since `children` is authored data.
 */
function packagedNavNodes(base: Record<string, unknown> | undefined): (id: string) => Record<string, unknown> | undefined {
  if (base === undefined) return () => undefined;
  const byId = new Map<string, Record<string, unknown>>();
  const visit = (nodes: unknown, depth: number): void => {
    if (!Array.isArray(nodes) || depth >= MAX_NESTED_COMPONENT_DEPTH) return;
    for (const raw of nodes) {
      const node = asRecord(raw);
      if (node === undefined) continue;
      if (typeof node.id === 'string' && !byId.has(node.id)) byId.set(node.id, node);
      visit(node.children, depth + 1);
    }
  };
  visit(base.navigation, 0);
  if (Array.isArray(base.areas)) {
    for (const raw of base.areas) {
      const area = asRecord(raw);
      if (area === undefined) continue;
      visit([area], 0);
      visit(area.navigation, 0);
    }
  }
  return (id) => byId.get(id) ?? {};
}

/**
 * Apply the active locale to an app metadata document — translates the app's
 * `label` / `description` and walks the (possibly nested) `navigation` tree,
 * replacing each node's `label` with `apps.<app>.navigation.<id>.label` when a
 * translation exists. The input document is not mutated.
 *
 * An app that splits its menu in `areas` is walked the same way: every
 * `areas[].navigation` tree, and each area's own `label`, whose key is the
 * area's `id` in that one `apps.<app>.navigation` map. An area has no
 * `keywords`, so it takes none.
 *
 * One exception: an area whose `label` equals the app's own. In a language that
 * does not translate the area, it takes the app's translated `label`. Splitting
 * an app's one menu makes such an area (objectstack#46246), and it reads as the
 * app does in every language without a second translation.
 *
 * Translation keys are addressed by the stable navigation-node `id`
 * (e.g. `group_overview`, `nav_users`) — the same flat keyspace used by the
 * `apps.<app>.navigation` map, regardless of tree depth.
 *
 * ## An override's own text — ADR-0146 D2
 *
 * An app is overridable from its base's paired `.custom` package, and the
 * catalog translates the BASE's text. So every string here follows
 * {@link labelCatalogs}' order, judged against
 * {@link TranslateDocumentOptions.packagedBase} by
 * {@link valueOverridesPackagedBase}: the app's `label` and `description`
 * against the base's, the `label` of each navigation node and of each area
 * against the base's node or area of the same `id`
 * ({@link packagedNavNodes}). A string the override changed reads only the
 * pair's translations and otherwise keeps its own text; a string it left alone
 * takes the pair's translation, then the base's. No base supplied: the catalog
 * applies to every string, as before. An area that bears the app's name (above)
 * reads the app's `label` too, in the catalog that string is judged to have.
 *
 * ## A navigation node's `keywords` — the add rule
 *
 * A node's search aliases are its own source-language `keywords` plus the
 * reader's locale's `apps.<app>.navigation.<id>.keywords`, never one in place
 * of the other ({@link mergeNavKeywords}), so the served app already carries
 * the match set the command palette reads.
 */
export function translateApp<T extends AppLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const appName = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (!appName || !catalogs.unchanged) return doc;

  const base = asRecord(opts?.packagedBase);
  const label = lookupAppAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), appName, 'label', opts,
  ) ?? doc.label;
  const description = lookupAppAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', doc.description)), appName, 'description', opts,
  ) ?? doc.description;
  const packagedNode = packagedNavNodes(base);

  /** The label the catalog gives the entry or area `id`, against the base's own text for that id. */
  const navLabel = (id: string, ownLabel: unknown): string | undefined =>
    lookupNavLabel(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedNode(id), 'label', ownLabel)), appName, id, opts,
    );

  const translateNav = (node: NavNodeLike): NavNodeLike => {
    if (!node || typeof node !== 'object') return node;
    const next: NavNodeLike = { ...node };
    if (typeof node.id === 'string') {
      const translated = navLabel(node.id, node.label);
      if (translated) next.label = translated;
      const navId = node.id;
      const keywords = mergeNavKeywords(
        node.keywords,
        localeChain(opts).map((code) => pickData(catalogs.unchanged, code)?.apps?.[appName]?.navigation?.[navId]),
      );
      if (keywords) next.keywords = keywords;
    }
    if (Array.isArray(node.children)) {
      next.children = node.children.map(translateNav);
    }
    return next;
  };

  const navigation = Array.isArray(doc.navigation)
    ? doc.navigation.map(translateNav)
    : doc.navigation;

  /**
   * The label of an area that bears the app's name: in each language of the
   * chain its own translation, then the app's, so a copy of the authored text
   * in a fallback language never comes before the app's name in the reader's.
   */
  const areaNamedAsApp = (id: unknown, ownLabel: string): string | undefined => {
    const own = typeof id === 'string' ? catalogFor(catalogs, valueOverridesPackagedBase(packagedNode(id), 'label', ownLabel)) : undefined;
    const app = catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label));
    for (const code of localeChain(opts)) {
      for (const candidate of [
        typeof id === 'string' && own ? pickData(own, code)?.apps?.[appName]?.navigation?.[id]?.label : undefined,
        app ? pickData(app, code)?.apps?.[appName]?.label : undefined,
      ]) {
        if (typeof candidate === 'string' && candidate.length > 0) return candidate;
      }
    }
    return undefined;
  };

  const translateArea = (area: NavNodeLike): NavNodeLike => {
    if (!area || typeof area !== 'object') return area;
    const translated =
      typeof area.label === 'string' && area.label === doc.label
        ? areaNamedAsApp(area.id, area.label)
        : typeof area.id === 'string'
          ? navLabel(area.id, area.label)
          : undefined;
    return {
      ...area,
      ...(translated ? { label: translated } : {}),
      ...(Array.isArray(area.navigation) ? { navigation: area.navigation.map(translateNav) } : {}),
    };
  };
  const areas = Array.isArray(doc.areas) ? doc.areas.map(translateArea) : doc.areas;

  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(navigation !== undefined ? { navigation } : {}),
    ...(areas !== undefined ? { areas } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Dashboard metadata resolvers (label / description / widget titles)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal widget shape consumed by `translateDashboard`. */
export interface WidgetLike {
  id?: string;
  title?: string;
  description?: string;
  /**
   * The widget options bag (`DashboardWidgetOptionsSchema`). `translateDashboard`
   * writes nothing into it and carries it through untouched. It used to
   * overlay `description` here — the metric sub-caption, from a
   * `dashboards.<name>.widgets.<id>.subCaption` entry — until ruling C on
   * objectui#11389 retired the sub-caption at both ends: a widget keeps one
   * authored description, `widget.description`.
   */
  options?: Record<string, any>;
  [key: string]: any;
}

/**
 * Minimal global-filter shape consumed by `translateDashboard`
 * (`GlobalFilterSchema`, #16772).
 */
export interface GlobalFilterLike {
  /**
   * `GlobalFilterSchema.name` — the stable filter key, declared as defaulting
   * to `field`. The bundle addresses the filter by whichever of the two the
   * document carries first: see {@link globalFilterKey}.
   */
  name?: string;
  field?: string;
  /** `I18nLabelSchema` — a plain string OR an inline locale map. */
  label?: unknown;
  /** Static options — `value` is `string | number | boolean`, `label` an `I18nLabelSchema`. */
  options?: Array<{ value?: unknown; label?: unknown; [key: string]: any }>;
  [key: string]: any;
}

/** Minimal dashboard metadata shape consumed by `translateDashboard`. */
export interface DashboardLike {
  name: string;
  label?: string;
  description?: string;
  widgets?: WidgetLike[];
  globalFilters?: GlobalFilterLike[];
  [key: string]: any;
}

/**
 * The key `dashboards.<name>.globalFilters.<key>` addresses a filter by —
 * its `name`, else its `field`. Not a lenient fallback: `GlobalFilterSchema`
 * declares `name` as *"Stable filter name (variable key); defaults to
 * field"*, so a filter that authors no `name` IS keyed by its `field`
 * everywhere the platform reads it (widget `filterBindings`, the published
 * `page.<name>` variable), and the bundle follows the same declaration.
 * `undefined` for a filter carrying neither, which is off-spec (`field` is
 * required) and passes through untranslated.
 */
export function globalFilterKey(filter: Pick<GlobalFilterLike, 'name' | 'field'>): string | undefined {
  if (typeof filter.name === 'string' && filter.name.length > 0) return filter.name;
  if (typeof filter.field === 'string' && filter.field.length > 0) return filter.field;
  return undefined;
}

function lookupGlobalFilterLabel(
  bundle: TranslationBundle | undefined,
  dashboardName: string,
  filterKey: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate =
      pickData(bundle, code)?.dashboards?.[dashboardName]?.globalFilters?.[filterKey]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupGlobalFilterOption(
  bundle: TranslationBundle | undefined,
  dashboardName: string,
  filterKey: string,
  optionValue: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate =
      pickData(bundle, code)?.dashboards?.[dashboardName]?.globalFilters?.[filterKey]?.options?.[optionValue];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/** A plain (non-array) object, or `undefined`. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A global-filter option value the bundle can address (`String(value)`). */
function isOptionValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/**
 * [#20680] The packaged counterpart of one addressable part of a translated
 * document — a dashboard's widget, global filter or filter option; a view's
 * bulk-action def or its param (#20731), a form view's section (#23632) or one
 * of that section's entries —
 * found in `parent[key]` (an array) by the key the bundle addresses it by.
 *
 * Three answers, and the difference between the first two is the point:
 *
 *  - `undefined` when `parent` is unknown — no packaged base was supplied, so
 *    nothing may be inferred and the catalog keeps applying
 *    ({@link valueOverridesPackagedBase} answers `false` for it);
 *  - `{}` when the base IS known but carries no such part — the part was
 *    authored after the fact (a widget the tenant added), so every string on
 *    it counts as diverged, as a scalar the packaged object never declared
 *    does under #8284;
 *  - the packaged part itself otherwise.
 *
 * One finder for both translators ({@link translateDashboard},
 * {@link translateView}), as there is one comparison behind them.
 */
function packagedPart(
  parent: Record<string, unknown> | undefined,
  key:
    | 'widgets' | 'globalFilters' | 'options' | 'bulkActionDefs' | 'params' | 'sections' | 'fields' | 'blocks'
    | 'dimensions' | 'measures' | 'groups' | 'items' | 'tabs',
  matches: (candidate: Record<string, any>) => boolean,
): Record<string, unknown> | undefined {
  if (parent === undefined) return undefined;
  const list = parent[key];
  if (!Array.isArray(list)) return {};
  for (const candidate of list) {
    const record = asRecord(candidate);
    if (record !== undefined && matches(record)) return record;
  }
  return {};
}

/**
 * The packaged counterpart of one served FIELD of an object, with the same
 * three answers as {@link packagedPart}: `undefined` when no packaged base was
 * supplied, `{}` when the base is known but declares no such field (a field
 * authored after the fact — a tenant overlay's, or one of tenant provenance;
 * a field a code extender adds is carried by the base the serving layer
 * supplies, see {@link TranslateDocumentOptions.packagedBase}), and the
 * packaged field otherwise.
 *
 * A separate finder only because a field map is a record keyed by field name
 * (the canonical shape) where {@link packagedPart} walks an array; the array
 * shape some reads flatten to is matched by `name`, as `translateObject`
 * itself accepts both.
 */
function packagedObjectField(
  packagedObject: Record<string, unknown> | undefined,
  fieldName: string,
): Record<string, unknown> | undefined {
  if (packagedObject === undefined) return undefined;
  const fields = packagedObject.fields;
  if (Array.isArray(fields)) {
    for (const candidate of fields) {
      const record = asRecord(candidate);
      if (record !== undefined && record.name === fieldName) return record;
    }
    return {};
  }
  const map = asRecord(fields);
  if (map === undefined || !Object.prototype.hasOwnProperty.call(map, fieldName)) return {};
  return asRecord(map[fieldName]) ?? {};
}

/**
 * Overlay `dashboards.<name>.globalFilters.<key>.{label,options.<value>}`
 * onto one authored filter (#16772). Returns the input object itself when
 * nothing resolved, so `translateDashboard` can tell "untouched" from
 * "rebuilt" by identity and leave `globalFilters` off the copy when no filter
 * moved.
 *
 * `packagedFilter` is the same filter in the dashboard's packaged base
 * ({@link packagedPart}); a label that diverged from it is authored
 * and keeps its value (#20680, see {@link translateDashboard}).
 */
function translateGlobalFilter(
  filter: GlobalFilterLike,
  catalogs: LabelCatalogs,
  dashboardName: string,
  opts: ResolveOptions | undefined,
  packagedFilter: Record<string, unknown> | undefined,
): GlobalFilterLike {
  const key = globalFilterKey(filter);
  if (key === undefined) return filter;

  let next = filter;
  const label = lookupGlobalFilterLabel(
    catalogFor(catalogs, valueOverridesPackagedBase(packagedFilter, 'label', filter.label)),
    dashboardName, key, opts,
  );
  if (label !== undefined) next = { ...next, label };

  if (Array.isArray(filter.options)) {
    let changed = false;
    const options = filter.options.map((option) => {
      if (!option || typeof option !== 'object') return option;
      const { value } = option;
      // The record key is the option value spelled as a string — the schema
      // declares `value` as `string | number | boolean`, so `String(value)`
      // is the one spelling every value has; `null`/`undefined`/objects have
      // no such spelling and are left alone.
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return option;
      const packagedOption = packagedPart(
        packagedFilter,
        'options',
        (candidate) => isOptionValue(candidate.value) && String(candidate.value) === String(value),
      );
      const translated = lookupGlobalFilterOption(
        catalogFor(catalogs, valueOverridesPackagedBase(packagedOption, 'label', option.label)),
        dashboardName, key, String(value), opts,
      );
      if (translated === undefined) return option;
      changed = true;
      return { ...option, label: translated };
    });
    if (changed) next = { ...next, options };
  }
  return next;
}

function lookupDashboardAttr(
  bundle: TranslationBundle | undefined,
  name: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.dashboards?.[name]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/** One widget's entry in one locale's catalog, `dashboards.<name>.widgets.<id>`. */
type WidgetCatalogEntry = NonNullable<NonNullable<NonNullable<TranslationData['dashboards']>[string]['widgets']>[string]>;

function lookupWidgetText(
  bundle: TranslationBundle | undefined,
  dashboardName: string,
  widgetId: string,
  read: (entry: WidgetCatalogEntry) => unknown,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.dashboards?.[dashboardName]?.widgets?.[widgetId];
    const candidate = entry && read(entry);
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Overlay `dashboards.<name>.widgets.<id>.emptyState.{title,message,link.label}`
 * onto one widget's authored `emptyState`. Only a text the author wrote is
 * translated: an entry never adds a heading, a message or a link the document
 * does not carry. Each of the three is judged against its own packaged
 * counterpart and read as a widget title is ({@link slotRead}). Returns the
 * input itself when nothing resolved.
 */
function translateWidgetEmptyState(
  emptyState: unknown,
  catalogs: LabelCatalogs,
  dashboardName: string,
  widgetId: string,
  opts: TranslateDocumentOptions | undefined,
  packagedWidget: Record<string, unknown> | undefined,
): unknown {
  const authored = asRecord(emptyState);
  if (authored === undefined) return emptyState;
  // `{}` for a base that is known and carries no such part: it was authored later.
  const packaged = packagedWidget && (asRecord(packagedWidget.emptyState) ?? {});
  const read = (
    base: Record<string, unknown> | undefined,
    owner: Record<string, unknown>,
    key: string,
    entryOf: (entry: WidgetCatalogEntry) => unknown,
  ): string | undefined => {
    if (owner[key] === undefined || owner[key] === '') return undefined;
    const slot = slotRead(catalogs, base, key, owner[key], opts);
    return lookupWidgetText(slot.bundle, dashboardName, widgetId, entryOf, slot.opts);
  };

  const title = read(packaged, authored, 'title', (entry) => entry.emptyState?.title);
  const message = read(packaged, authored, 'message', (entry) => entry.emptyState?.message);
  const link = asRecord(authored.link);
  const linkLabel = link && read(
    packaged && (asRecord(packaged.link) ?? {}), link, 'label', (entry) => entry.emptyState?.link?.label,
  );
  if (title === undefined && message === undefined && linkLabel === undefined) return emptyState;
  return {
    ...authored,
    ...(title !== undefined ? { title } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(linkLabel !== undefined ? { link: { ...link, label: linkLabel } } : {}),
  };
}

/**
 * Apply the active locale to a dashboard metadata document — translates the
 * dashboard's `label` / `description` and each widget's `title` /
 * `description` / `emptyState` against `dashboards.<name>.widgets.<id>.*`.
 * The input document is not mutated.
 *
 * A widget's `options` bag is carried through untouched: nothing here writes
 * into it. The metric sub-caption — a `subCaption` bundle entry overlaid onto
 * `options.description` — was retired at both ends by ruling C on
 * objectui#11389 (reversing #5428 item 4); the bundle key is a tombstone and a
 * widget keeps one authored description, `widget.description`.
 *
 * Global filters are translated too (#16772), against
 * `dashboards.<name>.globalFilters.<key>.label` and
 * `.options.<value>` — the filter bar draws directly above the widget titles,
 * and before this it was the one strip of the dashboard no bundle could
 * reach. The key is the filter's `name`, else its `field`
 * ({@link globalFilterKey}); an option is matched by its `value` spelled as
 * a string. Only filters the bundle actually addresses are rebuilt, and
 * `globalFilters` is left off the copy entirely when none moved, so a
 * dashboard without filters gains no invented key.
 *
 * ## [#20680] The catalog LOSES to an explicit override — ADR-0029 D9.2a
 *
 * The catalog is keyed by dashboard name and widget id, and it is the
 * packaged translation of the PACKAGED declaration. Consulting it first
 * overwrote every string authored on top of that declaration — measured: an
 * org overlay on the platform's own `system_overview` (ADR-0126 Regime O,
 * "yours to edit directly") published `200`, `?layers=true` showed it as
 * effective, the metadata protocol's item and list reads both returned it,
 * and the `/meta` item and list doors — the list is what the console draws
 * the board from — kept serving the shipped widget title, because
 * `platform-objects` ships an `en` bundle whose `widgets.<id>.title` repeats
 * it. A dashboard whose bundle carries no widget titles (the showcase
 * control) served the same overlay correctly.
 *
 * So every translatable string here follows the one sentence ADR-0029 D9.2a
 * records for both object layers — *an explicit override beats a packaged
 * default* — by the same comparison #8284 was ruled on: the catalog applies
 * only while the served value still equals the one in
 * {@link TranslateDocumentOptions.packagedBase}, which the serving layer
 * supplies (the packaged dashboard declaration, before any tenant overlay —
 * `getPackagedDashboardBase` on the metadata protocol). Each string is judged
 * against ITS packaged counterpart, found by the key the bundle addresses it
 * by (widget `id`, filter key, option `value`), so an edited widget title
 * leaves every other widget translated; a widget, filter or option the base
 * does not carry was authored after the fact and counts as diverged (the
 * object rule's "a base that declares no such scalar"). No base supplied is
 * the pre-#20680 behaviour, unchanged: the catalog applies.
 *
 * [#36373] A widget `title` written as an inline locale map whose entry for
 * the requested locale differs from the base's counts as changed too
 * ({@link slotRead}), so the base's translation never replaces it.
 */
export function translateDashboard<T extends DashboardLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const name = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (!name || !catalogs.unchanged) return doc;

  const base = asRecord(opts?.packagedBase);
  const label = lookupDashboardAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), name, 'label', opts,
  ) ?? doc.label;
  const description = lookupDashboardAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', doc.description)), name, 'description', opts,
  ) ?? doc.description;

  let globalFilters: GlobalFilterLike[] | undefined;
  if (Array.isArray(doc.globalFilters)) {
    let changed = false;
    const rebuilt = doc.globalFilters.map((filter) => {
      if (!filter || typeof filter !== 'object') return filter;
      const key = globalFilterKey(filter);
      const packagedFilter = packagedPart(
        base,
        'globalFilters',
        (candidate) => key !== undefined && globalFilterKey(candidate) === key,
      );
      const next = translateGlobalFilter(filter, catalogs, name, opts, packagedFilter);
      if (next !== filter) changed = true;
      return next;
    });
    if (changed) globalFilters = rebuilt;
  }

  const widgets = Array.isArray(doc.widgets)
    ? doc.widgets.map((w) => {
        if (!w || typeof w !== 'object' || typeof w.id !== 'string') return w;
        const next: WidgetLike = { ...w };
        const packagedWidget = packagedPart(base, 'widgets', (candidate) => candidate.id === w.id);
        // A widget title's inline entry for the requested locale, where it is
        // the customer's text, counts as changed (`translateReport`'s rule):
        // the pair's translation for that locale still answers first, the
        // base's never.
        const titleRead = slotRead(catalogs, packagedWidget, 'title', w.title, opts);
        const title = lookupWidgetText(titleRead.bundle, name, w.id, (entry) => entry.title, titleRead.opts);
        if (title) next.title = title;
        const desc = lookupWidgetText(
          catalogFor(catalogs, valueOverridesPackagedBase(packagedWidget, 'description', w.description)),
          name, w.id, (entry) => entry.description, opts,
        );
        if (desc) next.description = desc;
        if (w.emptyState !== undefined) {
          next.emptyState = translateWidgetEmptyState(w.emptyState, catalogs, name, w.id, opts, packagedWidget);
        }
        return next;
      })
    : doc.widgets;

  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(widgets !== undefined ? { widgets } : {}),
    ...(globalFilters !== undefined ? { globalFilters } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Dataset metadata resolver (label / description / dimension + measure labels)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal dimension/measure shape consumed by {@link translateDataset}. */
export interface DatasetMemberLike {
  /** `DatasetDimensionSchema.name` / `DatasetMeasureSchema.name`. */
  name?: string;
  /** `I18nLabelSchema` — a plain string OR an inline locale map (#5728). */
  label?: unknown;
  /** `I18nLabelSchema` — the member's business definition (ADR-0149 D1). */
  description?: unknown;
  [key: string]: unknown;
}

/** Minimal dataset metadata shape consumed by {@link translateDataset}. */
export interface DatasetLike {
  name: string;
  label?: unknown;
  description?: unknown;
  dimensions?: DatasetMemberLike[];
  measures?: DatasetMemberLike[];
  [key: string]: any;
}

function lookupDatasetAttr(
  bundle: TranslationBundle | undefined,
  name: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.datasets?.[name]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/** The dropped labels already logged in this process, at most {@link DROPPED_LABEL_LOG_LIMIT}. */
const loggedDroppedLabels = new Set<string>();
const DROPPED_LABEL_LOG_LIMIT = 500;

/**
 * [#48415] Log, once per process, a translated dataset member label that is not
 * served because another member lists it as a synonym. A dataset save says so to
 * its author (`dataset-synonym-hides-translated-label`, `@objectstack/lint`);
 * this line covers a clash that no save made, such as a package upgrade that
 * adds the synonym. Every read comes through here, hence the set, and the limit
 * keeps both the set and the log bounded.
 */
function warnDroppedDatasetLabel(label: string, holder: NonNullable<ReturnType<typeof datasetSynonymHolder>>): void {
  const line = `[i18n] ${label} is not served: it is the synonym "${holder.synonym}" of ${holder.group} "${holder.name}", and a word answers to one member. Translate the label with another word, or remove the synonym.`;
  if (loggedDroppedLabels.size >= DROPPED_LABEL_LOG_LIMIT || loggedDroppedLabels.has(line)) return;
  loggedDroppedLabels.add(line);
  console.warn(line);
}

/**
 * `datasets.<name>.{dimensions,measures}.<member>.{label,description}` — the
 * member's `label`, and since ADR-0149 D1 its `description` (a business
 * definition, display text like the label; its `synonyms` are match input and
 * have no key).
 *
 * A translation `DatasetSchema` refuses in the member's place is read as no
 * entry: the next locale of the chain answers, else the text as written. That
 * is a `description` over the schema's limit, and a `label` that is another
 * member's synonym ({@link datasetSynonymHolder}). The served dataset is parsed
 * again before a query runs, so either one would take every number of the
 * dataset away from the readers of that one language.
 */
function lookupDatasetMemberAttr(
  bundle: TranslationBundle | undefined,
  dataset: DatasetLike,
  group: 'dimensions' | 'measures',
  memberName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate =
      pickData(bundle, code)?.datasets?.[dataset.name]?.[group]?.[memberName]?.[attr];
    if (typeof candidate !== 'string' || candidate.length === 0) continue;
    if (attr === 'description' && candidate.length > DATASET_MEMBER_DESCRIPTION_MAX_LENGTH) continue;
    const holder = attr === 'label' ? datasetSynonymHolder(dataset, group, memberName, candidate) : undefined;
    if (holder) {
      warnDroppedDatasetLabel(`dataset "${dataset.name}": the ${code} label "${candidate}" of ${group} "${memberName}"`, holder);
      continue;
    }
    return candidate;
  }
  return undefined;
}

/**
 * Overlay the bundle's labels and descriptions onto a dataset's
 * `dimensions[]` / `measures[]`, returning the SAME array reference when
 * nothing matched. Each string of each member is judged against the packaged
 * base's member of the same `name` ({@link packagedPart}) —
 * {@link translateDataset}'s rule, one level down.
 */
function translateDatasetMembers(
  dataset: DatasetLike,
  catalogs: LabelCatalogs,
  group: 'dimensions' | 'measures',
  opts: ResolveOptions | undefined,
  base: Record<string, unknown> | undefined,
): unknown {
  const members: unknown = dataset[group];
  if (!Array.isArray(members)) return members;
  let changed = false;
  const next = members.map((raw) => {
    const member = raw as DatasetMemberLike;
    if (!member || typeof member !== 'object' || typeof member.name !== 'string' || member.name.length === 0) {
      return raw;
    }
    const memberName = member.name;
    const packagedMember = packagedPart(base, group, (candidate) => candidate.name === memberName);
    const label = lookupDatasetMemberAttr(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedMember, 'label', member.label)),
      dataset, group, memberName, 'label', opts,
    );
    const description = lookupDatasetMemberAttr(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedMember, 'description', member.description)),
      dataset, group, memberName, 'description', opts,
    );
    if (label === undefined && description === undefined) return raw;
    changed = true;
    return {
      ...member,
      ...(label !== undefined ? { label } : {}),
      ...(description !== undefined ? { description } : {}),
    };
  });
  return changed ? next : members;
}

/**
 * Apply the active locale to a dataset metadata document — translates the
 * dataset's `label` / `description` and each dimension's and measure's `label`
 * and `description` against
 * `datasets.<name>.{dimensions,measures}.<member>.{label,description}`. The
 * input document is not mutated. A member's `synonyms` are never translated:
 * they are match input in every language at once (ADR-0149 D1).
 *
 * ## Why a dataset needs this at all
 *
 * A dataset reads like a back-office definition, but a measure label is drawn
 * ON THE DASHBOARD — under every metric tile and on every chart axis. Before
 * this, `dataset` was neither in {@link TRANSLATABLE_METADATA_TYPES} nor
 * addressed by any bundle group, so a fully translated dashboard rendered
 * Chinese tile titles with `Untouched > 14 days` directly beneath them
 * (#14253).
 *
 * Registering the translator in {@link METADATA_DOCUMENT_TRANSLATORS}, with
 * its name in {@link TRANSLATED_METADATA_TYPE_NAMES} (the type check refuses
 * one without the other), is the whole wiring: `TRANSLATABLE_METADATA_TYPES`
 * is built from that list, and `@objectstack/rest` reads the set, so the REST
 * boundary follows with nothing else to remember (#3786).
 *
 * ## Writes only where the bundle answered
 *
 * `Dataset.label` / `.description` and the member labels and descriptions are `I18nLabelSchema`,
 * so an author may already have written an inline `{ en, 'zh-CN' }` map (#5728).
 * Overwriting one with a resolved string would flatten a four-language label
 * down to one, so — exactly as `translatePage` does — a key the bundle does not
 * carry leaves the authored value untouched, and the arrays keep their identity
 * when nothing matched.
 *
 * ## An override's own text — ADR-0146 D2
 *
 * A dataset is overridable from its base's paired `.custom` package, and the
 * catalog translates the BASE's text. So every string here follows
 * {@link labelCatalogs}' order, judged against
 * {@link TranslateDocumentOptions.packagedBase} by
 * {@link valueOverridesPackagedBase}: `label` and `description` against the
 * base's, each dimension's and measure's `label` and `description` against the
 * base's member of the same `name`. A string the override changed reads only the pair's
 * translations and otherwise keeps its own text; a string it left alone takes
 * the pair's translation, then the base's. An inline locale map is never
 * "changed" (the comparison reads strings only), so the catalog keeps the
 * reading it has today. No base supplied: the catalog applies, as before.
 */
export function translateDataset<T extends DatasetLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const name = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (!name || !catalogs.unchanged) return doc;

  const base = asRecord(opts?.packagedBase);
  const label = lookupDatasetAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), name, 'label', opts,
  );
  const description = lookupDatasetAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', doc.description)), name, 'description', opts,
  );
  const dimensions = translateDatasetMembers(doc, catalogs, 'dimensions', opts, base);
  const measures = translateDatasetMembers(doc, catalogs, 'measures', opts, base);

  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(dimensions !== doc.dimensions ? { dimensions } : {}),
    ...(measures !== doc.measures ? { measures } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Security catalog resolvers (position / permission set / capability / sharing rule / queue: label + description)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal shape of a security-catalog document — a position, a permission set, a capability, a declared sharing rule or a declared queue. */
export interface SecurityCatalogItemLike {
  name: string;
  label?: string;
  description?: string;
  [key: string]: any;
}

/**
 * The bundle groups addressing a security-catalog document, by its own name,
 * and the one other group of the same face (`label` and `description`).
 */
type SecurityCatalogGroup = 'positions' | 'permissions' | 'capabilities' | 'sharingRules' | 'queues' | 'knowledgeSources';

function lookupSecurityCatalogAttr(
  bundle: TranslationBundle | undefined,
  group: SecurityCatalogGroup,
  name: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.[group]?.[name]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function translateSecurityCatalogItem<T extends SecurityCatalogItemLike>(
  group: SecurityCatalogGroup,
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const name = doc.name;
  if (typeof name !== 'string' || name.length === 0 || !bundle) return doc;
  const label = lookupSecurityCatalogAttr(bundle, group, name, 'label', opts);
  const description = lookupSecurityCatalogAttr(bundle, group, name, 'description', opts);
  if (label === undefined && description === undefined) return doc;
  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

/**
 * Apply the active locale to a position metadata document — its `label` and
 * `description` against `positions.<name>.label` / `.description`. The input
 * document is not mutated, and it comes back as the same reference when the
 * bundle carries neither key.
 *
 * A position is what an admin assigns a person to and what an approval step
 * waits on, so it is read next to object, app and flow labels the same bundle
 * translates. Registered in {@link METADATA_DOCUMENT_TRANSLATORS}, so the REST
 * boundary localizes every served position (`GET /meta/position`, the list the
 * console's `position-ref` picker draws) with nothing else to remember.
 */
export function translatePosition<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('positions', doc, bundle, opts);
}

/**
 * Apply the active locale to a permission-set metadata document — its `label`
 * and `description` against `permissions.<name>.label` / `.description` (the
 * group is spelled as the stack spells the collection). Same posture as
 * {@link translatePosition}: no mutation, the same reference when nothing
 * matched, and registered so `GET /meta/permission` (the `permission-ref`
 * picker's list) is localized at the REST boundary.
 */
export function translatePermissionSet<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('permissions', doc, bundle, opts);
}

/**
 * Apply the active locale to a capability — its `label` and `description`
 * against `capabilities.<name>.label` / `.description`. Same posture as
 * {@link translatePosition}: no mutation, the same reference when nothing
 * matched, and registered so `GET /meta/capability` is localized at the REST
 * boundary.
 *
 * The console names the platform's own capabilities from its locale packs
 * (#41608) and reads the served text only for the rest.
 */
export function translateCapability<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('capabilities', doc, bundle, opts);
}

/**
 * Apply the active locale to a declared sharing rule — its `label` and
 * `description` against `sharingRules.<name>.label` / `.description`. Same
 * posture as {@link translatePosition}: no mutation, the same reference when
 * nothing matched, and registered so `GET /meta/sharing_rule` is localized at
 * the REST boundary.
 *
 * Only a DECLARED rule is this document. An organization's own rule is a
 * `sys_sharing_rule` row, whose label is data and is never looked up in a
 * bundle.
 */
export function translateSharingRule<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('sharingRules', doc, bundle, opts);
}

/**
 * Apply the active locale to a declared ownership queue — its `label` and
 * `description` against `queues.<name>.label` / `.description`. Same posture as
 * {@link translatePosition}: no mutation, the same reference when nothing
 * matched, and registered so `GET /meta/queue` (the declared half of every
 * console queue picker) is localized at the REST boundary.
 *
 * Only a DECLARED queue is this document. An organization's own queue is a
 * `sys_queue` row, whose label is data and is never looked up in a bundle.
 */
export function translateQueue<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('queues', doc, bundle, opts);
}

/**
 * Apply the active locale to a knowledge source — its `label` and
 * `description` against `knowledgeSources.<name>.label` / `.description`. Same
 * posture as {@link translatePosition}: no mutation, the same reference when
 * nothing matched, and registered so `GET /meta/knowledge_source` is localized
 * at the REST boundary. The knowledge service reads it too, for the source's
 * name on its sync-state row.
 */
export function translateKnowledgeSource<T extends SecurityCatalogItemLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  return translateSecurityCatalogItem('knowledgeSources', doc, bundle, opts);
}

// ────────────────────────────────────────────────────────────────────────────
// Doc-book resolver (label + description + group labels)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal book-group shape consumed by {@link translateBook}. */
export interface BookGroupLike {
  key?: string;
  label?: string;
  [key: string]: any;
}

/** Minimal doc-book shape consumed by {@link translateBook}. */
export interface BookLike {
  name: string;
  label?: string;
  description?: string;
  groups?: BookGroupLike[];
  [key: string]: any;
}

function lookupBookAttr(
  bundle: TranslationBundle | undefined,
  bookName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.books?.[bookName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupBookGroupLabel(
  bundle: TranslationBundle | undefined,
  bookName: string,
  groupKey: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.books?.[bookName]?.groups?.[groupKey]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Apply the active locale to a doc-book metadata document — its `label` and
 * `description` against `books.<name>.label` / `.description`, and each
 * group's `label` against `books.<name>.groups.<key>.label`, addressed by the
 * group's stable `key` as an app's navigation node is by its `id`. The input
 * document is not mutated; it comes back as the same reference when the
 * bundle carries none of its keys, and a key the bundle does not carry leaves
 * the authored string.
 *
 * Registered in {@link METADATA_DOCUMENT_TRANSLATORS}, so the REST boundary
 * localizes every served book (`GET /meta/book`, list and item — the list the
 * console's docs portal builds its sidebar from), and the book tree route
 * (`GET /meta/book/:name/tree`) translates the book it resolves through the
 * same table before the spine is rendered.
 *
 * ## An override's own text — ADR-0146 D2
 *
 * A book is overridable from its base's paired `.custom` package, and the
 * catalog translates the BASE's text. So every string here follows
 * {@link labelCatalogs}' order, judged against
 * {@link TranslateDocumentOptions.packagedBase} by
 * {@link valueOverridesPackagedBase}: `label` and `description` against the
 * base's, each group's `label` against the base's group of the same `key`. A
 * string the override changed reads only the pair's translations and
 * otherwise keeps its own text; a string it left alone takes the pair's
 * translation, then the base's. No base supplied: the catalog applies, as
 * before.
 */
export function translateBook<T extends BookLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const bookName = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (typeof bookName !== 'string' || bookName.length === 0 || !catalogs.unchanged) return doc;
  const base = asRecord(opts?.packagedBase);
  const label = lookupBookAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), bookName, 'label', opts,
  );
  const description = lookupBookAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', doc.description)), bookName, 'description', opts,
  );
  let groupsMoved = false;
  const groups = Array.isArray(doc.groups)
    ? doc.groups.map((group) => {
      if (!group || typeof group !== 'object' || typeof group.key !== 'string') return group;
      const groupKey = group.key;
      const packagedGroup = packagedPart(base, 'groups', (candidate) => candidate.key === groupKey);
      const translated = lookupBookGroupLabel(
        catalogFor(catalogs, valueOverridesPackagedBase(packagedGroup, 'label', group.label)),
        bookName, groupKey, opts,
      );
      if (translated === undefined) return group;
      groupsMoved = true;
      return { ...group, label: translated };
    })
    : doc.groups;
  if (label === undefined && description === undefined && !groupsMoved) return doc;
  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(groupsMoved ? { groups } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Import mapping resolver (label)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal import-mapping shape consumed by {@link translateMapping}. */
export interface MappingLike {
  name: string;
  label?: string;
  [key: string]: any;
}

function lookupMappingLabel(
  bundle: TranslationBundle | undefined,
  mappingName: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.mappings?.[mappingName]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Apply the active locale to an import-mapping metadata document — its
 * `label` against `mappings.<name>.label`. The input document is not mutated;
 * it comes back as the same reference when the bundle carries no label for
 * it, and then the authored label stands.
 *
 * Registered in {@link METADATA_DOCUMENT_TRANSLATORS}, so the REST boundary
 * localizes every served mapping (`GET /meta/mapping`, list and item) — the
 * list the console's import wizard offers by name in its saved-mapping
 * selector. A mapping's `fieldMapping` is not copy (column names and field
 * names) and is left alone.
 *
 * ## An override's own label — ADR-0146 D2
 *
 * A mapping is overridable from its base's paired `.custom` package, and the
 * catalog translates the BASE's label. So the label follows
 * {@link labelCatalogs}' order, judged against
 * {@link TranslateDocumentOptions.packagedBase} by
 * {@link valueOverridesPackagedBase}: a label the override changed reads only
 * the pair's translations and otherwise keeps its own text; a label it left
 * alone takes the pair's translation, then the base's. No base supplied: the
 * catalog applies.
 */
export function translateMapping<T extends MappingLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const mappingName = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (typeof mappingName !== 'string' || mappingName.length === 0 || !catalogs.unchanged) return doc;
  const base = asRecord(opts?.packagedBase);
  const label = lookupMappingLabel(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), mappingName, opts,
  );
  if (label === undefined) return doc;
  return { ...doc, label };
}

// ────────────────────────────────────────────────────────────────────────────
// Report metadata resolver (label + description)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal shape of a joined report block consumed by {@link translateReport}. */
export interface ReportBlockLike {
  /** `JoinedReportBlockSchema.name` — the key `reports.<name>.blocks` addresses. */
  name?: string;
  label?: unknown;
  description?: unknown;
  [key: string]: any;
}

/** Minimal shape of a report document consumed by {@link translateReport}. */
export interface ReportLike {
  name: string;
  label?: unknown;
  description?: unknown;
  blocks?: ReportBlockLike[];
  [key: string]: any;
}

function lookupReportAttr(
  bundle: TranslationBundle | undefined,
  name: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.reports?.[name]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupReportBlockAttr(
  bundle: TranslationBundle | undefined,
  name: string,
  blockName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.reports?.[name]?.blocks?.[blockName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Overlay `reports.<name>.blocks.<block_name>.{label,description}` onto a
 * joined report's `blocks[]`, judging each block against its packaged
 * counterpart (matched by `name`). Returns `undefined` when no block changed,
 * so {@link translateReport} can keep handing back the input reference.
 */
function translateReportBlocks(
  blocks: unknown,
  catalogs: LabelCatalogs,
  name: string,
  base: Record<string, unknown> | undefined,
  opts?: ResolveOptions,
): ReportBlockLike[] | undefined {
  if (!Array.isArray(blocks)) return undefined;
  let changed = false;
  const rebuilt = blocks.map((block: ReportBlockLike) => {
    if (!block || typeof block !== 'object') return block;
    const blockName = block.name;
    if (typeof blockName !== 'string' || blockName.length === 0) return block;
    const packagedBlock = packagedPart(base, 'blocks', (candidate) => candidate.name === blockName);
    const label = lookupReportBlockAttr(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedBlock, 'label', block.label)),
      name, blockName, 'label', opts,
    );
    const description = lookupReportBlockAttr(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedBlock, 'description', block.description)),
      name, blockName, 'description', opts,
    );
    if (label === undefined && description === undefined) return block;
    changed = true;
    return {
      ...block,
      ...(label !== undefined ? { label } : {}),
      ...(description !== undefined ? { description } : {}),
    };
  });
  return changed ? rebuilt : undefined;
}

/**
 * Apply the active locale to a report metadata document — its `label` and
 * `description` against `reports.<name>.label` / `.description`, and each
 * joined block's against `reports.<name>.blocks.<block_name>.label` /
 * `.description`. The input document is not mutated, and it comes back as
 * the same reference when the bundle carries none of those keys (or the
 * served values override them).
 *
 * These are the two strings the console lists a report by on the app's report
 * index, and the report page's heading. Registered in
 * {@link METADATA_DOCUMENT_TRANSLATORS}, so the REST boundary localizes every
 * served report (`GET /meta/report`, list and item) with nothing else to
 * remember. A joined report's block `label` / `description` are the heading
 * and caption its renderer draws above each block, read off the served
 * document as is — so serving them translated here is the whole wiring.
 *
 * ## The catalog loses to an explicit override — ADR-0029 D9.2a
 *
 * A report is overlay-editable (ADR-0126 Regime O, beside view and
 * dashboard): an org may re-author a packaged report's `label`, and that
 * overlay is what every read serves. The catalog is the packaged translation
 * of the PACKAGED declaration, so each string here follows the rule
 * {@link translateDashboard} follows: it applies only while the served value
 * still equals the one in {@link TranslateDocumentOptions.packagedBase}, which
 * the serving layer supplies (`getPackagedReportBase` on the metadata
 * protocol). No base supplied — a runtime-authored report, or a caller that
 * cannot see one — means the catalog applies.
 *
 * `label` and `description` are `I18nLabelSchema` at the authoring site, so
 * either may be an inline locale map; a key the bundle does not carry leaves
 * that map intact rather than flattening it to one language. [#36373] A map
 * whose entry for the requested locale differs from the base's counts as
 * changed, as a re-authored string does ({@link slotRead}): the pair's
 * translation for that locale still answers first, the base's translation
 * never, and with neither the reader shows that entry. With no packaged base nothing counts
 * as changed, so the bundle answers ahead of the entry.
 */
export function translateReport<T extends ReportLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const name = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (typeof name !== 'string' || name.length === 0 || !catalogs.unchanged) return doc;

  const base = asRecord(opts?.packagedBase);
  // An inline map's own entry for the requested locale, where it is the
  // customer's text, counts as changed ({@link slotRead}): the slot reads the
  // pair's translation for that locale only, so a translation the paired
  // `.custom` package ships for it still answers first (ruling record
  // 6631250894, rank 1) and the base's translation never does. No pair answer
  // for that locale leaves the map as served, and the reader picks that entry.
  const labelRead = slotRead(catalogs, base, 'label', doc.label, opts);
  const label = lookupReportAttr(labelRead.bundle, name, 'label', labelRead.opts);
  const descriptionRead = slotRead(catalogs, base, 'description', doc.description, opts);
  const description = lookupReportAttr(descriptionRead.bundle, name, 'description', descriptionRead.opts);
  const blocks = translateReportBlocks(doc.blocks, catalogs, name, base, opts);
  if (label === undefined && description === undefined && blocks === undefined) return doc;
  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(blocks !== undefined ? { blocks } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Page metadata resolvers (label / description / page:header title + subtitle)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal page-component shape consumed by `translatePage`. */
export interface PageComponentLike {
  type?: string;
  /** `PageComponentSchema.id` — the key `pages.<name>.components` addresses (#6080). */
  id?: string;
  /** The component's own top-level label, where `label` copy lands when present. */
  label?: string;
  properties?: Record<string, any>;
  [key: string]: any;
}

/** Minimal page-region shape consumed by `translatePage`. */
export interface PageRegionLike {
  name?: string;
  components?: PageComponentLike[];
  [key: string]: any;
}

/** Minimal page metadata shape consumed by `translatePage`. */
export interface PageLike {
  name: string;
  label?: string;
  description?: string;
  regions?: PageRegionLike[];
  /**
   * `PageSchema.slots` — where a `kind: 'slotted'` record page authors its
   * components (#16772). Each slot holds one component or an array of them
   * (`PageSchema` declares the union per slot); the walk tolerates either and
   * passes any other value through untouched. Walked as a ROOT alongside
   * `regions[].components[]` — see {@link walkAddressedPageComponents}.
   */
  slots?: Record<string, unknown>;
  /** Bound object for a record page — the `_tabs` fallback binding (#5377). */
  object?: string;
  /**
   * List/interface page config (`InterfacePageConfigSchema`). Carries the
   * `userFilters.tabs` preset bar this resolver translates, and the `source`
   * object those presets filter.
   */
  interfaceConfig?: {
    source?: string;
    userFilters?: { tabs?: ViewTabLike[]; [key: string]: unknown };
    [key: string]: unknown;
  };
  [key: string]: any;
}

/** The component type whose header copy `translatePage` localizes. */
const PAGE_HEADER_COMPONENT = 'page:header';

function lookupPageAttr(
  bundle: TranslationBundle | undefined,
  name: string,
  attr: 'label' | 'description' | 'title' | 'subtitle',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.pages?.[name]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Authored text in either `I18nLabel` form: a non-empty string, or the
 * non-empty entries of an inline locale map. `undefined` when the value
 * authors no text, which is how a `page:header` with no `title` (or an empty
 * one) reads: the renderer draws no heading of its own for it either.
 */
function authoredLabelText(value: unknown): string | Record<string, string> | undefined {
  if (typeof value === 'string') return value.length > 0 ? value : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * Do two authored values say the same text? Strings compare as strings; two
 * inline locale maps compare as sets of entries (key order is not text).
 * Mirrors the CLI extractor's `sameAuthored`, which decides whether
 * `os i18n extract` offers `pages.<name>.title` at all.
 */
function sameAuthoredText(a: string | Record<string, string>, b: unknown): boolean {
  const other = authoredLabelText(b);
  if (other === undefined) return false;
  if (typeof a === 'string' || typeof other === 'string') return a === other;
  const aKeys = Object.keys(a).sort();
  const bKeys = Object.keys(other).sort();
  return aKeys.length === bKeys.length && aKeys.every((k, i) => bKeys[i] === k && a[k] === other[k]);
}

/**
 * The ONE header-title resolution for a root-level `page:header`. A region's
 * entry and a `slots.<slot>` entry both reach it through the same visitor in
 * {@link translatePage}, so the two roots cannot disagree.
 *
 * A bundle translates an attribute. It does not put one attribute in place of
 * another over text the author wrote. The order:
 *
 *  1. the bundle's `pages.<name>.title`, across the locale chain;
 *  2. the header's AUTHORED title, left as written: a template such as
 *     `'{name}'`, a plain string, or an inline locale map;
 *  3. the bundle's `pages.<name>.label`, in two cases only: the header authors
 *     no title AND does not derive its heading from a record
 *     ({@link headerDerivesFromRecord}), or its title restates the page's own
 *     authored `label`. In the first case's exception, an absent title IS the
 *     authored value: `PageHeaderProps.title` makes "omitted" the sanctioned
 *     spelling for "the renderer derives the heading from the record", so the
 *     label filling it would put the page's static name in place of the
 *     record's, and the title stays absent (#22536). In the second case the
 *     label's translation IS a translation of that text, and
 *     `os i18n extract` offers no `title` key for such a header (it offers the
 *     label alone), so reading the label here is what translates it.
 *
 * The two cases of step 3 read two different labels (ADR-0146 D2). An
 * untitled header is filled with the PAGE's label, so `fillLabel` is that
 * label's own translation, under whatever rule the page label follows. A
 * title that restates a label translates as THAT label: `restated` names the
 * label the title is compared with and its translation — the served page's
 * when the header's title is the override's own, the base page's when the
 * override left the header's title as the base wrote it.
 *
 * `undefined` means "leave the authored title alone".
 */
function resolvePageHeaderTitle(
  bundleTitle: string | undefined,
  fillLabel: string | undefined,
  restated: { label: unknown; translation: string | undefined },
  authoredTitle: unknown,
  derivesFromRecord: boolean,
): string | undefined {
  if (bundleTitle !== undefined) return bundleTitle;
  const own = authoredLabelText(authoredTitle);
  if (own === undefined) return derivesFromRecord ? undefined : fillLabel;
  if (sameAuthoredText(own, restated.label)) return restated.translation;
  return undefined;
}

/**
 * Does this root-level `page:header` derive its heading from a record? The
 * test step 3 of {@link resolvePageHeaderTitle} reads (#22536), and all three
 * conditions must hold:
 *
 *  - the page's `type` is `'record'`, read as SERVED. A document with no
 *    `type` is not a record page to the hosts below, so it is not one here
 *    either, although `PageSchema` defaults an absent `type` to `'record'`
 *    at parse;
 *  - the page's `object` is a non-empty string;
 *  - the header does not opt out of the record chrome
 *    (`properties.recordChrome !== false`).
 *
 * The renderer's own test is runtime, not a property of this document.
 * objectui's `PageHeaderRenderer` draws the record-derived heading when a
 * record context is mounted (`ctx.data` and `ctx.objectSchema`) and the
 * header keeps its record chrome. The first two conditions are when the
 * record hosts mount that context: the record route mounts it for the page
 * `usePageAssignment` picks (`type === 'record'` and `object` naming the
 * route's object), and the Studio preview mounts it for a `type: 'record'`
 * page with an `object`. The third is the renderer's own switch, which it
 * reads off the header node. Only `properties.recordChrome` is read:
 * `PageComponentSchema` is strict and refuses a bare top-level
 * `recordChrome` on a component, so a valid document never carries that
 * spelling.
 *
 * One host is not visible from here, and that gap is accepted. A
 * `type: 'modal'` action renders the page it targets inside the record
 * context of the page it was invoked from, whatever that page's `type` is.
 * Such a page keeps the label fill.
 */
function headerDerivesFromRecord(page: PageLike, header: PageComponentLike): boolean {
  return page.type === 'record'
    && typeof page.object === 'string' && page.object.length > 0
    && header.properties?.recordChrome !== false;
}

/**
 * The copy keys `pages.<name>.components.<id>` carries (#6080). Measured
 * against `ComponentPropsMap` — see the schema's own note for which component
 * declares which.
 *
 * Exported because the CLI's `i18n-extract` writes exactly these keys into the
 * skeleton bundle. Two hand-maintained copies of this list would drift into the
 * classic pair of failures — the extractor offering a key the resolver ignores,
 * or omitting one it reads — so there is one list and both sides import it.
 * `translation.zod.ts` declares the same five; `translation.test.ts` pins the
 * two in agreement. (`submitLabel` retired with its only declarer,
 * `element:form` — #9249 / commit d173125fb.)
 */
export const PAGE_COMPONENT_COPY_KEYS = [
  'title', 'description', 'label', 'placeholder', 'emptyText',
] as const;

export type PageComponentCopyKey = typeof PAGE_COMPONENT_COPY_KEYS[number];

/**
 * Per-component copy for one component id, resolved across the locale chain.
 *
 * Resolved KEY BY KEY rather than by taking the first locale that has an entry
 * for the id: a partially-translated `zh` entry must still fall back to the
 * next locale on the DECLARED chain (`en` in the pins) for the keys it omits,
 * which is how every other resolver on this surface behaves.
 */
function lookupPageComponentCopy(
  bundle: TranslationBundle | undefined,
  name: string,
  id: string,
  opts?: ResolveOptions,
): Partial<Record<PageComponentCopyKey, string>> | undefined {
  if (!bundle) return undefined;
  let found: Partial<Record<PageComponentCopyKey, string>> | undefined;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.pages?.[name]?.components?.[id];
    if (!entry || typeof entry !== 'object') continue;
    for (const key of PAGE_COMPONENT_COPY_KEYS) {
      if (found?.[key] !== undefined) continue;
      const candidate = (entry as Record<string, unknown>)[key];
      if (typeof candidate === 'string' && candidate.length > 0) {
        (found ??= {})[key] = candidate;
      }
    }
  }
  return found;
}

/**
 * The one component type whose `items[]` labels
 * `pages.<name>.components.<id>.items.<value>.label` addresses.
 *
 * Exported for {@link PAGE_COMPONENT_COPY_KEYS}' reason: `translatePage`,
 * the CLI extractor and `objectstack validate` must agree on which component
 * carries the key, and one constant is how they cannot drift.
 */
export const PAGE_TABS_COMPONENT_TYPE = 'page:tabs';

/**
 * The one component type whose thank-you panel
 * `pages.<name>.components.<id>.submitBehavior.{title,message}` addresses:
 * `object-form`, whose `properties.submitBehavior` is the form view's own
 * member by reference (`ObjectFormPropsSchema.submitBehavior`).
 *
 * Exported for {@link PAGE_TABS_COMPONENT_TYPE}'s reason: `translatePage`,
 * the CLI extractor and `objectstack validate` must agree on which component
 * carries the key.
 */
export const PAGE_FORM_COMPONENT_TYPE = 'object-form';

/**
 * One string off a page component's `components.<id>.submitBehavior` node,
 * across the locale chain — `undefined` when no locale carries it. Resolved
 * key by key, as {@link lookupPageComponentCopy} is.
 */
function lookupPageFormSubmitBehaviorText(
  bundle: TranslationBundle | undefined,
  name: string,
  id: string,
  attr: SubmitBehaviorCopyKey,
  opts: ResolveOptions | undefined,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.pages?.[name]?.components?.[id]?.submitBehavior?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * The key a `page:tabs` item is addressed by under
 * `pages.<name>.components.<tabsId>.items` — its authored `value`
 * (`PageTabsProps.items[].value`, the stable `?tab=` token) — or `undefined`
 * for an item that authors none. Such an item has NO key: the renderer's
 * fallback token is index-derived (`tab-<i>`), and an array index is never a
 * bundle key, because reordering two tabs would then silently swap their
 * translations.
 *
 * Exported so the resolver, the CLI extractor and the lint check address an
 * item the same way.
 */
export function pageTabItemKey(item: unknown): string | undefined {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
  const value = (item as Record<string, unknown>).value;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * The translated label of one `page:tabs` item, resolved across the locale
 * chain — `pages.<name>.components.<id>.items.<value>.label`.
 */
function lookupPageTabItemLabel(
  bundle: TranslationBundle | undefined,
  name: string,
  id: string,
  value: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.pages?.[name]?.components?.[id]?.items?.[value]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Overlay a `page:tabs` component's item labels from the bundle. Returns the
 * component unchanged when no item resolves, so a tab strip the bundle does
 * not cover — an inline locale map included — is left exactly as authored.
 *
 * `packagedProps` is the packaged base's same component's `properties`
 * ({@link packagedPageParts}); each item is judged against the packaged item
 * of the same `value` ({@link labelCatalogs}).
 */
function translatePageTabItems(
  component: PageComponentLike,
  catalogs: LabelCatalogs,
  name: string,
  id: string,
  opts: ResolveOptions | undefined,
  packagedProps: Record<string, unknown> | undefined,
): PageComponentLike {
  const props = component.properties;
  if (!props || typeof props !== 'object' || !Array.isArray(props.items)) return component;
  let changed = false;
  const items = (props.items as unknown[]).map((item) => {
    const value = pageTabItemKey(item);
    if (value === undefined) return item;
    const packagedItem = packagedPart(packagedProps, 'items', (candidate) => pageTabItemKey(candidate) === value);
    const authored = (item as Record<string, unknown>).label;
    const label = lookupPageTabItemLabel(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedItem, 'label', authored)),
      name, id, value, opts,
    );
    if (label === undefined) return item;
    changed = true;
    return { ...(item as Record<string, unknown>), label };
  });
  return changed ? { ...component, properties: { ...props, items } } : component;
}

/**
 * How many levels of composition nesting — every authorable slot position
 * `pageComponentSlotPositions()` names: `properties.children` (commit 901355c3b),
 * `properties.items[].children` (#16772) and `properties.footer` (#20940), each
 * panel costing one level — {@link walkAddressedPageComponents} descends below
 * root level.
 * Authored page trees run three or four deep in practice, so the cap is not a
 * limit any real document meets — it exists because `children` is authored
 * data, and a walk that never throws must still be finite on a pathological
 * document.
 *
 * Paired with, not a substitute for, the walk's ancestor-path cycle guard:
 * the cycle guard catches a subtree that contains itself, the cap catches one
 * that is merely absurd. Still deliberately NOT exported — the NUMBER is a
 * safety property, not a contract consumers address; what IS exported is the
 * walk that encloses it (commit c45d8e6b4), so no consumer needs the number to stay in
 * step. The pin lives in `i18n-resolver.test.ts`, which restates this literal
 * so raising it here reds there; the CLI's deep-chain differential
 * (`platform-page-i18n-parity.test.ts`) holds both consumers of the walk to
 * it behaviourally.
 */
const MAX_NESTED_COMPONENT_DEPTH = 32;

/**
 * The id a component is addressed by, or `undefined` when it carries none.
 * Tolerates non-object entries because `children` is `z.array(z.unknown())`.
 */
function pageComponentId(component: PageComponentLike | undefined): string | undefined {
  if (!component || typeof component !== 'object') return undefined;
  return typeof component.id === 'string' && component.id.length > 0 ? component.id : undefined;
}

/**
 * What {@link walkAddressedPageComponents} knows about one visited component,
 * handed to the visitor alongside the component itself.
 */
export interface AddressedPageComponentContext {
  /**
   * The id this component is addressed by (`pages.<name>.components.<id>`,
   * #6080), or `undefined` when it carries none.
   */
  id: string | undefined;
  /**
   * `true` below root level — the component was reached through one of a
   * container's authorable slot positions (`pageComponentSlotPositions()`):
   * `properties.children`, a `page:card`'s `properties.footer` (#20940), or a
   * `properties.items[].children` panel of a `page:tabs` / `page:accordion`
   * (#16772).
   */
  nested: boolean;
  /**
   * Levels below root level; root-level components — an entry of
   * `regions[].components[]` or of `slots.<slot>` — sit at `0`. An `items[]`
   * panel costs one level exactly as a `children` slot does.
   */
  depth: number;
  /**
   * `true` when this component OWNS its id's `pages.<name>.components.<id>`
   * entry under the ruled collision arbitration (commit 901355c3b): a root-level
   * component carrying the id wins outright — even over a nested match seen
   * earlier in document order — and among nested components the depth-first
   * document-order FIRST sighting takes it. At most one visited component is
   * `addressed` per id, so a consumer keyed on it can never double-count.
   */
  addressed: boolean;
}

/**
 * The two root collections {@link walkAddressedPageComponents} walks and
 * rebuilds — `regions` (every page kind) and `slots` (`kind: 'slotted'`,
 * #16772). Each key is present on the result exactly when it was present on
 * the input, so a consumer can spread the pair back onto the document without
 * inventing a `slots` key on a page that never authored one.
 */
export type AddressedPageRoots = Pick<PageLike, 'regions' | 'slots'>;

/**
 * Depth-first, pre-order walk of the components `pages.<name>.components.<id>`
 * addresses on a page — THE one traversal behind both {@link translatePage}
 * (this package) and the CLI extractor's `collectExpectedEntries`
 * (`packages/cli`, behind `os i18n extract` / `os i18n coverage`).
 *
 * Exported for the same reason {@link PAGE_COMPONENT_COPY_KEYS} is (commit c45d8e6b4,
 * ruled 2026-08-30, completing that precedent): the WALK used to be
 * hand-mirrored across the two packages, and a mirrored traversal drifts into
 * the classic pair of failures — the extractor offering an id the resolver
 * ignores, or omitting one it reads (the second half went live; commit 8b236c826 fixed it).
 * Five invariants live here and ONLY here:
 *
 *   - roots: `regions[].components[]` AND `slots.<slot>` — a `kind: 'slotted'`
 *     record page authors its components under `slots`, where each slot is one
 *     component or an array of them (`PageSchema.slots`), and before #16772
 *     such a page had exactly two addressable keys (`label`, `description`)
 *     however many components it authored. Regions first, then the slots in
 *     authored key order; both are ROOT level (depth `0`, `nested: false`);
 *   - descent: every AUTHORABLE slot position `pageComponentSlotPositions()`
 *     (`ui/component.zod.ts`) derives from the component rows — the list this
 *     walk shares with the ADR-0087 conversion walker and lint's
 *     `walkPageComponents`, so the three cannot disagree about where a
 *     sub-tree hangs (#20940). Today: a container's `properties.children`
 *     (#5775, the one composition key), a `page:card`'s `properties.footer`
 *     (a declared, rendered slot distinct from `children` — #20940; before it
 *     a node there was judged by `os lint` and skipped here), and a
 *     `page:tabs` / `page:accordion` panel's `properties.items[].children`
 *     (#16772 — the panel object itself is not a component and is not
 *     visited; its `children` sit one level below the tabs node, exactly as a
 *     `children` entry would), visited in that order. All are matched by
 *     SHAPE, not by component type, because `properties` is an open bag and
 *     custom component types are legal. A RETIRED spelling (`page:card.body`,
 *     tombstoned by #5775 under the 2026-08-06 ruling) is deliberately not
 *     descended — a renderer-side back-compat fallback for stored documents,
 *     not an authorable spelling;
 *   - the descent is depth-capped ({@link MAX_NESTED_COMPONENT_DEPTH},
 *     module-private — the walk is the contract, the number is its safety
 *     property);
 *   - and cycle-guarded on ancestors — a subtree referenced twice as a
 *     SIBLING is two legitimate components, not a cycle;
 *   - id collisions are arbitrated per the ruling — see
 *     {@link AddressedPageComponentContext.addressed}.
 *
 * The visitor is called for EVERY component the walk reaches (addressed or
 * not), parent before children, siblings in document order. Its return value
 * REPLACES the node in the rebuilt root trees the walk returns; after the
 * visitor runs, the walk re-attaches the node's rebuilt slot arrays (`children`,
 * `footer`, and the panel list `items` with each panel's `children` rebuilt)
 * in place of the existing keys, so the visitor never needs to recurse itself.
 * The descent reads the AUTHORED node; a panel's own keys (`label`, `value`,
 * …) are the visitor's, when its return keeps the panel list's authored shape,
 * so a visitor may overlay a panel's label but never re-route the descent.
 * Enumeration-only consumers return the component unchanged and ignore the
 * walk's return value. The input document is never mutated. Entries of a slot
 * that are not component objects (bare id strings, `null` — every slot is
 * `z.array(z.unknown())`) pass through unvisited; a region or slot whose shape
 * is off-spec is returned as-is.
 *
 * Returns the rebuilt {@link AddressedPageRoots} — `regions` and `slots`, each
 * present exactly when present on the input.
 */
export function walkAddressedPageComponents(
  doc: AddressedPageRoots,
  visit: (component: PageComponentLike, context: AddressedPageComponentContext) => PageComponentLike,
): AddressedPageRoots {
  const slots = doc.slots && typeof doc.slots === 'object' && !Array.isArray(doc.slots)
    ? doc.slots
    : undefined;

  // Collision arbitration, pass 1 (commit 901355c3b): every id carried by a ROOT-LEVEL
  // component — a region's entry or a slot's. The ruling makes root level the
  // outright winner when an id repeats across levels, so the whole set has to
  // be known before the descent visits its first nested component — a
  // root-level namesake in a LATER region or slot still beats a nested match
  // seen earlier.
  const rootLevelIds = new Set<string>();
  const claimRootIds = (components: unknown[]): void => {
    for (const component of components) {
      const id = pageComponentId(component as PageComponentLike);
      if (id !== undefined) rootLevelIds.add(id);
    }
  };
  if (Array.isArray(doc.regions)) {
    for (const region of doc.regions) {
      if (!region || typeof region !== 'object' || !Array.isArray(region.components)) continue;
      claimRootIds(region.components);
    }
  }
  if (slots) {
    for (const slot of Object.values(slots)) {
      if (Array.isArray(slot)) claimRootIds(slot);
      else if (slot && typeof slot === 'object') claimRootIds([slot]);
    }
  }

  // Pass 2's ledger: ids already taken by an earlier nested component, so the
  // document-order first match keeps the entry. Claimed on first SIGHTING
  // rather than on what the visitor does with it — which nested component owns
  // an id is a property of the DOCUMENT, decided identically for every
  // consumer of this walk.
  const claimedNestedIds = new Set<string>();

  // The current descent path, for the cycle guard. Ancestors only — a subtree
  // referenced twice as a SIBLING is two legitimate components, not a cycle,
  // and the collision ledger above is what decides between them.
  const ancestors = new Set<PageComponentLike>();

  // The slot positions this walk descends: the AUTHORABLE entries of the one
  // list the component rows derive (#20940), read once per walk. A retired
  // spelling (`page:card.body`) is not among them — see the docblock above.
  const slotPositions = PAGE_COMPONENT_SLOT_POSITIONS.filter((position) => !position.retired);

  /** Is `entry` a panel of a panel list — an object carrying `panelKey`'s array? */
  const isPanel = (entry: unknown, panelKey: string): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && !Array.isArray(entry)
      && Array.isArray((entry as Record<string, unknown>)[panelKey]);

  /**
   * The visitor's version of a panel list, when it is safe to take each
   * panel's own keys from it: an array of the authored length with a plain
   * object at every position the authored list holds a panel. Anything else
   * — no list, a different length, a panel replaced by a non-object — falls
   * back to the authored list, so a visitor can overlay a panel's keys but
   * can never drop or reorder a panel the walk descends.
   */
  const visitorPanelList = (
    visited: PageComponentLike,
    key: string,
    authored: unknown[],
    panelKey: string,
  ): unknown[] => {
    const candidate = visited?.properties?.[key];
    if (!Array.isArray(candidate) || candidate.length !== authored.length) return authored;
    const keepsShape = authored.every((entry, i) => !isPanel(entry, panelKey)
      || (!!candidate[i] && typeof candidate[i] === 'object' && !Array.isArray(candidate[i])));
    return keepsShape ? candidate : authored;
  };

  /**
   * The component's rebuilt composition slots — one entry per slot key the
   * component carries (`properties.children`, `properties.footer`, and the
   * panel list `properties.items` with each panel's `children` rebuilt) — or
   * `undefined` when there is nothing to descend into, so a component without
   * any is returned untouched rather than gaining an invented `properties` bag.
   * A panel list is descended (and rebuilt WHOLE) only when at least one of
   * its entries is a panel; anything else in it (an option row of some other
   * component, a bare string) passes through untouched.
   *
   * The descent always reads the AUTHORED `component`; `visited` is the
   * visitor's return for it. A panel's OWN keys (`label`, `value`, `icon`, …)
   * are taken from `visited` when the visitor returned the panel list in the
   * authored shape (same length, a plain object at every panel position), so
   * a visitor may overlay them — `translatePage` writes a `page:tabs` item's
   * translated `label` there. Its `children` are still the authored panel's,
   * descended: the walk owns the descent, never the visitor.
   */
  const walkComposition = (
    component: PageComponentLike,
    depth: number,
    visited: PageComponentLike,
  ): Record<string, unknown[]> | undefined => {
    if (depth >= MAX_NESTED_COMPONENT_DEPTH) return undefined;
    const props = component.properties;
    if (!props || typeof props !== 'object' || Array.isArray(props)) return undefined;
    const bag = props as Record<string, unknown>;
    const present = slotPositions.filter(({ key, panelKey }) => {
      const list = bag[key];
      if (!Array.isArray(list)) return false;
      return panelKey === undefined || list.some((entry) => isPanel(entry, panelKey));
    });
    if (present.length === 0) return undefined;
    ancestors.add(component);
    try {
      const rebuilt: Record<string, unknown[]> = {};
      for (const { key, panelKey } of present) {
        // Read the list already rebuilt for this key when two positions share
        // it (two panel keys on one panel list), so they compose.
        const list = rebuilt[key] ?? (bag[key] as unknown[]);
        if (panelKey === undefined) {
          rebuilt[key] = list.map((child) => visitComponent(child as PageComponentLike, depth + 1));
          continue;
        }
        // Each panel's own keys: the visitor's, when it kept the list's shape
        // (see the docblock); otherwise the authored entry. Once a position
        // has rebuilt this list, the next one composes onto that rebuild.
        const own = rebuilt[key] === undefined ? visitorPanelList(visited, key, list, panelKey) : list;
        rebuilt[key] = list.map((entry, i) => (isPanel(entry, panelKey)
          ? {
              ...(own[i] as Record<string, unknown>),
              [panelKey]: (entry[panelKey] as unknown[]).map((child) =>
                visitComponent(child as PageComponentLike, depth + 1)),
            }
          : own[i]));
      }
      return rebuilt;
    } finally {
      ancestors.delete(component);
    }
  };

  const visitComponent = (component: PageComponentLike, depth: number): PageComponentLike => {
    // `children` is declared `z.array(z.unknown())`: bare component-id strings
    // and other non-component values are legal entries, and an array is not a
    // component — spreading one would rewrite it into an object.
    if (!component || typeof component !== 'object' || Array.isArray(component)) return component;
    // Cycle guard: this node is already an ancestor of itself.
    if (ancestors.has(component)) return component;

    const nested = depth > 0;
    const id = pageComponentId(component);
    const addressed = id !== undefined
      && (!nested || (!rootLevelIds.has(id) && !claimedNestedIds.has(id)));
    if (addressed && nested) claimedNestedIds.add(id as string);

    // Pre-order: the visitor sees the parent before its children, so a
    // consumer that emits in visit order emits in document order. The rebuilt
    // composition slots land on the RETURNED node afterwards, and they are
    // DESCENDED from the ORIGINAL component, never from `next`. The walk owns
    // the `properties` keys of its slot positions, each only when the ORIGINAL
    // node carries it: a direct slot (`children`, `footer`) rebuilt entry by
    // entry, and — on a node carrying at least one panel (an `items` entry
    // with a `children` array) — the WHOLE panel list, each panel's
    // `children` rebuilt from the authored panel. A panel's OTHER keys (its
    // `label`, say) and every non-panel entry come from the visitor's return
    // when it kept the list's authored shape, so a visitor's edit to them
    // stands (`translatePage` overlays a `page:tabs` item label that way);
    // a visitor that changed the list's shape gets the authored list back.
    // Everything else the visitor returns — every other `properties` key,
    // every top-level key — is kept.
    let next = visit(component, { id, nested, depth, addressed });

    const rebuilt = walkComposition(component, depth, next);
    if (rebuilt !== undefined) {
      next = { ...next, properties: { ...next.properties, ...rebuilt } };
    }
    return next;
  };

  const walkRoots = (components: unknown[]): PageComponentLike[] =>
    components.map((c) => visitComponent(c as PageComponentLike, 0));

  const regions = Array.isArray(doc.regions)
    ? doc.regions.map((region) => {
        if (!region || typeof region !== 'object' || !Array.isArray(region.components)) return region;
        return { ...region, components: walkRoots(region.components) };
      })
    : doc.regions;

  const rebuiltSlots = slots
    ? Object.fromEntries(Object.entries(slots).map(([slotName, slot]) => {
        if (Array.isArray(slot)) return [slotName, walkRoots(slot)];
        if (slot && typeof slot === 'object') return [slotName, visitComponent(slot as PageComponentLike, 0)];
        return [slotName, slot];
      }))
    : doc.slots;

  return {
    ...('regions' in doc ? { regions } : {}),
    ...('slots' in doc ? { slots: rebuiltSlots } : {}),
  };
}

/**
 * Where a page component's copy key lands, read back: a `label` on the
 * component's own top-level `label` when it authors a string there, every
 * other key (and a `label` otherwise) in `properties` — the one either/or
 * {@link translatePage} writes the copy back by.
 */
function pageComponentCopyValue(component: Record<string, unknown>, key: PageComponentCopyKey): unknown {
  if (key === 'label' && typeof component.label === 'string') return component.label;
  return asRecord(component.properties)?.[key];
}

/**
 * The packaged base page's counterparts, for {@link translatePage}'s rule
 * (ADR-0146 D2): each addressed component by `id`, found by the same walk and
 * the same collision arbitration the translator reads the served page with
 * ({@link walkAddressedPageComponents}), and THE page's header — its first
 * root-level `page:header`, the one the page-name route addresses.
 *
 * {@link packagedPart}'s three answers for each: `undefined` when no base was
 * supplied, `{}` when the known base carries no such part, the part itself
 * otherwise.
 */
function packagedPageParts(base: Record<string, unknown> | undefined): {
  component: (id: string) => Record<string, unknown> | undefined;
  header: Record<string, unknown> | undefined;
} {
  if (base === undefined) return { component: () => undefined, header: undefined };
  const byId = new Map<string, Record<string, unknown>>();
  let header: Record<string, unknown> | undefined;
  walkAddressedPageComponents(base as AddressedPageRoots, (component, { id, nested, addressed }) => {
    if (addressed && id !== undefined && !byId.has(id)) byId.set(id, component as Record<string, unknown>);
    if (!nested && header === undefined && component.type === PAGE_HEADER_COMPONENT) {
      header = component as Record<string, unknown>;
    }
    return component;
  });
  return { component: (id) => byId.get(id) ?? {}, header: header ?? {} };
}

/**
 * Apply the active locale to a page metadata document — translates the page's
 * own `label` / `description` and the `properties.title` / `properties.subtitle`
 * of every `page:header` component in its regions, against
 * `pages.<name>.{label,description,title,subtitle}`. The input document is not
 * mutated.
 *
 * Header copy is addressed by **page name** rather than by component id because
 * `page:header` instances carry no stable id in practice. The header title is
 * `pages.<name>.title`; when the bundle omits it, the header keeps its
 * AUTHORED title, and `pages.<name>.label` stands in only where the header
 * authors no title or its title restates the page's own `label`, so a
 * translator need not repeat a string identical to the page's nav label
 * ({@link resolvePageHeaderTitle}). A label never replaces a header title
 * that says something else, a dynamic `'{name}'` above all. Nor does it fill
 * the absent title of a header that derives its heading from a record
 * ({@link headerDerivesFromRecord}): on a `type: 'record'` page bound to an
 * object, "no title" means "the record's own name".
 *
 * **One component, one address.** A ROOT-LEVEL `page:header` — an entry of a
 * region's `components[]`, or of a `slots.<slot>` on a `kind: 'slotted'` page
 * (its `slots.header` IS the page's header) — is addressed by page name and
 * by nothing else: the id route
 * (`pages.<name>.components.<id>.*`) is NOT read for it, even when it carries
 * an id (ruled 2026-09-06, decision batch #58 — the page-name route is
 * canonical). It used to be read there and to WIN, which put the header's
 * `title` under two addresses while its `subtitle` — not in
 * {@link PAGE_COMPONENT_COPY_KEYS} — only ever had one; the ruling makes the
 * two keys of one component follow the same rule. It is also the half of the
 * failure pair {@link walkAddressedPageComponents} exists to prevent that was
 * still open: the CLI extractor deliberately offers nothing under
 * `components.<id>` for this component, so every key read here was a key no
 * tooling ever offered, counted or reported.
 *
 * Every OTHER component is addressed by its own `id` through
 * `pages.<name>.components.<id>` (#6080), which overlays that component's
 * `properties` — the page half of what `dashboards.<name>.widgets.<id>` has
 * always given dashboards. That includes a `page:header` NESTED in a
 * container, which the page-name route does not reach (below) and which is
 * therefore id-only.
 *
 * Components nested in a container's declared `properties.children` array are
 * visited too, recursively (commit 901355c3b, ruled 2026-08-29). This REVERSES the
 * region-only boundary that stood here — "components nested inside another
 * component's `properties` are untyped free-form props" — which had made the
 * resolver narrower than the face it serves: `pages.<name>.components.<id>`
 * has always PARSED copy for a nested id, so an author could write copy that
 * nothing would ever apply (measured: hotCRM's four KPI labels, nested in a
 * `page:card`'s children, stayed English on a fully translated page). The
 * ruling widens the resolver to the published face rather than narrowing a
 * released face.
 *
 * Two composition slots are descended: `children` — the one composition key
 * (#5775) — and, since #16772, a `page:tabs` / `page:accordion` panel's
 * `items[].children`, which sits one level deeper than the slot commit 901355c3b's
 * ruling named and was left for its own contract call; that call is #16772,
 * measured on a slotted contract page whose seven tab panels held every
 * related list and the resolver reached none of them. `body` / `footer` stay
 * undescended: a renderer-side back-compat fallback for stored documents, not
 * an authorable spelling, so descending them would resurrect a second
 * composition spelling.
 *
 * The roots widened in the same change: a `kind: 'slotted'` record page
 * authors its components under `slots.<slot>` and `regions: []`, so before
 * #16772 the walk visited NOTHING on such a page and `pages.<name>` carried
 * exactly two addressable keys however many components the page authored.
 * `slots` entries are ROOT level — the same standing as a region's entry, in
 * the collision arbitration and for the page-name header route below.
 *
 * Nested components are reached by the **id route only**. The page-name header
 * route addresses THE page's header, and a `page:header` nested inside a
 * container (or inside a tab panel) is not it.
 *
 * When one id appears more than once, the ruling fixes the winner: a
 * root-level component carrying it WINS outright, and among nested
 * components the document-order (depth-first) FIRST match takes it — one
 * bundle entry, one component. The descent is depth-capped
 * ({@link MAX_NESTED_COMPONENT_DEPTH}) and cycle-safe, because `children` is
 * authored data and a resolver must not hang or blow the stack on a document
 * that contains itself.
 *
 * The traversal itself — roots, descent key, depth cap, cycle guard,
 * collision arbitration — is {@link walkAddressedPageComponents}, the ONE
 * walk this resolver and the CLI extractor both consume (commit c45d8e6b4); this
 * function owns only what happens AT each component it hands back.
 *
 * A `page:tabs` component's tab strip is translated per item: each item's
 * `label` overlays from `pages.<name>.components.<tabsId>.items.<value>.label`,
 * addressed by the tabs component's own id and the item's `value` (the
 * stable `?tab=` token, {@link pageTabItemKey}). A tab item is not a
 * component and carries no id, so before this key the strip stayed in the
 * authoring language on a translated page. An item without a `value` has no
 * key (an index token is never one), and an item the bundle does not key —
 * an inline locale map included — is left as authored.
 *
 * An `object-form` component's thank-you panel is translated too: its
 * `properties.submitBehavior` `title` / `message` overlay from
 * `pages.<name>.components.<formId>.submitBehavior`, addressed by the form
 * component's own id beside its `title` / `description`. The panel is the
 * page's copy, so it is keyed under the page rather than under the bound
 * object, and {@link translateFormSubmitBehavior} applies it by the form
 * view's panel's rules — one comparison for both carriers. Before this key a
 * page that embeds a thank-you form confirmed the submit in the authoring
 * language on a translated page.
 *
 * A list page's filter-preset tab bar
 * (`interfaceConfig.userFilters.tabs[].label`) is translated too, against
 * `objects.<object>._tabs.<tab_name>.label` — see
 * {@link translateInterfaceTabs} for why that key is object-scoped and why
 * only this one of `ViewTabSchema`'s two carriers is covered (#5377).
 *
 * ## An override's own text — ADR-0146 D2
 *
 * A page is overridable from its base's paired `.custom` package, and the
 * catalog translates the BASE's text. So every string here follows
 * {@link labelCatalogs}' order, judged against
 * {@link TranslateDocumentOptions.packagedBase} by
 * {@link valueOverridesPackagedBase}, each against its packaged counterpart
 * ({@link packagedPageParts}): the page's `label` and `description` against
 * the base page's; the root-level header's `title` and `subtitle` against the
 * base's root-level header; an addressed component's copy, key by key, against
 * the base's component of the same `id`, read where the copy lands; a tab
 * item's `label` against the base component's item of the same `value`; an
 * `object-form`'s thank-you panel against the base component's; a preset tab's
 * `label` against the base's tab of the same `name`. A string the override
 * changed reads only the pair's translations and otherwise keeps its own
 * text; a string it left alone takes the pair's translation, then the
 * base's. No base supplied: the catalog applies to every string, as before.
 */
export function translatePage<T extends PageLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const name = doc.name;
  const catalogs = labelCatalogs(bundle, opts);
  if (!name || !catalogs.unchanged) return doc;

  const base = asRecord(opts?.packagedBase);
  const packaged = packagedPageParts(base);
  const bundleLabel = lookupPageAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'label', doc.label)), name, 'label', opts,
  );
  const label = bundleLabel ?? doc.label;
  const description = lookupPageAttr(
    catalogFor(catalogs, valueOverridesPackagedBase(base, 'description', doc.description)), name, 'description', opts,
  ) ?? doc.description;
  // The header strings are decided per header, against what that header
  // authors (`resolvePageHeaderTitle`) and against the base's header.
  const packagedHeaderProps = packaged.header === undefined
    ? undefined
    : asRecord(packaged.header.properties) ?? {};

  // The traversal — roots, descent, depth cap, cycle guard, collision
  // arbitration — is the shared walk (commit c45d8e6b4). This visitor owns only the
  // per-component overlay; the walk re-attaches each node's translated slot
  // arrays (`children`, `footer`, panel `items`) after the visitor returns, so
  // the overlay never contends with the descent for a key (no slot key is a
  // copy key).
  const { regions, slots } = walkAddressedPageComponents(doc, (component, { nested, id, addressed }) => {
    // Per-component copy (#6080) — addressed by the component's own id, and
    // applied before the page-name route below. `addressed` carries the ruled
    // collision arbitration (commit 901355c3b), so a looked-up entry is this component's
    // alone; within one call `lookupPageComponentCopy` is a pure function of
    // the id (bundle, page name and options are fixed), so the walk's
    // claim-on-first-sighting selects the same component a
    // claim-on-resolved-lookup would.
    //
    // The one component this route does NOT serve is a ROOT-LEVEL
    // `page:header` (a region's entry or a `slots.<slot>` entry): its copy is
    // addressed by page name below, and reading `components.<id>` for it too
    // would give one string two addresses. The
    // condition is written to MIRROR the extractor's emission exception in
    // `collectExpectedEntries` (`packages/cli`) — same shape, opposite verb —
    // so the pair the shared walk exists to prevent cannot reopen from this
    // side. `nested` keeps a `page:header` inside a container on the id route,
    // which is the only route that reaches it.
    //
    // The walk's `addressed` arbitration is deliberately NOT touched: a
    // root-level `page:header`'s id still CLAIMS its bundle entry and still
    // blocks a nested namesake. Which component owns an id is a property of
    // the document, decided identically for every consumer of the walk; only
    // whether this consumer READS the entry changes here, and the extractor
    // blocks the namesake the same way.
    // The base's component of the same id, and its `properties`
    // (`packagedPageParts`' three answers), for every rule below.
    const packagedComponent = addressed ? packaged.component(id as string) : undefined;
    const packagedProps = packagedComponent === undefined
      ? (base === undefined ? undefined : {})
      : asRecord(packagedComponent.properties) ?? {};

    let copy: Partial<Record<PageComponentCopyKey, string>> | undefined;
    if (addressed && (nested || component.type !== PAGE_HEADER_COMPONENT)) {
      // Key by key, each from the catalog its own served value earns:
      // compared where the copy lands, the base's value read in the same place.
      const fromUnchanged = lookupPageComponentCopy(catalogs.unchanged, name, id as string, opts);
      const fromChanged = lookupPageComponentCopy(catalogs.changed, name, id as string, opts);
      for (const key of PAGE_COMPONENT_COPY_KEYS) {
        const packagedCopy = packagedComponent === undefined
          ? undefined
          : { [key]: pageComponentCopyValue(packagedComponent, key) };
        const changed = valueOverridesPackagedBase(packagedCopy, key, pageComponentCopyValue(component, key));
        const text = (changed ? fromChanged : fromUnchanged)?.[key];
        if (text !== undefined) (copy ??= {})[key] = text;
      }
    }

    let next = component;
    if (copy) {
      const { label: copyLabel, ...propCopy } = copy;
      // `label` lands wherever the author declared it. `PageComponentSchema`
      // has a top-level `label` AND an open `properties` bag, and different
      // components use different slots — writing both would invent a key the
      // author never authored, and writing only one would silently miss half
      // the components.
      const labelAtTopLevel = copyLabel !== undefined && typeof component.label === 'string';
      next = {
        ...component,
        ...(labelAtTopLevel ? { label: copyLabel } : {}),
        properties: {
          ...component.properties,
          ...propCopy,
          ...(copyLabel !== undefined && !labelAtTopLevel ? { label: copyLabel } : {}),
        },
      };
    }

    // A `page:tabs` component's tab labels, keyed by each item's `value` under
    // the tabs component's own id (`pages.<name>.components.<id>.items`). Read
    // on the same `addressed` arbitration as the component copy above, so an
    // entry belongs to one tabs component. The walk keeps a visitor's edit to
    // a panel's own keys and still descends the authored panel children.
    if (addressed && component.type === PAGE_TABS_COMPONENT_TYPE) {
      next = translatePageTabItems(next, catalogs, name, id as string, opts, packagedProps);
    }

    // An `object-form`'s thank-you panel, under the form component's own id
    // (`pages.<name>.components.<id>.submitBehavior`), on the same
    // `addressed` arbitration. The rules are the form view's panel's, through
    // the one function both carriers share, judged against the base's same
    // component's `properties.submitBehavior`.
    if (addressed && component.type === PAGE_FORM_COMPONENT_TYPE) {
      const behavior = next.properties?.submitBehavior;
      const submitBehavior = translateFormSubmitBehavior(
        behavior,
        catalogs,
        (catalog, attr) => lookupPageFormSubmitBehaviorText(catalog, name, id as string, attr, opts),
        packagedProps,
      );
      if (submitBehavior !== behavior) {
        next = { ...next, properties: { ...next.properties, submitBehavior } };
      }
    }

    // The page-name header route addresses THE page's header, so it stops at
    // root level — nested components are reached by the id route only.
    if (nested) return next;
    if (next.type !== PAGE_HEADER_COMPONENT) return next;
    // One call for a region root and a slot root alike: both arrive here with
    // `nested: false`, so the fallback order cannot differ between them.
    const authoredTitle = next.properties?.title;
    const titleChanged = valueOverridesPackagedBase(packagedHeaderProps, 'title', authoredTitle);
    const bundleHeaderTitle = lookupPageAttr(catalogFor(catalogs, titleChanged), name, 'title', opts);
    const headerSubtitle = lookupPageAttr(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedHeaderProps, 'subtitle', next.properties?.subtitle)),
      name, 'subtitle', opts,
    );
    // A title the override left as the base wrote it restates the BASE's
    // label, and translates as that label does; the override's own title
    // restates the served label.
    const restated = titleChanged || base === undefined
      ? { label: doc.label, translation: bundleLabel }
      : { label: base.label, translation: lookupPageAttr(catalogs.unchanged, name, 'label', opts) };
    const headerTitle = resolvePageHeaderTitle(
      bundleHeaderTitle, bundleLabel, restated, authoredTitle,
      headerDerivesFromRecord(doc, next),
    );
    if (headerTitle === undefined && headerSubtitle === undefined) return next;
    return {
      ...next,
      properties: {
        ...next.properties,
        // No `copy?.title` guard: the id route is not read for a region-level
        // `page:header` at all, so there is nothing here to defer to. A guard
        // that can never fire is a phantom check — it would read as "the id
        // route still wins sometimes", which is exactly what the ruling ended.
        ...(headerTitle !== undefined ? { title: headerTitle } : {}),
        ...(headerSubtitle !== undefined ? { subtitle: headerSubtitle } : {}),
      },
    };
  });

  const interfaceConfig = translateInterfaceTabs(doc, catalogs, opts, base);

  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(regions !== undefined ? { regions } : {}),
    ...(slots !== undefined ? { slots } : {}),
    ...(interfaceConfig !== undefined ? { interfaceConfig } : {}),
  };
}

/**
 * Translate a list page's `interfaceConfig.userFilters.tabs[].label` against
 * `objects.<object>._tabs.<tab_name>.label` (#5377). Returns `undefined` when
 * the page has no tab bar or nothing resolved, so `translatePage` leaves the
 * key off the copy entirely.
 *
 * **This is where `ViewTabSchema` is actually rendered.** Its one carrier is
 * `UserFiltersSchema.tabs` (page-only preset bar, ADR-0047), which objectui's
 * `TabFilters` draws from a page's `interfaceConfig`. The list view's own
 * `tabs` is a `retiredKey` tombstone (@objectstack/spec 17.5.0): nothing ever
 * drew it, and a named list-view preset is a `listViews` entry, which the
 * saved-view switcher renders as a tab. So there is no second carrier to
 * translate.
 *
 * The object comes from `interfaceConfig.source` — the page's own binding for
 * the records these presets filter — falling back to the page-level `object`.
 * Same order `i18n-extract` uses when it scaffolds the keys, and the same
 * "component's own binding first" discipline `_sections` follows.
 *
 * Each tab is judged against the packaged page's tab of the same `name`
 * ({@link labelCatalogs}; `base` is {@link TranslateDocumentOptions.packagedBase}).
 */
function translateInterfaceTabs(
  doc: PageLike,
  catalogs: LabelCatalogs,
  opts: ResolveOptions | undefined,
  base: Record<string, unknown> | undefined,
): PageLike['interfaceConfig'] | undefined {
  const cfg = doc.interfaceConfig;
  if (!cfg || typeof cfg !== 'object') return undefined;
  const userFilters = cfg.userFilters;
  if (!userFilters || typeof userFilters !== 'object' || !Array.isArray(userFilters.tabs)) {
    return undefined;
  }
  const objectName = typeof cfg.source === 'string' && cfg.source.length > 0
    ? cfg.source
    : doc.object;
  if (!objectName) return undefined;

  const packagedFilters = base === undefined
    ? undefined
    : asRecord(asRecord(base.interfaceConfig)?.userFilters) ?? {};
  let changed = false;
  const tabs = userFilters.tabs.map((tab) => {
    if (!tab || typeof tab !== 'object') return tab;
    const packagedTab = packagedPart(packagedFilters, 'tabs', (candidate) => candidate.name === tab.name);
    const label = lookupTabLabel(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedTab, 'label', tab.label)),
      objectName, tab, opts,
    );
    if (label === undefined) return tab;
    changed = true;
    return { ...tab, label };
  });

  return changed ? { ...cfg, userFilters: { ...userFilters, tabs } } : undefined;
}

// ────────────────────────────────────────────────────────────────────────────
// Object metadata resolvers (label / pluralLabel / description / fields / options)
// ────────────────────────────────────────────────────────────────────────────

/** Minimal object metadata shape consumed by `translateObject`. */
export interface ObjectLike {
  name: string;
  label?: string;
  pluralLabel?: string;
  description?: string;
  fields?: Record<string, ObjectFieldLike> | ObjectFieldLike[];
  /** Actions declared inline on the object (`Object.actions`). */
  actions?: ActionLike[];
  /**
   * List views embedded in the object document (`Object.listViews`), keyed by
   * view name. Each entry is narrowed at runtime to the copy
   * {@link translateObject} overlays; the record key is the `_views` key.
   */
  listViews?: Record<string, unknown>;
}

/**
 * Minimal field shape consumed by `translateObject`. It names only keys
 * `FieldSchema` declares: there is no `help` here, because a field spells its
 * help text `description` / `inlineHelpText`. The bundle's field `help` entry
 * is served on an authored `inlineHelpText` when the field has one, and on
 * `description` only when it has none (see {@link translateObject}).
 */
export interface ObjectFieldLike {
  name?: string;
  label?: string;
  description?: string;
  /** `FieldSchema.inlineHelpText` — the help line the console draws first; `''` reads as absent. */
  inlineHelpText?: string;
  /** `FieldSchema.placeholder` — shown in the empty input, and as the example of an import template; `''` reads as absent. */
  placeholder?: string;
  /** `FieldSchema.nullLabel` — the word an empty value reads; `''` reads as absent. */
  nullLabel?: string;
  options?: Array<{ label?: string; value: string | number | boolean }>;
  [key: string]: any;
}

function lookupObjectField<K extends 'label' | 'pluralLabel' | 'description'>(
  bundle: TranslationBundle | undefined,
  objectName: string,
  field: K,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const data = pickData(bundle, code);
    const candidate = data?.objects?.[objectName]?.[field];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupObjectFieldAttr(
  bundle: TranslationBundle | undefined,
  objectName: string,
  fieldName: string,
  attr: 'label' | 'help' | 'description' | 'placeholder' | 'nullLabel',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const data = pickData(bundle, code);
    const candidate = (data?.objects?.[objectName]?.fields?.[fieldName] as any)?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

export interface LocaleDescriptor {
  /** BCP-47 locale code. */
  code: string;
  /**
   * Locale label — the CODE, echoed back, not a display name. Nothing in the
   * tree carries a locale name to set it from, and naming a locale for a UI is
   * the client's job (#7634); `GetLocalesResponseSchema` declares it that way.
   */
  label: string;
  /** Whether this is the stack's default locale. */
  isDefault: boolean;
}

/**
 * Turn `II18nService.getLocales()` — a bare `string[]` — into the descriptor
 * list `GetLocalesResponseSchema` declares for `GET /i18n/locales`.
 *
 * Shared for the same reason `resolveObjectFieldLabels` is: the dispatcher
 * domain and service-i18n both once served this route (service-i18n's mount
 * was retired by #23347; the dispatcher owns it), and when each kept its
 * own copy they diverged. service-i18n mapped to descriptors; the dispatcher
 * passed the raw `string[]` straight through, so the SAME endpoint returned
 * `['en','zh-CN']` or `[{code,label,isDefault}]` depending on which provider
 * happened to mount it — and the dispatcher's form contradicted both the
 * declared schema and the SDK's `GetLocalesResponse` type. Exactly the split
 * #3833 found in the field-labels derivation, one route over.
 *
 * `label` is the code: no locale display-name source exists in the tree, and
 * the schema requires the field. Inventing one here (an ICU display-name
 * table) would be a product decision, not an implementation detail — and one
 * nothing pulls for: the only real consumer of this body, the console's
 * language menu, reads `code` alone and names locales itself (objectui#4039,
 * `apps/console/src/loadLocales.ts`).
 *
 * `GetLocalesResponseSchema` used to describe the field as a display name
 * anyway — declared ≠ enforced, one field wide. #7634 made the declaration say
 * what this produces instead; the `label === code` convention is pinned in the
 * tests below, on both sides.
 *
 * One entry per language, by its platform locale table tag (ruling F of
 * #29349: `zh-Hans` is the write tag, `zh-CN` a read alias). A provider's
 * list can name one language twice — a platform bundle loaded as `zh-CN`
 * beside a package's `zh-Hans`, or a declaration written before the table
 * existed — and a client that negotiates against the codes would then pick
 * the legacy spelling and miss whatever was written under the table tag.
 * Each code is read through {@link platformLocaleTagOf}; the first code of
 * a language keeps the slot, under the table tag, and later spellings of it
 * are dropped. A code the table does not know (`th`, `fr-CA`) is listed as
 * written. `isDefault` marks the entry whose language is the default's, so a
 * `zh-CN` default marks the `zh-Hans` entry.
 */
export function toLocaleDescriptors(
  codes: readonly string[] | undefined,
  defaultLocale?: string,
): LocaleDescriptor[] {
  if (!codes) return [];
  const fold = (locale: string): string => platformLocaleTagOf(locale) ?? locale;
  const defaultTag = typeof defaultLocale === 'string' ? fold(defaultLocale) : undefined;
  // A Set keeps first-seen order: the first spelling of a language holds its slot.
  const tags = [...new Set(codes.map(fold))];
  return tags.map((code) => ({ code, label: code, isDefault: code === defaultTag }));
}

/**
 * Normalize an app's declared `i18n.supportedLocales` into the value an
 * `II18nService` stores for `setSupportedLocales` — or `undefined`, meaning
 * "no narrowing".
 *
 * [#7679] Shared for the same reason `toLocaleDescriptors` above is: BOTH
 * providers of the `i18n` slot implement `setSupportedLocales`
 * (`createMemoryI18n` in core, `FileI18nAdapter` in service-i18n) and either
 * one can be the provider behind `GET /i18n/locales`, which the runtime HTTP
 * dispatcher mounts (#23347). Two copies of "what
 * counts as a declaration" is how the same route came to answer in two shapes
 * before (#3636), one narrowing rule over.
 *
 * `undefined` — no narrowing — is returned for every input that is not a
 * declaration of at least one usable code:
 * - absent / not an array: the app opted into nothing, so it keeps reporting
 *   every loaded locale. Narrowing an undeclared app to zero (or to its
 *   default alone) would silently regress every app that predates #7679.
 * - an array that yields no usable code (empty, or nothing but blanks and
 *   non-strings): read as an authoring accident rather than as "serve no
 *   locales at all". An empty report breaks every picker built on this route,
 *   and `TranslationConfigSchema` requires `supportedLocales` when `i18n` is
 *   declared at all — so the empty array is not a shape the spec asks anyone
 *   to write.
 *
 * Otherwise: the declared codes, trimmed, de-duplicated, in DECLARED order.
 * Order is preserved because it is authored — a picker rendering the list in
 * the order the app wrote it is the useful default, and the loaded-key order
 * it replaces was an insertion-order accident of plugin registration.
 */
export function normalizeSupportedLocales(
  locales: readonly string[] | undefined,
): string[] | undefined {
  if (!Array.isArray(locales)) return undefined;
  const seen = new Set<string>();
  for (const raw of locales) {
    if (typeof raw !== 'string') continue;
    const code = raw.trim();
    if (code) seen.add(code);
  }
  return seen.size > 0 ? [...seen] : undefined;
}

/**
 * Enumerate an object's translated field labels out of ONE locale's
 * `TranslationData` — the `GET /i18n/labels/:object/:locale` body.
 *
 * Distinct from `lookupObjectFieldAttr` above, which answers "what is this
 * one field called" against a whole bundle and a locale chain. This answers
 * "which fields does this locale translate at all", which is what the
 * endpoint returns and what no per-field lookup can produce.
 *
 * Shared deliberately. Both serving surfaces once derived this map — the
 * dispatcher domain body and service-i18n's own route, retired by #23347, so
 * the runtime HTTP dispatcher now mounts the endpoint — and this is the only
 * path there is: `getFieldLabels` is optional on `II18nService` and NOTHING
 * implements it (neither `memory-i18n` nor `file-i18n-adapter`), so the
 * "dedicated method" branch the dispatcher checks first (as service-i18n's
 * route did) is dead and this derivation always runs. Keeping one copy each
 * was how the dispatcher was
 * left scanning the retired flat `o.<object>.fields.<field>` dialect after
 * #3778 converged the tree on nested `objects.<object>.fields.<field>.label`
 * and fixed only service-i18n's copy — a scan that cannot match a real bundle,
 * so that route returned `{}` for every provider (#3833).
 *
 * Fields with no non-empty `label` are omitted rather than emitted blank:
 * partial translation is the normal state (see `ObjectTranslationDataSchema`),
 * and a caller merges what comes back over its source labels. That rule is
 * also what lets `ResolvedFieldLabel.label` be required — an entry exists
 * precisely because a label was found, so a field carrying only `help` yields
 * no entry rather than one with a blank label.
 *
 * Each entry carries `help` and `options` alongside `label`, which is what
 * `GetFieldLabelsResponseSchema` has always declared. Both surfaces used to
 * emit a bare `Record<string, string>` instead, so the endpoint contradicted
 * its own response schema AND discarded translations the bundle already
 * carried — `FieldTranslationSchema` populates `help` and `options`, and
 * objectui reads exactly those (as `fieldOptions.<obj>.<fld>.<value>`) off the
 * full-bundle route, because this endpoint could not give them to it (#3847).
 */
export interface ResolvedFieldLabel {
  /** Translated field label. Required — an entry exists only because it has one. */
  label: string;
  /** Translated help text, when the bundle carries one. */
  help?: string;
  /** Option value → translated option label, when the bundle carries them. */
  options?: Record<string, string>;
}

/**
 * The caller's preferred locale from an `Accept-Language` header value — the
 * highest-priority tag, with its quality weight stripped
 * (`zh-CN,zh;q=0.9,en;q=0.8` → `zh-CN`). Returns `undefined` for an absent or
 * empty header.
 *
 * One implementation because two transports need the same answer: REST reads it
 * for metadata translation AND for the execution context's locale, while the
 * runtime dispatcher reads it for the latter (#3957). A message rendered from a
 * different locale than the labels around it is the inconsistency that issue is
 * about, so the two must not drift.
 */
export function preferredLocaleFromHeader(
  header: string | null | undefined,
): string | undefined {
  if (typeof header !== 'string' || header.length === 0) return undefined;
  const top = header.split(',')[0]?.split(';')[0]?.trim();
  // `*` is "any language" — no preference expressed.
  return top && top !== '*' ? top : undefined;
}

/**
 * Dot-notation i18n key for a field's translated label —
 * `objects.<object>.fields.<field>.label`.
 *
 * The same location {@link resolveObjectFieldLabels} reads out of a bundle
 * object, spelled for consumers that hold an `II18nService` (which takes a key)
 * rather than a `TranslationBundle`. Used by the write-path validator to name
 * the offending field in the caller's language (#3957).
 */
export function objectFieldLabelKey(objectName: string, fieldName: string): string {
  return `objects.${objectName}.fields.${fieldName}.label`;
}

/**
 * Dot-notation i18n key for an OBJECT's translated label —
 * `objects.<object>.label`.
 *
 * The same location {@link translateObject} reads out of a bundle (through
 * `lookupObjectField(bundle, name, 'label')`), spelled for consumers that hold
 * an `II18nService` (which takes a key) rather than a `TranslationBundle` —
 * exactly the relationship {@link objectFieldLabelKey} has to
 * {@link resolveObjectFieldLabels}. Used by the engine to name an object in the
 * caller's language when a data operation is refused (#7307), the way the field
 * key already names the offending field (#3957).
 */
export function objectLabelKey(objectName: string): string {
  return `objects.${objectName}.label`;
}

/**
 * Dot-notation i18n key for a custom validation rule's rejection message —
 * `objects.<object>._validations.<rule>.message` (#14253).
 *
 * The third member of the {@link objectFieldLabelKey} / {@link objectLabelKey}
 * family, and spelled here for the same reason: the consumer holds an
 * `II18nService` (which takes a key), not a `TranslationBundle`. Used by the
 * ObjectQL rule evaluator so an author-written `validations[].message` reaches
 * a rejected caller in that caller's language, the way the built-in field
 * catalog already does (#3957).
 *
 * `ruleName` is `ValidationRuleSchema.name` — including a nested `conditional`
 * branch's own name, which is what the branch's violation is emitted under.
 *
 * ⚠️ This is deliberately NOT the retired `validationMessages` group (#4667,
 * ADR-0049). That one was keyed by rule name at the bundle's top level, so it
 * could not distinguish two objects' rules, and — the reason it was retired —
 * nothing read it. This address is object-scoped and has a reader.
 */
export function objectValidationMessageKey(objectName: string, ruleName: string): string {
  return `objects.${objectName}._validations.${ruleName}.message`;
}

/**
 * The translated summary TEMPLATE of an object's activity milestone (ADR-0052
 * §5b.2) — `objects.<object>._milestones.<field>.<value>.summary` — along the
 * locale chain, or `undefined` when no locale of the chain carries a non-empty
 * entry.
 *
 * A milestone declares no name: the watched `field` and the `value` it fires
 * on are what fire it, so the pair is its address. `field` and `value` are each
 * ONE key (a value is never split on a dot). The answer is a template with the
 * authored `{field}` tokens; the caller interpolates it.
 *
 * Deliberately not overlaid by {@link translateObject}: a served object that
 * carried the translated template would round-trip it into the authored
 * declaration on the next Studio save. The one reader is the activity timeline,
 * which composes a fired milestone's row in its reader's language.
 */
export function resolveObjectMilestoneSummary(
  bundle: TranslationBundle | undefined,
  objectName: string,
  field: string,
  value: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const objects = asRecord(asRecord(pickData(bundle, code))?.objects);
    const milestones = asRecord(asRecord(objects?.[objectName])?._milestones);
    const candidate = asRecord(asRecord(milestones?.[field])?.[value])?.summary;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Dot-notation i18n key for a refused `end` node's message —
 * `flows.<flow>.refusals.<node_id>.message` (#22450).
 *
 * A sibling of {@link objectValidationMessageKey}, spelled here for the same
 * reason: its consumer holds an `II18nService` (which takes a key), not a
 * `TranslationBundle`. Used by the automation engine, which picks the
 * translated TEMPLATE in the run's locale (`AutomationContext.locale`) before
 * it renders the `{{ }}` holes. The run stores the refusal already rendered,
 * so nothing downstream could translate it afterwards.
 *
 * `flowName` is `Flow.name` and `nodeId` is the refusing `end` node's
 * `FlowNode.id`, the same addressing the `screens` group uses.
 */
export function flowRefusalMessageKey(flowName: string, nodeId: string): string {
  return `flows.${flowName}.refusals.${nodeId}.message`;
}

/**
 * Dot-notation i18n key for a `save_notice` node's message —
 * `flows.<flow>.notices.<node_id>.message` (#28251).
 *
 * The sibling of {@link flowRefusalMessageKey}, for the same reason and with
 * the same reader: the automation engine picks the translated TEMPLATE before
 * it renders the `{{ }}` holes, here in the triggering writer's locale (the
 * record-change trigger hands it with the notice channel), because the
 * create/update answer carries the notice already rendered.
 *
 * `flowName` is `Flow.name` and `nodeId` the `save_notice` node's
 * `FlowNode.id`.
 */
export function flowNoticeMessageKey(flowName: string, nodeId: string): string {
  return `flows.${flowName}.notices.${nodeId}.message`;
}

/**
 * Dot-notation i18n key for the text a `create_record` / `update_record` node
 * writes into a field — `flows.<flow>.records.<node_id>.fields.<field>`
 * (ruling 6913660232 on objectstack#34062, letter B).
 *
 * The sibling of {@link flowNoticeMessageKey}, for the same reason: the
 * automation engine picks the translated TEMPLATE before it fills the
 * `{{ }}` holes, because the record keeps the text already rendered. Unlike
 * every other flow key it is picked in the ORGANIZATION's language (its
 * Localization setting when somebody set it, else the app's declared
 * `i18n.defaultLocale`), never the run's: stored text is data the whole
 * organization reads, not a prompt for the person who started the run.
 *
 * `flowName` is `Flow.name`, `nodeId` the record node's `FlowNode.id`, and
 * `fieldName` the key of its `fields` map whose value is a text envelope
 * (`{ dialect: 'template', source }`, `FlowRecordFieldValueSchema`).
 */
export function flowRecordFieldTextKey(flowName: string, nodeId: string, fieldName: string): string {
  return `flows.${flowName}.records.${nodeId}.fields.${fieldName}`;
}

/**
 * Dot-notation i18n key for a hook's declared refusal message —
 * `hooks.<hook>.refusals.<CODE>.message` (#26170, maintainer ruling 6431311681
 * letter A), or, given a declared reason under the code (#33214, ruling
 * 6879477573 S1), `hooks.<hook>.refusals.<CODE>.reasons.<REASON>.message`.
 *
 * A sibling of {@link objectValidationMessageKey} and
 * {@link flowRefusalMessageKey}, spelled here for the same reason: its consumer
 * holds an `II18nService` (which takes a key), not a `TranslationBundle`. Used
 * by the hook runtime (the sandboxed body runner and the in-process handler
 * seam), which answers a throw of a declared code (`HookSchema.refusals`) with
 * this translation in the caller's locale (`HookContext.session.locale`), the
 * declared sentence on a miss.
 *
 * `hookName` is `Hook.name` and `code` the catalogue's key — by hook, never by
 * object, so a hook bound to several objects or to `'*'` owns one translation
 * per code.
 */
export function hookRefusalMessageKey(hookName: string, code: string, reason?: string): string {
  return reason === undefined
    ? `hooks.${hookName}.refusals.${code}.message`
    : `hooks.${hookName}.refusals.${code}.reasons.${reason}.message`;
}

/**
 * Dot-notation i18n key for a hook's declared text —
 * `hooks.<hook>.texts.<key>.message` (#34374, ruling 6913660232 parameter 7).
 *
 * The sibling of {@link hookRefusalMessageKey} for a sentence the hook WRITES
 * into a record rather than refuses with: the hook runtime answers
 * `ctx.text(key, params)` with this translation in the ORGANIZATION's language
 * (never the caller's), the declared sentence on a miss, and fills its holes
 * after. By hook, never by object.
 */
export function hookTextMessageKey(hookName: string, key: string): string {
  return `hooks.${hookName}.texts.${key}.message`;
}

/**
 * Dot-notation i18n key for an action's declared refusal message (#34273,
 * `ActionSchema.refusals`) — the action twin of {@link hookRefusalMessageKey},
 * at the address every action translation is read at
 * ({@link actionTranslationNode}):
 *
 *  - a bound action: `objects.<object>._actions.<action>.refusals.<CODE>.message`;
 *  - an object-less action: `globalActions.<action>.refusals.<CODE>.message`;
 *
 * and, given a declared reason under the code,
 * `….refusals.<CODE>.reasons.<REASON>.message`.
 *
 * Used by the action body runner, which answers a throw of a declared code
 * with this translation in the caller's locale (`ExecutionContext.locale`),
 * the declared sentence on a miss. `objectName` is the action's OWN object —
 * `objectName` on its declaration, or the object that declares it inline —
 * never the object a caller routed it under, so a bound action never reads
 * `globalActions` and an object-less one never reads an object's group.
 */
export function actionRefusalMessageKey(
  objectName: string | undefined,
  actionName: string,
  code: string,
  reason?: string,
): string {
  const node = actionTranslationNodeKey(objectName, actionName);
  return reason === undefined
    ? `${node}.refusals.${code}.message`
    : `${node}.refusals.${code}.reasons.${reason}.message`;
}

/**
 * Dot-notation i18n key for an action's declared text (#34374 PR2, ruling
 * 6913660232 parameter 7, `ActionSchema.texts`) — the action twin of
 * {@link hookTextMessageKey}, at the address every action translation is read
 * at, beside the action's refusals:
 *
 *  - a bound action: `objects.<object>._actions.<action>.texts.<key>.message`;
 *  - an object-less action: `globalActions.<action>.texts.<key>.message`.
 *
 * Used by the action body runner, which answers `ctx.text(key, params)` with
 * this translation in the ORGANIZATION's language (never the caller's), the
 * declared sentence on a miss, and fills its holes after. `objectName` is the
 * action's OWN object, as for {@link actionRefusalMessageKey}.
 */
export function actionTextMessageKey(objectName: string | undefined, actionName: string, key: string): string {
  return `${actionTranslationNodeKey(objectName, actionName)}.texts.${key}.message`;
}

/** The translation node of an action: `objects.<object>._actions.<action>`, or `globalActions.<action>` with no object. */
function actionTranslationNodeKey(objectName: string | undefined, actionName: string): string {
  return typeof objectName === 'string' && objectName.length > 0
    ? `objects.${objectName}._actions.${actionName}`
    : `globalActions.${actionName}`;
}

/**
 * Dot-notation i18n key for a screen's heading or body text —
 * `flows.<flow>.screens.<node_id>.title` / `.description` (#22507).
 *
 * The sibling of {@link flowRefusalMessageKey}, for the same reason and with
 * the same reader. Both slots are `{{ }}` templates the screen executor renders
 * per run, so the automation engine picks the translated TEMPLATE in the run's
 * locale (`AutomationContext.locale`) through the `i18n` service, which takes a
 * key, and only then fills the holes. That is the rule the maintainer's ruling
 * on #22507 states once: a user-read flow string the server renders per run is
 * translated where it is rendered, in the run's locale, before its holes are
 * filled, and a client overlay never touches a server-rendered slot.
 *
 * `flowName` is `Flow.name`, `nodeId` the screen node's `FlowNode.id` (the
 * client's `ScreenSpec.nodeId`), and `key` one of {@link FLOW_SCREEN_COPY_KEYS}.
 */
export function flowScreenCopyKey(flowName: string, nodeId: string, key: FlowScreenCopyKey): string {
  return `flows.${flowName}.screens.${nodeId}.${key}`;
}

/**
 * Dot-notation i18n key for a flow's terminal text —
 * `flows.<flow>.successMessage` / `flows.<flow>.errorMessage` (#28054).
 *
 * The sibling of {@link flowScreenCopyKey}, for the same reason and with the
 * same reader. Both are `{{ }}` templates the engine renders at the run's
 * terminal exit (`FLOW_TEXT_SLOTS` in `automation/flow-text-slot-template.ts`),
 * so it picks the translated TEMPLATE in the run's locale through the `i18n`
 * service and only then fills the holes — the rule of the maintainer's ruling
 * on #22507: a user-read flow string the server renders per run is translated
 * where it is rendered, and a client overlay never touches a server-rendered
 * slot.
 *
 * `flowName` is `Flow.name` and `key` one of {@link FLOW_TERMINAL_MESSAGE_KEYS}.
 */
export function flowTerminalMessageKey(flowName: string, key: FlowTerminalMessageKey): string {
  return `flows.${flowName}.${key}`;
}

export function resolveObjectFieldLabels(
  data: TranslationData | undefined,
  objectName: string,
): Record<string, ResolvedFieldLabel> {
  const fields = data?.objects?.[objectName]?.fields;
  const labels: Record<string, ResolvedFieldLabel> = {};
  if (!fields) return labels;
  for (const [fieldName, field] of Object.entries(fields)) {
    const label = field?.label;
    if (typeof label !== 'string' || label.length === 0) continue;
    const entry: ResolvedFieldLabel = { label };
    if (typeof field.help === 'string' && field.help.length > 0) entry.help = field.help;
    // Only a non-empty map — an empty `options: {}` would claim the field has
    // translated options and hand back none.
    if (field.options && Object.keys(field.options).length > 0) entry.options = { ...field.options };
    labels[fieldName] = entry;
  }
  return labels;
}

function lookupObjectFieldOption(
  bundle: TranslationBundle | undefined,
  objectName: string,
  fieldName: string,
  optionValue: string | number | boolean,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  const key = String(optionValue);
  for (const code of localeChain(opts)) {
    const data = pickData(bundle, code);
    const map = data?.objects?.[objectName]?.fields?.[fieldName]?.options as
      | Record<string, string>
      | undefined;
    const candidate = map?.[key];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Built-in labels for the platform-injected system fields — the full set
 * `injectedSystemColumnDefs` (`../data/injected-system-column-provenance`)
 * spreads onto every eligible object with English labels: the tenant scope
 * anchor `organization_id`, the audit family `created_*` / `updated_*`,
 * `owner_id`, `owning_company_id` and the ownership
 * `queue` (ADR-0142 D3). Custom objects carry no
 * per-object translation entries for these, so without a fallback every
 * localized surface — list headers, export files, import templates, the
 * `/meta` read exits — leaks the English default (e.g. an otherwise
 * fully-Chinese import template with an `Owner` column, or an
 * `Organization` field on every business object of a zh-CN tenant).
 *
 * The identity-stable definitions themselves are never localised in place:
 * the ObjectQL registry and the served-document strip read them by exact
 * identity, so display-name resolution is a read-exit concern that lives
 * HERE, keyed by field name, and applies only while the served label still
 * equals the definition's English default (see `builtinSystemFieldLabel`).
 * A row's `en` therefore MUST equal the definition's `label` byte for byte
 * — one that drifts silently stops matching and the column leaks English
 * again; `i18n-resolver.test.ts` pins the pairing from the provenance
 * module's own definitions.
 *
 * Wording matches the generated platform bundles (`*.objects.generated.ts`)
 * so a system field reads the same on custom and platform objects.
 * `owning_company_id` has no bundle leaf of its own (injected, hidden,
 * declared by no platform object), so its wording composes the ownership
 * qualifier the bundles' `sys_user.primary_business_unit_id` leaves use with
 * their `sys_business_unit` kind option `company`.
 *
 * Every row carries every language of the platform locale table
 * (`PLATFORM_LOCALES`), and so does every row of the description table: a
 * reader's language needs no declaration by the project to be read here.
 * `i18n-resolver.test.ts` fails for a language added to the table alone.
 */
const SYSTEM_FIELD_LABELS: Record<string, Record<string, string>> = {
  organization_id: {
    en: 'Organization', 'zh-CN': '组织', 'ja-JP': '組織', 'es-ES': 'Organización',
    'zh-Hant': '組織', ar: 'المؤسسة', fr: 'Organisation', 'pt-BR': 'Organização', ru: 'Организация', de: 'Organisation', ko: '조직',
  },
  owner_id: {
    en: 'Owner', 'zh-CN': '负责人', 'ja-JP': '所有者', 'es-ES': 'Propietario',
    'zh-Hant': '負責人', ar: 'المالك', fr: 'Propriétaire', 'pt-BR': 'Proprietário', ru: 'Владелец', de: 'Eigentümer', ko: '소유자',
  },
  created_at: {
    en: 'Created At', 'zh-CN': '创建时间', 'ja-JP': '作成日時', 'es-ES': 'Creado el',
    'zh-Hant': '建立時間', ar: 'تاريخ الإنشاء', fr: 'Créé le', 'pt-BR': 'Criado em', ru: 'Создано', de: 'Erstellt am', ko: '생성 시각',
  },
  created_by: {
    en: 'Created By', 'zh-CN': '创建人', 'ja-JP': '作成者', 'es-ES': 'Creado por',
    'zh-Hant': '建立者', ar: 'المُنشئ', fr: 'Créé par', 'pt-BR': 'Criado por', ru: 'Кем создано', de: 'Erstellt von', ko: '만든 사람',
  },
  updated_at: {
    en: 'Last Modified At', 'zh-CN': '更新时间', 'ja-JP': '更新日時', 'es-ES': 'Actualizado el',
    'zh-Hant': '更新時間', ar: 'تاريخ التحديث', fr: 'Mis à jour le', 'pt-BR': 'Atualizado em', ru: 'Обновлено', de: 'Aktualisiert am', ko: '수정 시각',
  },
  updated_by: {
    en: 'Last Modified By', 'zh-CN': '更新人', 'ja-JP': '更新者', 'es-ES': 'Actualizado por',
    'zh-Hant': '更新者', ar: 'حدّثه', fr: 'Mis à jour par', 'pt-BR': 'Atualizado por', ru: 'Кем обновлено', de: 'Aktualisiert von', ko: '수정한 사람',
  },
  owning_company_id: {
    en: 'Owning Company', 'zh-CN': '归属公司', 'ja-JP': '所属会社', 'es-ES': 'Empresa propietaria',
    'zh-Hant': '歸屬公司', ar: 'الشركة المالكة', fr: 'Entreprise propriétaire', 'pt-BR': 'Empresa proprietária', ru: 'Компания-владелец', de: 'Zugehöriges Unternehmen', ko: '소속 회사',
  },
  queue: {
    en: 'Queue', 'zh-CN': '队列', 'ja-JP': 'キュー', 'es-ES': 'Cola',
    'zh-Hant': '佇列', ar: 'قائمة الانتظار', fr: 'File d’attente', 'pt-BR': 'Fila', ru: 'Очередь', de: 'Warteschlange', ko: '대기열',
  },
};

/**
 * Every locale the built-in system-field labels above carry a row for, `en`
 * included — derived from the table, never listed by hand.
 *
 * These are locales a `/meta` read translates an injected column's label into
 * with NO bundle registered for them at all: the request's `Accept-Language`
 * is matched against this table directly (`builtinSystemFieldLabel`). So a
 * write door that must recognise a served label coming back as a translation
 * — and keep it out of the stored document, where it would read as the
 * author's own field — has to try these locales as well as the bundle's own
 * (`@objectstack/metadata-protocol`'s save door does).
 */
export const BUILTIN_SYSTEM_FIELD_LABEL_LOCALES: readonly string[] = Object.freeze([
  ...new Set(Object.values(SYSTEM_FIELD_LABELS).flatMap((entry) => Object.keys(entry))),
]);

/**
 * Fallback label for a platform-injected system field, honouring the same
 * locale-matching rules as bundle lookup (exact → case-insensitive → platform
 * table language → base language → variant). Applied only when the field
 * still carries its injected English default — an author's custom label is
 * never overridden.
 */
function builtinSystemFieldLabel(
  fieldName: string,
  currentLabel: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  const entry = SYSTEM_FIELD_LABELS[fieldName];
  if (!entry) return undefined;
  if (currentLabel !== undefined && currentLabel !== entry.en) return undefined;
  return builtinRowText(entry, opts);
}

/**
 * The same for the field's description ({@link SYSTEM_FIELD_DESCRIPTIONS}). A
 * field that carries none is served none: only the injected text is translated.
 */
function builtinSystemFieldDescription(
  fieldName: string,
  currentDescription: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  const entry = SYSTEM_FIELD_DESCRIPTIONS[fieldName];
  return entry && currentDescription === entry.en ? builtinRowText(entry, opts) : undefined;
}

/** A built-in row's text for the first locale of the chain it carries. */
function builtinRowText(entry: Readonly<Record<string, string>>, opts?: ResolveOptions): string | undefined {
  for (const code of localeChain(opts)) {
    const resolved = resolveBundleLocale(entry, code);
    if (resolved !== undefined) return entry[resolved];
  }
  return undefined;
}

/**
 * [#8284] Whether a document scalar has been EXPLICITLY set — i.e. it no
 * longer carries the value the package shipped. The scalars asked about are an
 * object's three (`label`, `pluralLabel`, `description`), a validation rule's
 * `message` and an activity milestone's `summary` (each section below).
 *
 * This is comparison-based provenance, and it is the whole mechanism: no flag
 * is carried through the fold, nothing is stamped on the document, and the
 * question is answered from the two values alone. A scalar that still equals
 * the packaged base is a packaged default (the catalog is its translation); a
 * scalar that differs was authored by somebody — a code-shipped
 * `objectExtensions` overlay, or the tenant's own Studio rename — and the
 * catalog, which translates the packaged default, has nothing to say about it.
 *
 * Deliberately conservative in three ways, so this can only ever WITHHOLD the
 * catalog from a value that provably diverged:
 *
 *  - no base document supplied → `false` (the serving layer could not answer;
 *    "unknown" is not "authored", and every pre-#8284 caller keeps its
 *    behaviour);
 *  - a non-string / empty document value → `false` (there is nothing to
 *    protect, and the catalog is still the best answer available);
 *  - equality is exact. The ruled edge — a tenant renaming an object to
 *    exactly the packaged string — is a no-op: the catalog still applies, and
 *    the tenant sees the packaged translation of the word they typed.
 *
 * ## [ADR-0029 D9.2a] Exported, because the SAME question is asked one layer down
 *
 * The 2026-08-13 ruling settled catalog-vs-explicit-scalar here. The 2026-08-13
 * ruling (ADR-0029 D9.2a) settled extension-vs-tenant-overlay inside the object FOLD —
 * `mergeObjectDefinitions` applies an extender's scalar only while the fold's
 * base still carries the packaged owner's value — and required it be "the same
 * comparison-based mechanism, one layer down", explicitly not a second
 * comparison shape. So it is this predicate, imported by
 * `@objectstack/objectql`'s `SchemaRegistry`, rather than a copy free to drift
 * from it: one sentence — *an explicit override beats a packaged default* —
 * with one implementation, at both layers.
 *
 * ⛔ The three conservative edges above are therefore load-bearing in two
 * places. Widening any of them widens the fold's precedence rule too.
 *
 * ## `message` — a validation rule's, judged on both of its readers
 *
 * A rule's `message` is served on `/meta` ({@link translateObjectValidations})
 * and returned in the refusal of a write by `@objectstack/objectql`'s rule
 * evaluator, and both apply the catalog only while the served message still
 * equals the packaged rule's of the same name (ADR-0029 D9.2a). The evaluator
 * translates through {@link translateObject}, with the packaged RULE in its
 * `packagedBase`, so a tenant's rewrite is judged by one comparison on both
 * readers and the two keep answering one sentence. The key is the only thing
 * it adds: the three edges above hold for it unchanged.
 *
 * ## `summary` — an activity milestone's, judged on the feed reader
 *
 * The audit plugin's feed translates a packaged milestone's `summary` only
 * while the served milestone's still equals the packaged one of the same
 * `field` + `value` pair (ADR-0029 D9.2a), asking through this export with the
 * packaged MILESTONE as `base`.
 */
export function scalarOverridesPackagedBase(
  base: unknown,
  key: 'label' | 'pluralLabel' | 'description' | 'message' | 'summary',
  value: unknown,
): boolean {
  return valueOverridesPackagedBase(base, key, value);
}

/**
 * [#20680] The ONE comparison behind {@link scalarOverridesPackagedBase},
 * keyed by any attribute name — the exported predicate's key union names the
 * scalars its callers ask about (an object's three, a validation rule's
 * `message`, an activity milestone's `summary`), and the dashboard translator
 * ({@link translateDashboard}) asks the same question of `title`, which that
 * union does not carry; the view translator ({@link translateView}, #20731)
 * asks it of a bulk-action def's `confirmText`, its params' `help`, a form
 * section's `label` / `description` (#23632) and its entries' `label` /
 * `placeholder` / `helpText`. One
 * implementation, so the three conservative edges documented on the exported
 * predicate hold for every caller alike; ⛔ never a second copy of the
 * comparison.
 */
function valueOverridesPackagedBase(base: unknown, key: string, value: unknown): boolean {
  if (!base || typeof base !== 'object') return false;
  if (typeof value !== 'string' || value.length === 0) return false;
  return (base as Record<string, unknown>)[key] !== value;
}

/**
 * The entry of an inline locale map that belongs to the REQUESTED locale: the
 * entry the console's writer (`localeWriteKey` beside `pickLocalized` in
 * `ui/packages/i18n/src/pickLocalized.ts`) replaces for an edit made in that
 * locale, so the entry an edit lands in is the entry this gate asks about.
 *
 *  1. the exact tag;
 *  2. where the platform table splits the base language by script (`zh` into
 *     `zh-Hans` and `zh-Hant`): the bare base, then the first sibling, that
 *     mean the locale's own script ({@link platformLocaleTagOf}), and nothing
 *     else, so a `zh-TW` request never takes a Simplified `zh` or `zh-CN`
 *     entry for its own;
 *  3. otherwise the bare base (`pt` for `pt-BR`), then the first sibling
 *     sharing it, in key order.
 *
 * Own string properties only, and never an empty one. ⛔ Never `default` and
 * never an entry of another script: those are display fallbacks for a locale
 * the map has no entry for, and are no statement about the requested locale.
 */
function inlineEntryFor(value: unknown, locale: string | undefined): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const lang = (locale ?? '').trim();
  if (!lang) return undefined;
  const map = value as Record<string, unknown>;
  const usable = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(map, key) && typeof map[key] === 'string' && (map[key] as string).length > 0;
  const key = inlineEntryKeyFor(lang, usable, Object.keys(map));
  return key === undefined ? undefined : (map[key] as string);
}

/** {@link inlineEntryFor}'s selection, as a key. */
function inlineEntryKeyFor(
  lang: string,
  usable: (key: string) => boolean,
  keys: readonly string[],
): string | undefined {
  if (usable(lang)) return lang;
  const base = lang.split('-')[0];
  const siblings = keys.filter((k) => k.split('-')[0] === base && usable(k));
  const script = platformLocaleTagOf(lang);
  const splitsByScript =
    script !== undefined && PLATFORM_LOCALE_TAGS.filter((t) => t.split('-')[0] === script.split('-')[0]).length > 1;
  if (splitsByScript) {
    if (usable(base) && platformLocaleTagOf(base) === script) return base;
    return siblings.find((k) => platformLocaleTagOf(k) === script);
  }
  if (usable(base)) return base;
  return siblings[0];
}

/**
 * Whether an inline locale map's entry for the requested locale is a
 * customer's own text that the BASE's translation must not replace — the
 * map-valued twin of {@link valueOverridesPackagedBase}, which answers the
 * same question for a plain string (`false` for any map). A separate function,
 * not a second limb of that one: the exported {@link scalarOverridesPackagedBase}
 * and the object fold that imports it compare strings only, and stay so.
 *
 * `true` only when the map carries an entry for the requested locale
 * ({@link inlineEntryFor}) AND that entry differs from the packaged base's own
 * entry for the locale: a map equal to the package's own map changes nothing,
 * so a package that ships inline maps keeps reading its bundle exactly as
 * before. No packaged base supplied: `false`, as the string rule answers. A
 * locale the map has no entry for keeps reading the catalog, so a third
 * language still reads its bundle translation, never another locale's entry.
 *
 * Read through {@link slotRead} by {@link translateReport} (name,
 * description) and {@link translateDashboard} (a widget's title and its
 * `emptyState` texts), the label slots the console's report and dashboard panels edit in the current
 * language.
 */
function inlineEntryOverridesPackagedBase(
  base: unknown,
  key: string,
  value: unknown,
  locale: string | undefined,
): boolean {
  if (!base || typeof base !== 'object') return false;
  const entry = inlineEntryFor(value, locale);
  if (entry === undefined) return false;
  return inlineEntryFor((base as Record<string, unknown>)[key], locale) !== entry;
}

/**
 * [#36373] What a report `label` / `description`, a widget `title` or a text of
 * its `emptyState` is read from, and along which locales:
 *
 *  - a plain string the override changed ({@link valueOverridesPackagedBase}):
 *    the pair's own translations along the whole locale chain, as every
 *    changed string reads ({@link catalogFor}); the override's text has no
 *    locale, so any translation of it is a better answer;
 *  - an inline map whose entry for the requested locale is the customer's own
 *    ({@link inlineEntryOverridesPackagedBase}): the pair's translation for
 *    the REQUESTED language only (the same tag, case aside, or another
 *    spelling of the same platform-table tag), with no fallback chain and no
 *    regional variant of another script. The map states its text for that locale,
 *    so a pair translation for another one (`en` down the chain, `zh-TW` for
 *    a `zh-CN` request) is no better answer than it. Rank 1 of ruling record
 *    6631250894 is kept for the locale it speaks about; the base's
 *    translation never answers;
 *  - otherwise: the unchanged catalog, as before.
 */
function slotRead(
  catalogs: LabelCatalogs,
  base: unknown,
  key: string,
  value: unknown,
  opts: TranslateDocumentOptions | undefined,
): { bundle: TranslationBundle | undefined; opts: TranslateDocumentOptions | undefined } {
  if (valueOverridesPackagedBase(base, key, value)) return { bundle: catalogs.changed, opts };
  if (!inlineEntryOverridesPackagedBase(base, key, value, opts?.locale)) return { bundle: catalogs.unchanged, opts };
  const locale = (opts?.locale ?? '').trim();
  const pair = catalogs.changed;
  const own = pair && locale ? samelanguagePairKey(Object.keys(pair), locale) : undefined;
  return {
    bundle: own === undefined ? undefined : ({ [locale]: pair![own] } as TranslationBundle),
    opts: { ...opts, locale, fallbackChain: [] },
  };
}

/**
 * The key of a pair bundle that holds the REQUESTED language, for
 * {@link slotRead}: the same tag (case aside), else a key that names the same
 * platform-table tag ({@link platformLocaleTagOf}: a `zh-CN` request reads a
 * row stored under `zh-Hans`, `ja-JP` one under `ja`). It stops there, before
 * the base-language and regional-variant steps of `pickData`, so a `zh-TW`
 * key never answers a `zh-CN` request.
 */
function samelanguagePairKey(keys: readonly string[], locale: string): string | undefined {
  const folded = locale.toLowerCase();
  const exact = keys.find((code) => code.toLowerCase() === folded);
  if (exact !== undefined) return exact;
  const tag = platformLocaleTagOf(locale);
  return tag === undefined ? undefined : keys.find((code) => platformLocaleTagOf(code) === tag);
}

/**
 * Whether a field authors help text on `inlineHelpText` — a non-empty string,
 * as the i18n extractor and the console's `inlineHelpText || description`
 * read it (`''` is absent). {@link translateObject} asks it of the served
 * field and of the packaged one to find the slot a field's `help` entry was
 * seeded from.
 */
function authorsInlineHelpText(field: Record<string, unknown> | undefined): boolean {
  const value = field?.inlineHelpText;
  return typeof value === 'string' && value.length > 0;
}

/**
 * Overlay the catalog onto an object document's EMBEDDED `listViews` — each
 * view's `label`, `description` and `bulkActionDefs[]` copy, the same strings
 * {@link translateView} overlays on a served view document — returning the
 * SAME record reference when nothing matched, so {@link translateObject} can
 * leave `listViews` off its copy.
 *
 * ## The address is the extractor's, by construction
 *
 * The i18n extractor walks `obj.listViews` and hands `pushViewEntries` each
 * RECORD key, so `objects.<object>._views.<recordKey>.*` is the one address a
 * translation for an embedded view exists under. That key is already bare —
 * there is no `<object>.` prefix to strip, as there is on a served view
 * document's registry name — so it goes straight to {@link lookupViewText} and
 * {@link translateBulkActionDefs}, the helpers {@link translateView} reads
 * through. The view's own optional `name` is never consulted.
 *
 * An embedded view carries its `bulkActionDefs` on itself, the authored
 * address the extractor reads; a served view document nests them under
 * `config`, which is why `translateView` reads them there. Nothing is
 * translated that `translateView` would not translate: `emptyState` has no
 * server-side reader on either channel.
 *
 * ## The catalog loses to an explicit override — ADR-0029 D9.2a
 *
 * The catalog translates the PACKAGED view, so every string is judged by
 * {@link valueOverridesPackagedBase} (⛔ never a second comparison) against the
 * same view in the packaged object's `listViews` — the base the serving layer
 * supplies as {@link TranslateDocumentOptions.packagedBase}. A view the base
 * does not carry was authored after the fact, and every string on it counts as
 * diverged; no base supplied means nothing is inferred and the catalog applies.
 */
function translateObjectListViews(
  listViews: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  opts: TranslateDocumentOptions | undefined,
): unknown {
  const views = asRecord(listViews);
  if (views === undefined || !catalogs.unchanged) return listViews;
  const base = asRecord(opts?.packagedBase);
  // The base's own `listViews` — `{}` when the base is known but carries none,
  // so every view on the served document then counts as authored.
  const packagedViews = base === undefined ? undefined : asRecord(base.listViews) ?? {};
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [viewKey, raw] of Object.entries(views)) {
    const view = asRecord(raw);
    if (view === undefined) {
      next[viewKey] = raw;
      continue;
    }
    const packagedView = packagedViews === undefined ? undefined : asRecord(packagedViews[viewKey]) ?? {};
    const text = (attr: 'label' | 'description') => lookupViewText(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedView, attr, view[attr])),
      objectName, viewKey, attr, opts,
    );
    const label = text('label');
    const description = text('description');
    const defs = translateBulkActionDefs(view.bulkActionDefs, catalogs, objectName, viewKey, opts, packagedView);
    if (label === undefined && description === undefined && defs === view.bulkActionDefs) {
      next[viewKey] = raw;
      continue;
    }
    changed = true;
    next[viewKey] = {
      ...view,
      ...(label !== undefined ? { label } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(defs !== view.bulkActionDefs ? { bulkActionDefs: defs } : {}),
    };
  }
  return changed ? next : listViews;
}

/**
 * How deep {@link translateObjectValidations} follows `conditional` branches:
 * the bound the i18n extractor's `pushValidationMessages` walks to, so a
 * branch the extractor scaffolds a key for is a branch this overlay reaches.
 */
const MAX_VALIDATION_DEPTH = 10;

/**
 * Overlay the catalog onto an object document's `validations[].message`,
 * returning the SAME array reference when nothing matched, so
 * {@link translateObject} can leave `validations` off its copy.
 *
 * ## One key, the rule evaluator's
 *
 * The address is {@link objectValidationMessageKey}, read as is. The ObjectQL
 * rule evaluator asks the `i18n` service for exactly that dotted key when it
 * refuses a write, and this walks the same dotted key through each locale's
 * data. So a client reading the served rule shows the sentence the server's
 * refusal of the same write carries, in the same language (#27135). ⛔ Never a
 * second spelling of the address.
 *
 * ## The fallbacks are the evaluator's
 *
 * A rule with no `name`, or one the bundle carries no non-empty `message`
 * for, keeps its authored message, which is what the evaluator returns on a
 * miss. A `conditional` wrapper contributes no key of its own: its branch
 * supplies the violation and is addressed by the branch's own `name`. So the
 * branches are translated and the wrapper's `message` is left as authored, the
 * way the extractor leaves it unscaffolded.
 *
 * ## The catalog loses to a tenant's rewrite — ADR-0029 D9.2a
 *
 * The catalog translates the PACKAGED rule, so a served message that diverged
 * from the packaged rule of the same name — a tenant overlay that kept the
 * rule and reworded it — is authored data and keeps its text, unless a
 * translation of it is stored in the reader's language (#46993), judged by
 * {@link valueOverridesPackagedBase} (⛔ never a second comparison) against
 * the rule in {@link TranslateDocumentOptions.packagedBase}'s `validations`,
 * a `conditional` branch by its own name.
 *
 * A rule the base does not declare has no packaged message to diverge from,
 * so nothing is inferred and the catalog applies, as it does with no base at
 * all (the predicate's own first edge). Unlike a list view, a rule is
 * translated under its OWN name. A rule an `objectExtensions` entry folds onto
 * the object is in the base too (#27559): the serving layer appends each code
 * extender's rules to the owner's, so a tenant's rewrite of it is judged
 * against the extension package's message, and the untouched rule is
 * translated by that package's entry for its name.
 *
 * The evaluator applies the same rule to its refusal, through the exported
 * {@link scalarOverridesPackagedBase} and the same packaged rule set the
 * engine hands it, so `/meta` and the refusal of the same write still show one
 * sentence for one rule and locale.
 */
function translateObjectValidations(
  validations: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  opts: TranslateDocumentOptions | undefined,
): unknown {
  if (!Array.isArray(validations) || !(catalogs.unchanged ?? catalogs.changed)) return validations;
  const packaged = packagedRulesByName(opts?.packagedBase);
  const translateRule = (raw: unknown, depth: number): unknown => {
    const rule = asRecord(raw);
    if (rule === undefined || depth >= MAX_VALIDATION_DEPTH) return raw;
    if (rule.type === 'conditional') {
      const then = translateRule(rule.then, depth + 1);
      const otherwise = translateRule(rule.otherwise, depth + 1);
      if (then === rule.then && otherwise === rule.otherwise) return raw;
      return {
        ...rule,
        ...(then !== rule.then ? { then } : {}),
        ...(otherwise !== rule.otherwise ? { otherwise } : {}),
      };
    }
    if (typeof rule.name !== 'string' || rule.name.length === 0) return raw;
    const catalog = catalogFor(catalogs, valueOverridesPackagedBase(packaged.get(rule.name), 'message', rule.message));
    const path = objectValidationMessageKey(objectName, rule.name).split('.');
    for (const code of localeChain(opts)) {
      const candidate = path.reduce<unknown>(
        (cur, part) => asRecord(cur)?.[part],
        pickData(catalog, code),
      );
      if (typeof candidate === 'string' && candidate.length > 0) {
        return candidate === rule.message ? raw : { ...rule, message: candidate };
      }
    }
    return raw;
  };
  let changed = false;
  const next = validations.map((raw) => {
    const translated = translateRule(raw, 0);
    if (translated !== raw) changed = true;
    return translated;
  });
  return changed ? next : validations;
}

/**
 * `objects.<object>._relatedLists.<list>.label` along the locale chain, the
 * `list` indexed directly (a dotted `object.field` is one key, never split);
 * `undefined` when no locale of the chain carries a non-empty entry.
 */
function lookupRelatedListLabel(
  bundle: TranslationBundle | undefined,
  objectName: string,
  list: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.objects?.[objectName]?._relatedLists?.[list]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Overlay `objects.<object>._relatedLists.<list>.label` onto the `label` of
 * each object-form entry of an object document's `relatedLists` — the record
 * page's tab title and table heading for that list — returning the SAME array
 * reference when nothing matched, so {@link translateObject} can leave
 * `relatedLists` off its copy.
 *
 * ## The entry's own label, and nothing in its place
 *
 * Only an entry that AUTHORS a non-empty `label` is translated. A bare-string
 * entry, a built-in tab and an object entry with no `label` keep exactly what
 * they serve without a bundle: the console then titles the list from the
 * child object's plural label. A bundle translates an attribute and never
 * swaps another in. (The child FK's `relatedListTitle` and its field-level
 * overlay retired in 19.1; `field-title-keys-to-parent` moves both here.)
 *
 * The address is keyed by the PARENT (the object that declares the entry) and
 * the entry's literal `list` value, `object.field` included as one key. Each
 * locale of the chain is asked in order, as `_tabs` is.
 *
 * ## The catalog loses to an explicit override — ADR-0029 D9.2a
 *
 * The catalog translates the PACKAGED entry, so the label is judged by
 * {@link valueOverridesPackagedBase} (⛔ never a second comparison) against the
 * entry naming the same `list` in {@link TranslateDocumentOptions.packagedBase}'s
 * `relatedLists`. An entry the base does not carry was authored after the fact
 * and its label counts as diverged; no base supplied means nothing is inferred
 * and the catalog applies — {@link translateObjectListViews}' edges, unchanged.
 */
function translateObjectRelatedLists(
  relatedLists: unknown,
  catalogs: LabelCatalogs,
  objectName: string,
  opts: TranslateDocumentOptions | undefined,
): unknown {
  if (!Array.isArray(relatedLists) || !(catalogs.unchanged ?? catalogs.changed)) return relatedLists;
  const base = asRecord(opts?.packagedBase);
  // The base's own object-form entries — `[]` when the base is known but
  // declares none, so every labelled entry on the served document then counts
  // as authored.
  const packagedEntries = base === undefined
    ? undefined
    : (Array.isArray(base.relatedLists) ? base.relatedLists : []).map(asRecord);
  let changed = false;
  const next = relatedLists.map((raw) => {
    const entry = asRecord(raw);
    if (entry === undefined) return raw;
    const list = entry.list;
    if (typeof list !== 'string' || list.length === 0) return raw;
    if (typeof entry.label !== 'string' || entry.label.length === 0) return raw;
    const packagedEntry = packagedEntries === undefined
      ? undefined
      : packagedEntries.find((candidate) => candidate?.list === list) ?? {};
    const translated = lookupRelatedListLabel(
      catalogFor(catalogs, valueOverridesPackagedBase(packagedEntry, 'label', entry.label)),
      objectName, list, opts,
    );
    if (translated === undefined || translated === entry.label) return raw;
    changed = true;
    return { ...entry, label: translated };
  });
  return changed ? next : relatedLists;
}

/**
 * The packaged object's validation rules by `name`, each `conditional` branch
 * under its own name to {@link MAX_VALIDATION_DEPTH}, for
 * {@link translateObjectValidations}' divergence test — empty when no base is
 * known or it declares no rules. The first rule of a name wins.
 */
function packagedRulesByName(packagedBase: unknown): Map<string, Record<string, unknown>> {
  const base = asRecord(packagedBase);
  const byName = new Map<string, Record<string, unknown>>();
  const visit = (raw: unknown, depth: number): void => {
    const rule = asRecord(raw);
    if (rule === undefined || depth >= MAX_VALIDATION_DEPTH) return;
    if (rule.type === 'conditional') {
      visit(rule.then, depth + 1);
      visit(rule.otherwise, depth + 1);
      return;
    }
    if (typeof rule.name === 'string' && rule.name.length > 0 && !byName.has(rule.name)) byName.set(rule.name, rule);
  };
  const rules = base?.validations;
  if (Array.isArray(rules)) for (const raw of rules) visit(raw, 0);
  return byName;
}

/**
 * Apply the active locale to an object metadata document. Translates the
 * object's `label` / `pluralLabel` / `description`, walks each field to
 * translate its `label`, its authored `inlineHelpText` or else its
 * `description` (from the bundle's field `help` entry — see below, else the
 * built-in one of a platform-injected column), its
 * authored `placeholder` and `nullLabel`, and per-option `label`s, walks any
 * inline-declared `actions` through {@link translateAction}, and overlays the
 * copy of each EMBEDDED `listViews` entry from the `_views` keys the i18n
 * extractor writes for it ({@link translateObjectListViews}), and each
 * `validations[].message` from the key the rule evaluator refuses a write with
 * ({@link translateObjectValidations}). The input document
 * is not mutated; a structural clone of the touched branches is returned.
 *
 * The embedded views were the second long-standing hole: `os i18n extract`
 * wrote `objects.<object>._views.<view>.*` for them and every shipped platform
 * bundle carried the leaves, while the served object went out with the
 * authored tab labels — extract and serve disagreed, and only a client
 * re-translating with its own bundle showed a tab in the reader's language.
 *
 * Field maps come in two shapes across the codebase: a `Record<string, Field>`
 * (preferred — the canonical authored shape) and an `Array<Field>` (some REST
 * responses flatten the record). Both are supported; the function returns the
 * same shape it was given.
 *
 * Actions were the long-standing hole here: `sys_approval_request` declares its
 * decision actions inline, so an object document went out with English
 * Approve / Reject buttons even though the plugin ships `_actions` translations
 * for them. The Console papered over it by re-resolving labels client-side
 * against a separately fetched bundle, which left every other consumer — mobile,
 * plain HTTP, SDUI — rendering the source language (#3370).
 *
 * ## [#8284] The catalog LOSES to an explicit override
 *
 * The three scalars are not resolved as a flat `catalog ?? document`. The
 * catalog is keyed by object name and is the packaged translation of the
 * PACKAGED declaration, so consulting it first overwrote every value that had
 * been authored on top of that declaration — a code-shipped `objectExtensions`
 * scalar, and (the severe half) the tenant's own Studio rename, which answered
 * `200` and then reached neither `GET /meta/object` nor
 * `GET /meta/object/:name`, i.e. neither read a writable form derives from.
 * One object served three labels, and the only surface showing the saved value
 * was `?layers=true`, documented as a diagnostic.
 *
 * Maintainer ruling (2026-08-13): a tenant's explicit scalar is authored data
 * and must win, decided by COMPARISON — the catalog applies only while the
 * document's scalar still equals {@link TranslateDocumentOptions.packagedBase}'s.
 * See {@link scalarOverridesPackagedBase} for the exact test and its three
 * conservative edges. `?layers=true` stays untranslated and diagnostic,
 * unchanged.
 *
 * The ruling covers the three SCALARS, and a field's `label` and its options'
 * labels follow it too, judged per field against the same field in the
 * packaged base (and per option against that field's option of the same
 * `value`) by {@link valueOverridesPackagedBase}: an object extension's
 * `fieldPatches` label (ADR-0146 D10) and a tenant's field rename are authored
 * on top of the declaration the catalog translates, and the served read kept
 * the shipped label while only `/layers` showed the patch. A picklist-bound
 * field's options are the list's, resolved on every read and absent from the
 * packaged field, so they have no field-level baseline and the catalog
 * (field-level, then `picklists.<name>`) applies to them as before. A field the
 * base does not declare counts as diverged on every slot, as below (the base
 * carries the fields a code extender adds — see
 * {@link TranslateDocumentOptions.packagedBase} — so this is a field a tenant
 * overlay or a tenant-provenance extension authored); the
 * built-in system-field labels apply only where the catalog may.
 *
 * [#46993] One catalog does translate a changed text: what an organization
 * stored in the environment for the reader's language
 * ({@link TranslateDocumentOptions.storedBundle}). Renaming a field and
 * translating the new name are two halves of one wish, so a reader of that
 * language gets the stored name and every other reader the changed one. It
 * holds for every text below that is judged against the packaged base.
 *
 * [#33952] A changed field slot is not left to its served text alone when a
 * code package's `fieldPatches` wrote it: if the served value is exactly what
 * one entry of {@link TranslateDocumentOptions.patchBundles} writes on that
 * slot (the field's `label`, its help slot, an option's `label`, judged by the
 * same comparison against that entry's `patchedBase`), the slot reads that
 * package's own translations, under the pair's. The deployment catalog still
 * never applies there: its row under the same key may be the owner's
 * translation of the text the patch replaced.
 * The embedded `listViews` follow the VIEW translator's
 * application of the same rule (ADR-0029 D9.2a, as {@link translateView}
 * applies it), judged per view against the packaged object's own `listViews` —
 * see {@link translateObjectListViews}.
 * Each `validations[].message` follows it too, judged against the packaged
 * rule of the same name — see {@link translateObjectValidations}.
 *
 * ## A field's translated help — on the slot the entry was seeded from — ADR-0029 D9.2a
 *
 * The bundle addresses a field's help as `objects.<object>.fields.<field>.help`
 * (`FieldTranslationSchema.help`). One derivation decides which text that
 * entry translates, and three places hold it:
 *
 *   - the i18n extractor writes the entry from `help ?? inlineHelpText ??
 *     description`, an empty string reading as absent
 *     (`packages/cli/src/utils/i18n-extract.ts`; `help` is a key `FieldSchema`
 *     refuses and points at `inlineHelpText`, so no stored field carries it);
 *   - the console draws a field's help line from `inlineHelpText ||
 *     description` (`fieldHelpText` in `@object-ui/fields`);
 *   - so this translator serves the entry on the ONE slot it translates: on
 *     the field's non-empty `inlineHelpText` when it authors one, and on
 *     `description` only when it authors none. Serving it on `description`
 *     alone left the translation masked (the console read the source-language
 *     `inlineHelpText` first); serving it on both put the `inlineHelpText`'s
 *     translation on a `description` that says something else, which every
 *     reader of `description` (Studio, the designer) then showed.
 *
 * A field that authors no `inlineHelpText` (absent or `''`, which the console
 * reads as absent) gains no `inlineHelpText` key: the console already draws
 * `description` for it. A field that authors one keeps its source-language
 * `description`, and gains none when it has none, until a description-specific
 * bundle key exists. "Authors one" is asked of the served field AND of the
 * packaged field the extractor read: a served `inlineHelpText` blanked over a
 * packaged one leaves an entry that still translates the packaged
 * `inlineHelpText`, never the `description`. The entry is ⛔ never served on a `help` key, which
 * `FieldSchema` does not declare: the served field def then carried a key the
 * contract refuses, every consumer that reads only declared keys rendered the
 * source-language text, and the console's ingestion step warned once per such
 * field (#21948).
 *
 * `description` and `inlineHelpText` are keys the catalog had never touched,
 * so the slot chosen above follows the rule above, as every string this
 * translator added since does, judged per key: the catalog applies to a slot only while the served
 * field's value there still equals the same field's in
 * {@link TranslateDocumentOptions.packagedBase}, judged by
 * {@link valueOverridesPackagedBase} (⛔ never a second comparison). A field
 * the base does not declare was authored after the fact, and both its slots
 * count as diverged; no base supplied means nothing is inferred and the
 * catalog applies.
 *
 * ## The FK layout titles (retired in 19.1)
 *
 * A child FK's `inlineTitle` and `relatedListTitle`, and their overlays at
 * `objects.<child>.fields.<field>.inlineTitle` / `.relatedListTitle`, retired
 * with the layout ruling: the placed table's heading is the placing field
 * group's label (translated at `_sections.<group>.label`), and the related
 * list's title is the parent's `relatedLists` entry label (below). Nothing
 * here reads them.
 *
 * ## A `relatedLists` entry's `label` — the title the parent declares
 *
 * `objects.<object>._relatedLists.<list>.label` overlays the `label` of the
 * object-form `relatedLists` entry naming `<list>` on THIS object, the parent:
 * the console reads it off the served parent. Only an authored label is
 * translated — see {@link translateObjectRelatedLists}.
 */
export function translateObject<T extends ObjectLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object') return doc;
  const objectName = doc.name;
  // Proceed even without a bundle: the built-in system-field labels below
  // still apply (custom objects typically ship no translation entries).
  if (!objectName) return doc;

  // [#8284] `catalog ?? document`, EXCEPT where the document's own value has
  // diverged from the packaged declaration — there the document is authored
  // data and the deployment catalog yields to it (the pair's own catalog
  // still applies, ADR-0146 D2 — see `labelCatalogs`), and so do the
  // translations stored in the environment (#46993).
  const packagedCatalogs = labelCatalogs(bundle, opts);
  const catalogs: LabelCatalogs = {
    unchanged: packagedCatalogs.unchanged,
    changed: withStoredTranslations(packagedCatalogs.changed, opts),
  };
  const resolveScalar = (
    key: 'label' | 'pluralLabel' | 'description',
    authored: string | undefined,
  ): string | undefined =>
    lookupObjectField(
      catalogFor(catalogs, scalarOverridesPackagedBase(opts?.packagedBase, key, authored)),
      objectName, key, opts,
    ) ?? authored;

  const label = resolveScalar('label', doc.label);
  const pluralLabel = resolveScalar('pluralLabel', doc.pluralLabel);
  const description = resolveScalar('description', doc.description);
  const packagedObject = asRecord(opts?.packagedBase);
  const patchCatalogs = patchCatalogsOf(opts);

  const translateField = (name: string, def: ObjectFieldLike): ObjectFieldLike => {
    const next: ObjectFieldLike = { ...def };
    const packagedField = packagedObjectField(packagedObject, name);
    // [#33952] The same field as each patching package writes it.
    const patchedFields = patchCatalogs.map((patch) => packagedObjectField(patch.base, name));
    // The catalog one slot reads, by whether its served value diverged from
    // its packaged counterpart (ADR-0029 D9.2a, ADR-0146 D2; see the
    // docblock): unchanged, the deployment catalog under the pair's; changed,
    // the catalog of the first patching package whose patch wrote exactly
    // that value (the pair's over that package's, #33952), else the pair's
    // alone. `patched(field)` finds the slot's owner in one patching
    // package's field, as `packaged` was found in the packaged field.
    const partCatalog = (
      packaged: unknown,
      patched: (field: Record<string, unknown> | undefined) => unknown,
      slot: string,
      value: unknown,
    ): TranslationBundle | undefined => {
      if (!valueOverridesPackagedBase(packaged, slot, value)) return catalogs.unchanged;
      for (let index = 0; index < patchCatalogs.length; index += 1) {
        const part = patched(patchedFields[index]);
        if (part !== undefined && !valueOverridesPackagedBase(part, slot, value)) return patchCatalogs[index].catalog;
      }
      return catalogs.changed;
    };
    const slotCatalog = (slot: string, value: unknown): TranslationBundle | undefined =>
      partCatalog(packagedField, (field) => field, slot, value);
    // The field `label`: a value that diverged from the packaged field's — an
    // extension's `fieldPatches` label, a tenant's rename — reads only the
    // catalog `slotCatalog` assigns a changed slot, and the built-in
    // system-field labels apply only where the deployment catalog may.
    const labelChanged = valueOverridesPackagedBase(packagedField, 'label', def.label);
    const translatedLabel = labelChanged
      ? lookupObjectFieldAttr(slotCatalog('label', def.label), objectName, name, 'label', opts)
      : lookupObjectFieldAttr(catalogs.unchanged, objectName, name, 'label', opts) ??
        builtinSystemFieldLabel(name, def.label, opts);
    if (translatedLabel) next.label = translatedLabel;
    // The bundle's field `help` entry is served on the slot the extractor
    // seeded it from: the field's own `inlineHelpText` when it authors one —
    // the slot the console draws first — and `description` only when neither
    // the served nor the packaged field authors one; never on an undeclared
    // `help`.
    if (authorsInlineHelpText(def)) {
      const translatedHelp = lookupObjectFieldAttr(
        slotCatalog('inlineHelpText', def.inlineHelpText), objectName, name, 'help', opts,
      );
      if (translatedHelp) next.inlineHelpText = translatedHelp;
    } else if (!authorsInlineHelpText(packagedField)) {
      const translatedHelp = lookupObjectFieldAttr(
        slotCatalog('description', def.description), objectName, name, 'help', opts,
      ) ?? (valueOverridesPackagedBase(packagedField, 'description', def.description)
        ? undefined
        : builtinSystemFieldDescription(name, def.description, opts));
      if (translatedHelp) next.description = translatedHelp;
    }
    // The text in the empty input. Only an authored one is translated, as
    // `nullLabel` below.
    if (typeof def.placeholder === 'string' && def.placeholder.length > 0) {
      const translatedPlaceholder = lookupObjectFieldAttr(
        slotCatalog('placeholder', def.placeholder), objectName, name, 'placeholder', opts,
      );
      if (translatedPlaceholder) next.placeholder = translatedPlaceholder;
    }
    // The word an empty value reads. Only an authored one is translated: a
    // catalog entry alone never gives a field a word its author did not.
    if (typeof def.nullLabel === 'string' && def.nullLabel.length > 0) {
      const translatedNullLabel = lookupObjectFieldAttr(
        slotCatalog('nullLabel', def.nullLabel), objectName, name, 'nullLabel', opts,
      );
      if (translatedNullLabel) next.nullLabel = translatedNullLabel;
    }
    if (Array.isArray(def.options)) {
      // A picklist-bound field is served with its list's options resolved
      // onto it (`PicklistServedFieldSchema`), and INHERITS the list's option
      // labels (`picklists.<name>.options.<value>`); a field-level entry, when
      // one exists, is the more specific and wins.
      const picklist = typeof def.picklist === 'string' ? def.picklist : undefined;
      // An option label that diverged from the packaged field's option of the
      // same value keeps its text, under the same comparison. A picklist-bound
      // field's options are the LIST's, resolved onto the served field on every
      // read and never on the packaged declaration, so no field-level baseline
      // exists for them and the catalog applies as before.
      const packagedOptionsOwner = picklist === undefined ? packagedField : undefined;
      next.options = def.options.map((opt) => {
        if (!opt || typeof opt !== 'object' || opt.value === undefined) return opt;
        const sameValue = (candidate: Record<string, any>): boolean =>
          isOptionValue(candidate.value) && String(candidate.value) === String(opt.value);
        const packagedOption = packagedPart(packagedOptionsOwner, 'options', sameValue);
        const catalog = partCatalog(
          packagedOption,
          (field) => (picklist === undefined ? packagedPart(field, 'options', sameValue) : undefined),
          'label',
          opt.label,
        );
        const translated =
          lookupObjectFieldOption(catalog, objectName, name, opt.value, opts) ??
          (picklist !== undefined ? lookupPicklistOption(catalog, picklist, opt.value, opts) : undefined);
        return translated ? { ...opt, label: translated } : opt;
      });
    }
    return next;
  };

  let fields: ObjectLike['fields'] = doc.fields;
  if (Array.isArray(doc.fields)) {
    fields = doc.fields.map((f) => translateField(f.name ?? '', f));
  } else if (doc.fields && typeof doc.fields === 'object') {
    const next: Record<string, ObjectFieldLike> = {};
    for (const [name, def] of Object.entries(doc.fields)) {
      next[name] = translateField(name, def);
    }
    fields = next;
  }

  const actions = Array.isArray(doc.actions)
    ? doc.actions.map((action) => {
        if (!action || typeof action !== 'object' || !action.name) return action;
        if (action.objectName) return translateAction(action, bundle, opts);
        // An inline action carries no `objectName` of its own — it is addressed
        // by the object that declares it, which is what `_actions` keys on. Scope
        // it for the lookup, then hand back the shape the document came in with
        // rather than stamping a synthetic field onto the response.
        const { objectName: _scoped, ...translated } = translateAction(
          { ...action, objectName },
          bundle,
          opts,
        );
        return translated as typeof action;
      })
    : undefined;

  const listViews = translateObjectListViews(doc.listViews, catalogs, objectName, opts);
  const authoredValidations = (doc as { validations?: unknown }).validations;
  const validations = translateObjectValidations(authoredValidations, catalogs, objectName, opts);
  const authoredRelatedLists = (doc as { relatedLists?: unknown }).relatedLists;
  const relatedLists = translateObjectRelatedLists(authoredRelatedLists, catalogs, objectName, opts);

  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(pluralLabel !== undefined ? { pluralLabel } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(listViews !== doc.listViews ? { listViews } : {}),
    ...(validations !== authoredValidations ? { validations } : {}),
    ...(relatedLists !== authoredRelatedLists ? { relatedLists } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Picklist resolvers (label / description / options) — `picklists.<name>`
// ────────────────────────────────────────────────────────────────────────────

/** Minimal picklist metadata shape consumed by `translatePicklist`. */
export interface PicklistLike {
  name: string;
  label?: string;
  description?: string;
  options?: Array<{ label?: string; value: string | number | boolean; [key: string]: unknown }>;
  [key: string]: unknown;
}

/**
 * The first non-empty `picklists.<name>.<attr>` along the locale chain —
 * `label` (the list's display name) or `description` (what it enumerates).
 */
function lookupPicklistAttr(
  bundle: TranslationBundle | undefined,
  picklistName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.picklists?.[picklistName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupPicklistOption(
  bundle: TranslationBundle | undefined,
  picklistName: string,
  optionValue: string | number | boolean,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  const key = String(optionValue);
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.picklists?.[picklistName]?.options?.[key];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Apply the active locale to a picklist metadata document — its `label`
 * against `picklists.<name>.label`, its `description` against
 * `picklists.<name>.description`, and each option's `label` against
 * `picklists.<name>.options.<value>`. The same option labels are what every
 * referencing field inherits in {@link translateObject}, so the list is
 * translated once. The input document is not mutated; a key the bundle does
 * not carry leaves the authored value in place.
 */
export function translatePicklist<T extends PicklistLike>(
  doc: T,
  bundle: TranslationBundle | undefined,
  opts?: TranslateDocumentOptions,
): T {
  if (!doc || typeof doc !== 'object' || typeof doc.name !== 'string' || !bundle) return doc;
  const picklistName = doc.name;
  const label = lookupPicklistAttr(bundle, picklistName, 'label', opts);
  const description = lookupPicklistAttr(bundle, picklistName, 'description', opts);
  let options = doc.options;
  if (Array.isArray(doc.options)) {
    let changed = false;
    const next = doc.options.map((opt) => {
      if (!opt || typeof opt !== 'object' || opt.value === undefined) return opt;
      const translated = lookupPicklistOption(bundle, picklistName, opt.value, opts);
      if (!translated) return opt;
      changed = true;
      return { ...opt, label: translated };
    });
    if (changed) options = next;
  }
  if (label === undefined && description === undefined && options === doc.options) return doc;
  return {
    ...doc,
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(options !== doc.options ? { options } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Settings (SettingsManifest) resolvers
// ────────────────────────────────────────────────────────────────────────────

function pickSettingsEntry(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  locale: string,
) {
  return pickData(bundle, locale)?.settings?.[namespace];
}

function resolveOptionalString(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  pick: (entry: NonNullable<ReturnType<typeof pickSettingsEntry>>) => string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const entry = pickSettingsEntry(bundle, namespace, code);
    if (!entry) continue;
    const value = pick(entry);
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/** Resolve manifest title; falls back to literal. */
export function resolveSettingsTitle(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return resolveOptionalString(bundle, namespace, (e) => e.title, opts) ?? fallback;
}

/** Resolve manifest description. Returns literal (possibly undefined) when no translation found. */
export function resolveSettingsDescription(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return resolveOptionalString(bundle, namespace, (e) => e.description, opts) ?? fallback;
}

/** Resolve a group title under `settings.<namespace>.groups.<group>.title`. */
export function resolveSettingsGroupTitle(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  groupKey: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.groups?.[groupKey]?.title, opts)
    ?? fallback
  );
}

export function resolveSettingsGroupDescription(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  groupKey: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.groups?.[groupKey]?.description, opts)
    ?? fallback
  );
}

/** Resolve a setting field label under `settings.<namespace>.keys.<key>.label`. */
export function resolveSettingsFieldLabel(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  key: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.keys?.[key]?.label, opts) ?? fallback
  );
}

export function resolveSettingsFieldHelp(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  key: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.keys?.[key]?.help, opts) ?? fallback
  );
}

export function resolveSettingsFieldPlaceholder(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  key: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.keys?.[key]?.placeholder, opts)
    ?? fallback
  );
}

/** Resolve an enum option label under `settings.<namespace>.keys.<key>.options.<value>`. */
export function resolveSettingsOptionLabel(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  key: string,
  optionValue: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return (
    resolveOptionalString(
      bundle,
      namespace,
      (e) => e.keys?.[key]?.options?.[optionValue],
      opts,
    ) ?? fallback
  );
}

/** Resolve an action button label under `settings.<namespace>.actions.<actionId>.label`. */
export function resolveSettingsActionLabel(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  actionId: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.actions?.[actionId]?.label, opts)
    ?? fallback
  );
}

export function resolveSettingsActionConfirm(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  actionId: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.actions?.[actionId]?.confirmText, opts)
    ?? fallback
  );
}

export function resolveSettingsActionSuccess(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  actionId: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.actions?.[actionId]?.successMessage, opts)
    ?? fallback
  );
}

/**
 * Resolve an `info_banner` title under `settings.<namespace>.banners.<bannerId>.title`,
 * keyed by the specifier's `id`; falls back to the specifier's `label`.
 */
export function resolveSettingsBannerTitle(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  bannerId: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.banners?.[bannerId]?.title, opts)
    ?? fallback
  );
}

/**
 * Resolve an `info_banner` body under `settings.<namespace>.banners.<bannerId>.text`,
 * keyed by the specifier's `id`; falls back to the specifier's `bannerText`.
 */
export function resolveSettingsBannerText(
  bundle: PlatformTranslationBundle | undefined,
  namespace: string,
  bannerId: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  return (
    resolveOptionalString(bundle, namespace, (e) => e.banners?.[bannerId]?.text, opts)
    ?? fallback
  );
}

// ────────────────────────────────────────────────────────────────────────────
// SettingsCommon — cross-namespace UI strings (source badges, etc.)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Resolve the human label for a `ResolvedSettingValue.source` value.
 * Walks the locale chain and falls back to the literal source key
 * (capitalised by the caller if desired) when no translation exists.
 */
export function resolveSettingsSourceLabel(
  bundle: TranslationBundle | undefined,
  source: 'env' | 'global' | 'tenant' | 'user' | 'default',
  fallback: string,
  opts?: ResolveOptions,
): string {
  if (!bundle) return fallback;
  for (const code of localeChain(opts)) {
    const label = pickData(bundle, code)?.settingsCommon?.sourceLabels?.[source];
    if (typeof label === 'string' && label.length > 0) return label;
  }
  return fallback;
}

// ────────────────────────────────────────────────────────────────────────────
// MetadataForms — metadata-type configuration form resolvers
// ────────────────────────────────────────────────────────────────────────────
//
// Translates the `form` payload returned by `getMetaTypes()` (the editor
// layout for authoring objects/fields/agents/flows/etc.) against the
// `metadataForms.<type>` namespace of the active translation bundle.
//
// Naming conventions:
//
//   metadataForms.<type>.label                          -- type display label
//   metadataForms.<type>.description                    -- type description
//   metadataForms.<type>.sections.<section_name>.label  -- section header
//   metadataForms.<type>.sections.<section_name>.description
//   metadataForms.<type>.fields.<field_path>.label      -- field label
//   metadataForms.<type>.fields.<field_path>.helpText
//   metadataForms.<type>.fields.<field_path>.placeholder
//   metadataForms.<type>.fields.<field_path>.options.<value>  -- a select's choice name
//
// `field_path` is dot-notation for nested fields. Top-level form fields use
// just the field name (e.g. `"name"`, `"description"`). Composite and
// repeater children are addressed via parent path — the SAME path the
// extractor (`os i18n extract`, `walkFormField`) emits from a form's declared
// `fields`, so a repeater ROW property is `<repeater>.<property>` with no
// literal `items` segment in between:
//
//   "capabilities.trackHistory"  // composite "capabilities" → "trackHistory"
//   "header.actions.label"       // repeater "header.actions" → row → "label"
//   "fields.items.label"         // repeater "fields" → a DECLARED child
//                                // named `items` → "label" (not a reserved word)
//
// TWO objects consume these keys, and a localised name reaches the panel only
// through the one the renderer reads for that node (#16458):
//
//   - the FormView (`FormFieldSpec.label` / `helpText` / `placeholder`) —
//     `resolveMetadataFormLabels`, which also SYNTHESIZES a composite /
//     repeater's `fields[]` from the bundle when the form enumerates none;
//   - the JSON Schema derived from the metadata type's zod schema
//     (`properties.<a>.properties.<b>.title`, and through an array's `items`)
//     — `resolveMetadataFormSchemaTitles`. The console renders a repeater's
//     rows as a table whose column headers read `items.properties[k].title`,
//     never a `FormFieldSpec`, so an ITEM-level property name is authored as
//     a `.meta({ title })` on the zod item schema (the English name) and
//     localised by this overlay. Only `label` → `title` crosses over;
//     `helpText` / `placeholder` stay on the FormView route.
//
// All helpers are pure (immutable) — they return a new form object with
// the translated branches when matches exist, or the input unchanged when
// no bundle / no locale match.

function lookupMetadataForm(
  bundle: TranslationBundle | undefined,
  type: string,
  opts?: ResolveOptions,
): { entry: any; locale: string } | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.metadataForms?.[type];
    if (entry && typeof entry === 'object') return { entry, locale: code };
  }
  return undefined;
}

function lookupMetadataFormSection(
  bundle: TranslationBundle | undefined,
  type: string,
  sectionName: string,
  attr: 'label' | 'description',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.metadataForms?.[type]?.sections?.[sectionName]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

function lookupMetadataFormField(
  bundle: TranslationBundle | undefined,
  type: string,
  fieldPath: string,
  attr: 'label' | 'helpText' | 'placeholder',
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.metadataForms?.[type]?.fields?.[fieldPath]?.[attr];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * The translated name of one choice of a form field's `options`, looked up at
 * `metadataForms.<type>.fields.<field_path>.options.<value>` along the locale
 * chain — keyed by the option's `value`, the shape
 * `objects.<object>.fields.<field>.options` uses.
 */
function lookupMetadataFormFieldOption(
  bundle: TranslationBundle | undefined,
  type: string,
  fieldPath: string,
  value: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.metadataForms?.[type]?.fields?.[fieldPath]?.options?.[value];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Find direct child field names recorded in the bundle for a given parent
 * path. Used to synthesize a `fields[]` array for composite/repeater nodes
 * whose form authors did not enumerate sub-fields — so translations still
 * flow through to the client renderer.
 *
 * Walks every locale in the chain and unions the direct-child names so
 * partial localisations don't drop fields.
 */
function listMetadataFormDirectChildren(
  bundle: TranslationBundle | undefined,
  type: string,
  parentPath: string,
  opts?: ResolveOptions,
): string[] {
  if (!bundle || !parentPath) return [];
  const prefix = parentPath + '.';
  const seen = new Set<string>();
  for (const code of localeChain(opts)) {
    const fields = pickData(bundle, code)?.metadataForms?.[type]?.fields;
    if (!fields || typeof fields !== 'object') continue;
    for (const key of Object.keys(fields)) {
      if (!key.startsWith(prefix)) continue;
      const tail = key.slice(prefix.length);
      // Only direct children — skip deeper descendants (they'll be picked
      // up recursively when we visit the direct child node).
      if (tail.includes('.')) continue;
      if (tail.length > 0) seen.add(tail);
    }
  }
  return Array.from(seen);
}

/**
 * Resolve the display label for a metadata type.
 * Falls back to the literal label (typically the English label from
 * `DEFAULT_METADATA_TYPE_REGISTRY`) when no translation is available.
 */
export function resolveMetadataTypeLabel(
  bundle: TranslationBundle | undefined,
  type: string,
  fallback: string,
  opts?: ResolveOptions,
): string {
  if (!bundle) return fallback;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.metadataForms?.[type]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return fallback;
}

/**
 * Resolve the description for a metadata type, returning the literal
 * (possibly `undefined`) when no translation is available.
 */
export function resolveMetadataTypeDescription(
  bundle: TranslationBundle | undefined,
  type: string,
  fallback: string | undefined,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return fallback;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.metadataForms?.[type]?.description;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return fallback;
}

/**
 * Translate a single form-field node, walking into nested
 * composite/repeater children. `parentPath` is the dot-notation prefix
 * accumulated from ancestor field names.
 */
function translateFormField(
  field: any,
  type: string,
  bundle: TranslationBundle | undefined,
  parentPath: string,
  opts?: ResolveOptions,
): any {
  // Legacy: bare-string field reference. Nothing to translate.
  if (typeof field === 'string') return field;
  if (!field || typeof field !== 'object') return field;

  const name = typeof field.field === 'string' ? field.field : undefined;
  const path = name ? (parentPath ? `${parentPath}.${name}` : name) : parentPath;

  const next: any = { ...field };
  if (path) {
    const tLabel = lookupMetadataFormField(bundle, type, path, 'label', opts);
    if (tLabel) next.label = tLabel;
    const tHelp = lookupMetadataFormField(bundle, type, path, 'helpText', opts);
    if (tHelp) next.helpText = tHelp;
    const tPlaceholder = lookupMetadataFormField(bundle, type, path, 'placeholder', opts);
    if (tPlaceholder) next.placeholder = tPlaceholder;
    // A select's choices: the console names each one by `options[].label`
    // (fieldSpec.options wins over the schema enum), so the overlay goes on
    // the option itself, matched by its value.
    if (Array.isArray(field.options)) {
      next.options = field.options.map((option: any) => {
        if (!option || typeof option !== 'object' || typeof option.value !== 'string') return option;
        const tOption = lookupMetadataFormFieldOption(bundle, type, path, option.value, opts);
        return tOption ? { ...option, label: tOption } : option;
      });
    }
  }

  // Recurse into composite / repeater sub-fields. The `fields` array on
  // a FormField mirrors the section's `fields` array shape, so reuse the
  // same walker. Children inherit the parent path via dot-notation.
  if (Array.isArray(field.fields)) {
    next.fields = field.fields.map((child: any) =>
      translateFormField(child, type, bundle, path, opts),
    );
  } else if (path && (field.type === 'composite' || field.type === 'repeater' || field.type === 'record')) {
    // No explicit `fields` enumeration — synthesize from bundle entries so
    // sub-field labels still reach the client renderer (which would
    // otherwise fall back to derivePropertyNames + humanize-case).
    const childNames = listMetadataFormDirectChildren(bundle, type, path, opts);
    if (childNames.length > 0) {
      next.fields = childNames.map((childName) =>
        translateFormField({ field: childName }, type, bundle, path, opts),
      );
    }
  }

  return next;
}

/**
 * Translate the labels, descriptions, helpTexts, placeholders and select
 * option names of a metadata-type configuration form against the active
 * translation bundle.
 *
 * A field's option is named at
 * `metadataForms.<type>.fields.<field_path>.options.<value>`, keyed by the
 * option's `value`; an option with no translation keeps its own `label`.
 *
 * A section's `label` and `description` are looked up at
 * `metadataForms.<type>.sections.<section_name>`, where `<section_name>` is
 * the section's own `name` or, when it has none, a slug of its string `label`
 * (lowercased, `&` → `and`, each run of non-alphanumerics → `_`, edge
 * underscores trimmed). Only a section with neither keeps its section-level
 * text. Its fields are translated either way, since field names are always
 * stable identifiers.
 *
 * Returns a new form object; the input is not mutated.
 *
 * @example
 * ```ts
 * const localized = resolveMetadataFormLabels(objectForm, 'object', bundle, { locale: 'zh-CN' });
 * ```
 */
export function resolveMetadataFormLabels<T extends Record<string, any>>(
  form: T,
  type: string,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  if (!form || typeof form !== 'object') return form;
  // Cheap escape hatch: if no bundle entry exists for this type at any
  // locale in the chain, return the form unchanged to avoid the allocation
  // cost of the recursive walker.
  if (!lookupMetadataForm(bundle, type, opts)) return form;

  const translateSection = (section: any): any => {
    if (!section || typeof section !== 'object') return section;
    const next: any = { ...section };
    const sectionName: string | undefined =
      typeof section.name === 'string'
        ? section.name
        : typeof section.label === 'string'
        ? section.label
            .toLowerCase()
            .replace(/&/g, 'and')
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
        : undefined;
    if (sectionName) {
      const tLabel = lookupMetadataFormSection(bundle, type, sectionName, 'label', opts);
      if (tLabel) next.label = tLabel;
      const tDesc = lookupMetadataFormSection(bundle, type, sectionName, 'description', opts);
      if (tDesc) next.description = tDesc;
    }
    if (Array.isArray(section.fields)) {
      next.fields = section.fields.map((f: any) =>
        translateFormField(f, type, bundle, '', opts),
      );
    }
    return next;
  };

  const next: any = { ...form };
  if (Array.isArray(form.sections)) {
    next.sections = form.sections.map(translateSection);
  }
  // Legacy alias — some forms use `groups` instead of `sections`.
  //
  // KEPT after #6926 folded `groups` onto `sections` at the producer, and the
  // measurement is why. This helper takes ANY form-shaped object (`T extends
  // Record<string, any>`), and it is exported: its one in-repo caller
  // (`rest-server.ts` translating `getMetaTypes()` entries) now feeds it
  // post-parse forms from `METADATA_FORM_REGISTRY`, all of them `defineMetadataForm`
  // outputs, so for THAT caller the branch is unreachable — but a stored
  // `sys_metadata` body still carries the authored key (`saveMetaItem` keeps
  // the body verbatim and the read replays the ADR-0087 conversion chain, not
  // a zod parse), so a caller handing this a pre-parse form is not a
  // hypothetical. Deleting the branch would silently drop translations for
  // exactly those forms — the same "measured one consumer, missed the other"
  // mistake #6926 was filed for. It retires when the stored shape folds too.
  if (Array.isArray(form.groups)) {
    next.groups = form.groups.map(translateSection);
  }
  return next as T;
}

/**
 * Translate the column headers of a metadata type's Studio list layout (a
 * `METADATA_LIST_REGISTRY` entry) against the active translation bundle.
 *
 * A column is translated through the slot of the type's form field of the
 * same path, `metadataForms.<type>.fields.<field>.label`, so a column header
 * and the form label of that key read the same words. A column whose slot has
 * no translation keeps its English header.
 *
 * Returns a new list object; the input is not mutated.
 *
 * @example
 * ```ts
 * const localized = resolveMetadataListLabels(METADATA_LIST_REGISTRY.hook, 'hook', bundle, { locale: 'zh-CN' });
 * ```
 */
export function resolveMetadataListLabels<T extends { columns?: ReadonlyArray<Record<string, any>> }>(
  list: T,
  type: string,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  if (!list || typeof list !== 'object' || !Array.isArray(list.columns)) return list;
  if (!lookupMetadataForm(bundle, type, opts)) return list;
  const columns = list.columns.map((column) => {
    if (!column || typeof column !== 'object' || typeof column.field !== 'string') return column;
    const label = lookupMetadataFormField(bundle, type, column.field, 'label', opts);
    return label ? { ...column, label } : column;
  });
  return { ...list, columns };
}

/**
 * Every `metadataForms.<type>.fields.<path>` key recorded at any locale of the
 * chain — the union, so a key one locale names and another does not is still
 * visited (the per-key lookup then walks the chain in order).
 */
function listMetadataFormFieldPaths(
  bundle: TranslationBundle | undefined,
  type: string,
  opts?: ResolveOptions,
): string[] {
  if (!bundle) return [];
  const seen = new Set<string>();
  for (const code of localeChain(opts)) {
    const fields = pickData(bundle, code)?.metadataForms?.[type]?.fields;
    if (!fields || typeof fields !== 'object') continue;
    for (const key of Object.keys(fields)) if (key.length > 0) seen.add(key);
  }
  return Array.from(seen);
}

/**
 * Write `title` onto the JSON Schema node a dot path addresses, copying only
 * the spine of the tree that changes. Returns the SAME node when the path
 * addresses nothing — an overlay, not a fork: a key the schema cannot place is
 * left alone rather than invented.
 *
 * Addressing rules, shared with the extractor's `walkFormField` and with
 * `translateFormField` above:
 *
 *   - a segment names an entry of `properties`;
 *   - an ARRAY node is stepped through into its row schema (`items`) without
 *     consuming a segment — a repeater row property is `<repeater>.<property>`;
 *     a literal `items` segment is only ever a declared property of that name;
 *   - a union (`anyOf` / `oneOf`) applies the path to every branch that can
 *     take it (an `I18nLabel` is a `string | locale-map` union; an optional
 *     array authored beside a scalar is a union of shapes);
 *   - a `$ref` is not followed: a shared definition cannot carry a per-path
 *     name, and the metadata-type schemas are emitted inlined.
 */
function setSchemaTitleAtPath(node: any, segments: readonly string[], title: string): any {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  if (segments.length === 0) {
    return node.title === title ? node : { ...node, title };
  }
  const [head, ...rest] = segments;
  const props = node.properties;
  if (props && typeof props === 'object' && props[head] && typeof props[head] === 'object') {
    const child = setSchemaTitleAtPath(props[head], rest, title);
    return child === props[head] ? node : { ...node, properties: { ...props, [head]: child } };
  }
  const items = node.items;
  if (items && typeof items === 'object' && !Array.isArray(items)) {
    const row = setSchemaTitleAtPath(items, segments, title);
    return row === items ? node : { ...node, items: row };
  }
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = node[key];
    if (!Array.isArray(branches)) continue;
    let changed = false;
    const next = branches.map((branch: any) => {
      const out = setSchemaTitleAtPath(branch, segments, title);
      if (out !== branch) changed = true;
      return out;
    });
    if (changed) return { ...node, [key]: next };
  }
  return node;
}

/**
 * Overlay a locale bundle's `metadataForms.<type>.fields.<path>.label` entries
 * onto a JSON Schema derived from the metadata type's zod schema, as `title`
 * on the node each path addresses (#16458).
 *
 * This is the SECOND half of the metadata-form localisation channel.
 * {@link resolveMetadataFormLabels} decorates the FormView the panel lays
 * out with; this function decorates the JSON Schema the panel reads field
 * shapes from — and for one class of node the schema is the ONLY object the
 * renderer consults: a repeater's rows render as a table whose column headers
 * are `items.properties[k].title`, with no `FormFieldSpec` in reach. An
 * item-level property is therefore named in English by a `.meta({ title })`
 * on the zod item schema, and named in every other locale by a bundle entry at
 * the row-property path (`header.actions.label`), which lands here.
 *
 * Every `fields.<path>` key of the bundle is applied — top-level and composite
 * paths too — so a consumer reading `properties.<k>.title` sees the same name
 * the FormView carries. Only `label` crosses over; `helpText` and
 * `placeholder` are FormView attributes and stay on that route.
 *
 * Pure: returns a new schema with the changed spine copied, or the INPUT
 * OBJECT ITSELF when no bundle entry for `type` exists at any locale of the
 * chain or no entry addresses a node — a caller may memoise on identity.
 * Lookup order per key is the resolver's usual chain (requested locale →
 * `fallbackChain` → nothing; the authored `title` is left in place when no
 * locale names the node).
 *
 * @example
 * ```ts
 * const schema = z.toJSONSchema(DashboardSchema, { io: 'input' });
 * const localized = resolveMetadataFormSchemaTitles(schema, 'dashboard', bundle, { locale: 'zh-CN' });
 * localized.properties.header.properties.actions.items.properties.label.title; // '标签'
 * ```
 */
export function resolveMetadataFormSchemaTitles<T extends Record<string, any>>(
  schema: T,
  type: string,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  if (!schema || typeof schema !== 'object') return schema;
  if (!lookupMetadataForm(bundle, type, opts)) return schema;
  let next: any = schema;
  for (const path of listMetadataFormFieldPaths(bundle, type, opts)) {
    const title = lookupMetadataFormField(bundle, type, path, 'label', opts);
    if (!title) continue;
    next = setSchemaTitleAtPath(next, path.split('.'), title);
  }
  return next as T;
}

// ────────────────────────────────────────────────────────────────────────────
// Screen-flow metadata resolvers (#7646 / #11287) — flows.<name>.…
// ────────────────────────────────────────────────────────────────────────────

/**
 * Minimal screen-node field shape consumed by {@link translateFlow} —
 * `ScreenFieldConfigSchema` (`automation/builtin-node-config.zod.ts`) narrowed
 * to what the overlay reads and writes. The served `ScreenFieldSpec`
 * (`contracts/automation-service.ts`) satisfies it structurally too: the
 * executor forwards `name` / `label` / `placeholder` / `inlineHelpText` verbatim, so the same
 * overlay works whichever side of the wire the runner half lands on.
 */
export interface FlowScreenFieldLike {
  /**
   * Field name (`ScreenFieldConfig.name`) — the `fields` translation key,
   * forwarded to the client verbatim as `ScreenFieldSpec.name`. A field
   * without a name is skipped, matching the executor (which drops it).
   */
  name?: string;
  label?: string;
  placeholder?: string;
  /** Help text drawn under the input (`ScreenFieldConfig.inlineHelpText`). */
  inlineHelpText?: string;
  /**
   * Select choices (`ScreenFieldConfig.options`, forwarded verbatim as
   * `ScreenFieldSpec.options`). Each option's `label` is overlaid from
   * `options.<value>`, the value read as text ({@link flowScreenFieldOptionKey}).
   */
  options?: ReadonlyArray<FlowScreenFieldOptionLike>;
  [key: string]: unknown;
}

/** Minimal screen-field option shape consumed by {@link resolveFlowScreenFieldOptions}. */
export interface FlowScreenFieldOptionLike {
  /** The stored value — also the option's address as text (`String(value)`). */
  value?: unknown;
  /** The label the select shows, and the string a translation replaces. */
  label?: string;
  [key: string]: unknown;
}

/** Minimal flow-node shape consumed by {@link translateFlow}. */
export interface FlowNodeLike {
  /** `FlowNode.id` — the `screens` translation key (the client's `ScreenSpec.nodeId`). */
  id?: string;
  /** Node action type; only `'screen'` nodes carry the copy this family overlays. */
  type?: string;
  /** Designer-canvas node label — NOT overlaid; see {@link translateFlow}. */
  label?: string;
  /** Node configuration (`ScreenConfigSchema` for screen nodes). */
  config?: Record<string, any>;
  [key: string]: any;
}

/** Minimal flow metadata shape consumed by {@link translateFlow}. */
export interface FlowLike {
  /** `Flow.name` — the machine name the `flows` group is keyed by. */
  name: string;
  label?: string;
  /** The completion toast (`Flow.successMessage`, a `{{ }}` template the engine renders into `AutomationResult.successMessage`, #28054). */
  successMessage?: string;
  /** The failure toast (`Flow.errorMessage`, a `{{ }}` template the engine renders into `AutomationResult.errorMessage`, #28054). */
  errorMessage?: string;
  nodes?: FlowNodeLike[];
  [key: string]: any;
}

/**
 * Minimal screen shape consumed by {@link resolveFlowScreenTitle} — a
 * `{ nodeId, title }` pair. Since #22507 a served `ScreenSpec` is NOT one to
 * hand it: its `title` arrives already translated by the engine (see
 * {@link resolveFlowScreenTitle}).
 */
export interface FlowScreenLike {
  /** The screen node's id (`FlowNode.id`) — the `screens` translation key. */
  nodeId: string;
  /** The authored heading the runner would draw untranslated (`ScreenSpec.title`). */
  title?: string;
  [key: string]: unknown;
}

/** The flow-node type whose config copy {@link translateFlow} localizes. */
const SCREEN_NODE_TYPE = 'screen';

/**
 * The copy keys `flows.<flow>.screens.<node_id>` carries (#7646 / #11287) —
 * the per-SCREEN face; the per-field face is
 * {@link FLOW_SCREEN_FIELD_COPY_KEYS}. Exported for the same reason
 * {@link PAGE_COMPONENT_COPY_KEYS} is: the CLI's `i18n-extract` skeleton
 * writer (the flow/screen coverage bucket is a downstream card of #11287) must
 * offer exactly the keys this resolver reads — two hand-maintained copies
 * would drift into the extractor offering a key the resolver ignores, or
 * omitting one it reads. `translation.zod.ts` declares the same face;
 * `translation.test.ts` pins the two in agreement.
 *
 * **Both keys are templates the engine picks (#22507).** A screen's heading
 * (`config.title`, or the node label when it declares none) and its body text
 * (`config.description`) are `{{ }}` templates the screen executor renders per
 * run, so the automation engine reads each key ({@link flowScreenCopyKey})
 * through the `i18n` service in the run's locale and renders the translation
 * in place of the authored template — the route the refused `end` node's
 * message takes ({@link flowRefusalMessageKey}). The served `ScreenSpec`
 * therefore arrives translated, and a client overlays neither key on it
 * (maintainer ruling A on #22507). {@link translateFlow} applies the same
 * keys to a flow DOCUMENT's templates, which is the engine's pick, made on the
 * document instead of the run.
 *
 * Deliberately NOT here, measured against the schema face rather than
 * mirrored from the issue (#7646's report):
 *
 * - runner chrome (Cancel / Submit / the toast's own sentence, `Flow "…"
 *   completed`) — the console's own words in every app, ruled into the
 *   console's message catalog, not the per-app bundle. The flow's AUTHORED
 *   toast text is not chrome: it is keyed at the flow level,
 *   {@link FLOW_TERMINAL_MESSAGE_KEYS}.
 */
export const FLOW_SCREEN_COPY_KEYS = ['title', 'description'] as const;

export type FlowScreenCopyKey = typeof FLOW_SCREEN_COPY_KEYS[number];

/**
 * The copy keys `flows.<flow>.screens.<node_id>.fields.<field_name>` carries —
 * the per-FIELD face of {@link FLOW_SCREEN_COPY_KEYS}, measured against
 * `ScreenFieldConfigSchema`.
 *
 * Each key is spelled exactly as the screen field spells the string it
 * overlays, because the overlay writes the translation back onto that same
 * key: {@link translateScreenField} spreads the resolved copy over the field,
 * and objectui's `FlowRunner` walks this list over the `ScreenFieldSpec` it
 * draws.
 *
 * `inlineHelpText` joined `label` and `placeholder` once the console's screen
 * dialog drew the help text under the control (#17306), so a translated help
 * line reaches the user rather than a bundle nothing reads. It is the screen
 * field's own spelling, which is the object field's (`FieldSchema`), so the
 * report's `help` is not a key here: the schema answers `help` / `helpText` /
 * `hint` / `tooltip` by name with the rename to `inlineHelpText`.
 *
 * `options` is a key of the same field face (#22507) but deliberately NOT in
 * this list: it is a map over the field's `options[]` array, not one string
 * spread onto the key it names, so a consumer walking this list would write
 * the map over the array. It is resolved by
 * {@link resolveFlowScreenFieldOptions}, keyed by each option's value read as
 * text ({@link flowScreenFieldOptionKey}).
 */
export const FLOW_SCREEN_FIELD_COPY_KEYS = ['label', 'placeholder', 'inlineHelpText'] as const;

export type FlowScreenFieldCopyKey = typeof FLOW_SCREEN_FIELD_COPY_KEYS[number];

/**
 * The flow-level copy keys besides `label` (#22507): the terminal toasts,
 * `flows.<flow>.successMessage` and `flows.<flow>.errorMessage`, each spelled
 * as `FlowSchema` spells the string it overlays.
 *
 * Since #28054 both are `{{ }}` templates the engine renders at the run's
 * terminal exit, so the ENGINE picks each translation, in the run's locale,
 * before it fills the holes ({@link flowTerminalMessageKey}), and the served
 * `AutomationResult.successMessage` / `.errorMessage` arrive translated and
 * filled: a runner draws them as served and overlays neither (maintainer
 * ruling A on #22507, which moved a screen's heading and body text the same
 * way). Until then the engine carried both verbatim and the runner handed the
 * served string to {@link translateFlow}, which still applies these keys to a
 * flow DOCUMENT. Exported for the same one-list-both-sides reason as
 * {@link FLOW_SCREEN_COPY_KEYS}: the CLI's skeleton writer offers exactly these
 * keys, and `translation.test.ts` pins the schema to them.
 */
export const FLOW_TERMINAL_MESSAGE_KEYS = ['successMessage', 'errorMessage'] as const;

export type FlowTerminalMessageKey = typeof FLOW_TERMINAL_MESSAGE_KEYS[number];

/** One flow-level toast string, resolved across the locale chain like {@link lookupFlowLabel}. */
function lookupFlowTerminalMessage(
  bundle: TranslationBundle | undefined,
  flowName: string,
  key: FlowTerminalMessageKey,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.flows?.[flowName]?.[key];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * One option's translated label, resolved across the locale chain — option
 * by option, so a partial `zh` map still falls back to the next DECLARED
 * locale for the options it omits.
 */
function lookupFlowScreenFieldOptionLabel(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  fieldName: string,
  optionKey: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const map = pickData(bundle, code)?.flows?.[flowName]?.screens?.[nodeId]?.fields?.[fieldName]?.options;
    if (!map || typeof map !== 'object') continue;
    // Own keys only: an option whose value reads as `toString` must not
    // resolve to the map's prototype member.
    if (!Object.prototype.hasOwnProperty.call(map, optionKey)) continue;
    const candidate = (map as Record<string, unknown>)[optionKey];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Resolve a screen field's option labels against
 * `flows.<flow_name>.screens.<node_id>.fields.<field_name>.options.<value>`
 * (#22507), each option keyed by its value read as text
 * ({@link flowScreenFieldOptionKey}, `String(value)`), falling back to the
 * authored `label` option by option.
 *
 * Takes the field rather than a bare name for the reason
 * {@link resolveFlowScreenTitle} takes the screen: a runner holding the
 * served `ScreenFieldSpec` (`options` forwarded verbatim by the executor)
 * passes it as-is, beside the `ScreenSpec.nodeId` it already holds.
 *
 * Returns the field's own `options` array — the SAME reference — when it
 * declares none, carries no name, or nothing resolved, so a caller can tell
 * "translated" from "untouched" by identity. Only the declared options are
 * walked: a bundle key naming no option of the field adds nothing (the lint
 * reports it, `translation-option-key-unknown`).
 */
export function resolveFlowScreenFieldOptions(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  field: FlowScreenFieldLike,
  opts?: ResolveOptions,
): FlowScreenFieldLike['options'] {
  const options = field?.options;
  if (!Array.isArray(options) || !bundle || !flowName || !nodeId) return options;
  const fieldName = typeof field.name === 'string' && field.name.length > 0 ? field.name : undefined;
  if (!fieldName) return options;
  let changed = false;
  const next = options.map((option: FlowScreenFieldOptionLike) => {
    if (!option || typeof option !== 'object') return option;
    const label = lookupFlowScreenFieldOptionLabel(
      bundle, flowName, nodeId, fieldName, flowScreenFieldOptionKey(option.value), opts,
    );
    if (label === undefined) return option;
    changed = true;
    return { ...option, label };
  });
  return changed ? next : options;
}

function lookupFlowLabel(
  bundle: TranslationBundle | undefined,
  flowName: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle) return undefined;
  for (const code of localeChain(opts)) {
    const candidate = pickData(bundle, code)?.flows?.[flowName]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return undefined;
}

/**
 * Per-screen copy for one node id, resolved across the locale chain — KEY BY
 * KEY, like {@link lookupPageComponentCopy}: a partially-translated `zh` entry
 * must still fall back to the next DECLARED locale for the keys it omits.
 */
function lookupFlowScreenCopy(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  opts?: ResolveOptions,
): Partial<Record<FlowScreenCopyKey, string>> | undefined {
  if (!bundle) return undefined;
  let found: Partial<Record<FlowScreenCopyKey, string>> | undefined;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.flows?.[flowName]?.screens?.[nodeId];
    if (!entry || typeof entry !== 'object') continue;
    for (const key of FLOW_SCREEN_COPY_KEYS) {
      if (found?.[key] !== undefined) continue;
      const candidate = (entry as Record<string, unknown>)[key];
      if (typeof candidate === 'string' && candidate.length > 0) {
        (found ??= {})[key] = candidate;
      }
    }
  }
  return found;
}

/** The per-field half of {@link lookupFlowScreenCopy} — same key-by-key chain walk. */
function lookupFlowScreenFieldCopy(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  fieldName: string,
  opts?: ResolveOptions,
): Partial<Record<FlowScreenFieldCopyKey, string>> | undefined {
  if (!bundle) return undefined;
  let found: Partial<Record<FlowScreenFieldCopyKey, string>> | undefined;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.flows?.[flowName]?.screens?.[nodeId]?.fields?.[fieldName];
    if (!entry || typeof entry !== 'object') continue;
    for (const key of FLOW_SCREEN_FIELD_COPY_KEYS) {
      if (found?.[key] !== undefined) continue;
      const candidate = (entry as Record<string, unknown>)[key];
      if (typeof candidate === 'string' && candidate.length > 0) {
        (found ??= {})[key] = candidate;
      }
    }
  }
  return found;
}

/**
 * Resolve a translated screen heading against
 * `flows.<flow_name>.screens.<node_id>.title`, falling back to the literal
 * `screen.title`, and to `undefined` when the screen declares none — the same
 * bundle-then-literal order every resolver on this surface follows.
 *
 * ⛔ Not for a served `ScreenSpec` since #22507. The engine picks the
 * translated heading TEMPLATE in the run's locale before it renders the
 * `{{ }}` holes ({@link flowScreenCopyKey}), so a paused run's `ScreenSpec.title`
 * is already translated and filled. Overlaying this answer on it would put the
 * raw translated template back, holes drawn literally — the boundary the
 * client-side route always had. Under maintainer ruling A on #22507 a client
 * overlay never touches a server-rendered slot. Its one caller, objectui's
 * `FlowRunner` `localizeScreen`, stops overlaying the heading in that ruling's
 * consumer half, and this function retires once the console this repo ships
 * carries that change (it still imports it: read point recorded in
 * `liveness/translation.json`, row `flows.screens`).
 */
export function resolveFlowScreenTitle(
  bundle: TranslationBundle | undefined,
  flowName: string,
  screen: FlowScreenLike,
  opts?: ResolveOptions,
): string | undefined {
  const literal = typeof screen.title === 'string' ? screen.title : undefined;
  if (!bundle || !flowName || typeof screen.nodeId !== 'string' || screen.nodeId.length === 0) {
    return literal;
  }
  return lookupFlowScreenCopy(bundle, flowName, screen.nodeId, opts)?.title ?? literal;
}

/**
 * [#35384] Resolve an approval step's label against
 * `flows.<flow_name>.approvals.<node_id>.label` — the `approvals` group's one
 * key, which overlays the `approval` node's own `FlowNode.label` (the step
 * name an approval request snapshots as `current_step_label`) — falling back
 * to `literal`, and to `undefined` when none is given: the same
 * bundle-then-literal order {@link resolveFlowScreenTitle} follows, across the
 * same locale chain ({@link ResolveOptions}: the requested locale, then the
 * DECLARED fallback chain, unless the requested locale is the authored one).
 *
 * Takes the flow's name and the node's id, not a flow document, because its
 * reader holds no document: an approval request row carries the flow's name
 * (`process_name` without its `flow:` prefix) and the node's id
 * (`current_step`), and a list read must not read a flow per row. A caller
 * holding a document passes the node's authored `label` as `literal`.
 *
 * Every depth: the key is addressed by `FlowNode.id` alone, so an approval
 * node inside an ADR-0031 region resolves like a top-level one.
 *
 * ⛔ Not folded into {@link translateFlow}: that translator leaves every
 * node's `label` alone (the Studio canvas draws it), and its document readers
 * hand it a name-and-label stub, so a node overlay there would reach no
 * reader of this key.
 */
export function resolveFlowApprovalStepLabel(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  literal?: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle || !flowName || typeof nodeId !== 'string' || nodeId.length === 0) return literal;
  for (const code of localeChain(opts)) {
    const entry = pickData(bundle, code)?.flows?.[flowName]?.approvals;
    if (!entry || typeof entry !== 'object') continue;
    // Own keys only: a node id that reads as `toString` must not resolve to
    // the map's prototype member.
    if (!Object.prototype.hasOwnProperty.call(entry, nodeId)) continue;
    const candidate = (entry as Record<string, { label?: unknown } | undefined>)[nodeId]?.label;
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return literal;
}

/**
 * Resolve an approver group's name against
 * `flows.<flow_name>.approvals.<node_id>.groups.<group>` — the group being the
 * free text an approver's `group` carries — falling back to `literal`, and to
 * `undefined` when none is given: the order, the locale chain and the
 * document-free address of {@link resolveFlowApprovalStepLabel}.
 */
export function resolveFlowApprovalGroupLabel(
  bundle: TranslationBundle | undefined,
  flowName: string,
  nodeId: string,
  group: string,
  literal?: string,
  opts?: ResolveOptions,
): string | undefined {
  if (!bundle || !flowName || !nodeId || !group) return literal;
  for (const code of localeChain(opts)) {
    const steps = pickData(bundle, code)?.flows?.[flowName]?.approvals;
    // Own keys only, for the reason the step label's reader states.
    if (!steps || !Object.prototype.hasOwnProperty.call(steps, nodeId)) continue;
    const groups = (steps as Record<string, { groups?: Record<string, unknown> } | undefined>)[nodeId]?.groups;
    if (!groups || !Object.prototype.hasOwnProperty.call(groups, group)) continue;
    const candidate = groups[group];
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return literal;
}

/**
 * Apply the active locale to a flow metadata document (#7646's recommendation
 * B, the resolver half #11287): translates the flow's own `label` against
 * `flows.<name>.label`, its terminal toasts against
 * `flows.<name>.{successMessage,errorMessage}` (#22507), and — for every
 * `type: 'screen'` node with an id — the screen heading, body text and
 * per-field copy against
 * `flows.<name>.screens.<node_id>.{title,description,fields.<field_name>.{label,placeholder,inlineHelpText,options.<value>}}`.
 * The input document is not mutated.
 *
 * **The toasts overlay only what the flow authors.** A flow with no
 * `successMessage` gets none from the bundle: the runner then draws its own
 * chrome sentence, and a translation must not turn that into a message the
 * author never wrote. Same rule for `errorMessage`. Each option of a screen
 * field is overlaid by its value read as text
 * ({@link resolveFlowScreenFieldOptions}); a bundle key naming no declared
 * option adds nothing.
 *
 * **Where the translated title lands.** The bundle's `title` is written to
 * `config.title` even when the author declared none: the executor builds the
 * wire title as `config.title ?? node.label` (`ScreenSpec.title`), so writing
 * `config.title` makes the translation reach the wire whichever of the two
 * the author relied on — the one-key-covers-both rule the schema's own
 * `flows` note records. The node's designer-canvas `label` itself is NOT
 * overlaid: it is not on the declared vocabulary, and rewriting it would
 * change the Studio canvas, not the wizard. The body text is overlaid only
 * where the screen authors a `config.description`, the rule the engine
 * applies (#22507): a bundle never adds body text the author did not write.
 *
 * **A screen's heading and body text are TEMPLATES (#22507).** Both are
 * `{{ }}` templates the executor renders per run, and this function overlays
 * the translated template on the document, before any render — the same pick
 * the engine makes for a run ({@link flowScreenCopyKey}). It never sees a
 * served `ScreenSpec`, whose copy the engine has already translated and
 * filled.
 *
 * **Schema-independent on purpose**, like every translator here: it reads
 * whatever object it is handed, and overlays ONLY the declared copy keys —
 * an off-spec bundle entry carrying a key the schema refuses (a field's
 * `help`) is ignored, never overlaid (the negative `translatePage` pins for
 * the retired `submitLabel`).
 *
 * **Every screen node, at any DEPTH.** `FlowNode.config` carries ADR-0031
 * regions — `loop.config.body`, `parallel.config.branches[]`,
 * `try_catch.config.try`/`.catch` — each holding a full `nodes` array, nesting
 * arbitrarily, and a `type: 'screen'` node inside one is a real screen: the
 * executor pauses on it and the client receives its `ScreenSpec.nodeId`. So
 * `flows.<name>.screens.<node_id>` is authored for it, parses (the bundle
 * schema is keyed by node id and knows nothing about depth) and must be
 * overlaid. A flat `flow.nodes.map(…)` walked straight past those, accepting
 * the translation and silently never applying it — the fourth pass in this
 * repo to be written against the flat one-liner. The descent is
 * {@link mapFlowNodeList}'s, which reads `FLOW_REGION_SLOTS_BY_TYPE`: WHERE a
 * region lives is declared once (`automation/region-slots.ts`) and walked by
 * one function per unit, so this resolver is not a fifth hand-rolled reader of
 * that table.
 *
 * That helper is also what preserves the identity discipline through the
 * descent: it returns the SAME `nodes` array when no node under it resolved
 * anything, and every container `config` on the way down is copied only when a
 * descendant actually changed — so `nodesChanged` below stays a true reading
 * and an untouched document still comes back as the same reference.
 *
 * ⚠️ Deliberately NOT registered in {@link translateMetadataDocument}'s
 * dispatch table: that table reaches the REST metadata boundary by itself
 * (`TRANSLATABLE_METADATA_TYPES` drives `@objectstack/rest`, #3786), which
 * would make it a server-side reader of the `flows` group. The wiring
 * decision (server-side vs client-side application) belonged to the
 * downstream runner card of #11287, and that card took the client side.
 * objectui's `FlowRunner` overlays `flows.<flow>.screens` on the screen it
 * draws, and the ledger's `flows.screens` row is `live` citing it. This function stays unregistered
 * because the server-side route is not the one taken. `flows.<flow>.label`
 * takes the same client side: `FlowRunner` hands this function the authored
 * label the engine serves on every run result as `AutomationResult.flowLabel`,
 * and draws the answer (the API name when no label was served) in its header
 * and its completion toast. Both `flows` rows in the ledger are `live`, and
 * cite these reads. The option labels (#22507) take the same client side —
 * the runner overlays each served field's options through
 * {@link resolveFlowScreenFieldOptions}. A screen's heading and body text do
 * NOT take the client side any more (maintainer ruling A on #22507): the
 * server renders both per run, so the engine picks their translated templates
 * in the run's locale ({@link flowScreenCopyKey}), and the runner stops
 * overlaying the served heading. The terminal toasts followed them (#28054):
 * the engine renders `successMessage` / `errorMessage` as `{{ }}` templates,
 * so it picks their translations ({@link flowTerminalMessageKey}) and the
 * runner draws the served strings as they arrive.
 */
export function translateFlow<T extends FlowLike>(
  flow: T,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): T {
  if (!flow || typeof flow !== 'object') return flow;
  const name = flow.name;
  if (!name || !bundle) return flow;

  const label = lookupFlowLabel(bundle, name, opts);
  // [#22507] The terminal toasts — only where the flow authors one (see the
  // docblock: a bundle never adds a toast).
  const messages: Partial<Record<FlowTerminalMessageKey, string>> = {};
  for (const key of FLOW_TERMINAL_MESSAGE_KEYS) {
    if (typeof flow[key] !== 'string') continue;
    const translated = lookupFlowTerminalMessage(bundle, name, key, opts);
    if (translated !== undefined) messages[key] = translated;
  }
  const messagesChanged = Object.keys(messages).length > 0;

  const nodes = Array.isArray(flow.nodes)
    ? mapFlowNodeList(
        flow.nodes,
        `flows.${name}.nodes`,
        (node) => translateScreenNode(node as FlowNodeLike, name, bundle, opts) as Record<string, unknown>,
      ) as FlowNodeLike[]
    : undefined;
  const nodesChanged = nodes !== undefined && nodes !== flow.nodes;

  if (label === undefined && !messagesChanged && !nodesChanged) return flow;
  return {
    ...flow,
    ...(label !== undefined ? { label } : {}),
    ...messages,
    ...(nodesChanged ? { nodes } : {}),
  };
}

/**
 * The per-node half of {@link translateFlow}. Returns the node unchanged
 * (same reference) when it is not a screen node, carries no id, or nothing
 * resolved — so the caller can tell "translated" from "untouched" by
 * identity, the discipline {@link translateInterfaceTabs} follows.
 */
function translateScreenNode(
  node: FlowNodeLike,
  flowName: string,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): FlowNodeLike {
  if (!node || typeof node !== 'object' || node.type !== SCREEN_NODE_TYPE) return node;
  const nodeId = typeof node.id === 'string' && node.id.length > 0 ? node.id : undefined;
  if (!nodeId) return node;

  const copy = lookupFlowScreenCopy(bundle, flowName, nodeId, opts);

  const cfg = node.config && typeof node.config === 'object' ? node.config : undefined;
  let fieldsChanged = false;
  const fields = cfg && Array.isArray(cfg.fields)
    ? cfg.fields.map((field: FlowScreenFieldLike) => {
        const next = translateScreenField(field, flowName, nodeId, bundle, opts);
        if (next !== field) fieldsChanged = true;
        return next;
      })
    : undefined;

  // [#22507] The body text only where the screen authors one — the engine's
  // rule: a bundle never adds body text the author did not write. The heading
  // lands even with no `config.title` (see `translateFlow`).
  const description = typeof cfg?.description === 'string' && cfg.description.length > 0
    ? copy?.description
    : undefined;

  if (copy?.title === undefined && description === undefined && !fieldsChanged) return node;
  return {
    ...node,
    config: {
      ...cfg,
      ...(copy?.title !== undefined ? { title: copy.title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(fieldsChanged ? { fields } : {}),
    },
  };
}

/** The per-field half of {@link translateScreenNode} — same identity discipline. */
function translateScreenField(
  field: FlowScreenFieldLike,
  flowName: string,
  nodeId: string,
  bundle: TranslationBundle | undefined,
  opts?: ResolveOptions,
): FlowScreenFieldLike {
  if (!field || typeof field !== 'object') return field;
  const fieldName = typeof field.name === 'string' && field.name.length > 0 ? field.name : undefined;
  if (!fieldName) return field;
  const copy = lookupFlowScreenFieldCopy(bundle, flowName, nodeId, fieldName, opts);
  // [#22507] Option labels, keyed by each option's value read as text.
  const options = resolveFlowScreenFieldOptions(bundle, flowName, nodeId, field, opts);
  const optionsChanged = options !== field.options;
  if (!copy && !optionsChanged) return field;
  return { ...field, ...copy, ...(optionsChanged ? { options } : {}) };
}
