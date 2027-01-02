// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * I18n Coverage Detector
 *
 * Compares the translation keys a stack *should* carry against the bundles
 * actually attached to it, and reports the ones that are missing or empty.
 *
 * The expected set is **not** computed here. It comes from
 * {@link collectExpectedEntries} in `@objectstack/lint` (`packages/lint/src/i18n-walk.ts`)
 * — the same walker that scaffolds bundles for `os i18n extract`. That sharing is the point: this
 * detector used to keep its own parallel walk, and the two drifted until whole
 * declared surfaces were extractable but ungated — most visibly the action
 * labels declared *inline on an object* (`sys_approval_request`'s
 * Approve/Reject/Reassign), which shipped English into a zh-CN workspace with
 * no lint ever noticing (#3370). One walker, one surface, no drift.
 *
 * The inline `label:` in the metadata is the *source* string, authored in the
 * default locale: the runtime resolver falls back to it when a bundle carries
 * no entry, and `os i18n extract` seeds bundles from it. So an inline label
 * satisfies the default locale on its own — a bundle is what other locales
 * need. Keys with no source string anywhere are not reported here; a missing
 * label is `required/label`'s finding.
 *
 * An inline LOCALE MAP — `{ en: 'Members', 'zh-CN': '成员' }`, the second form
 * `I18nLabelSchema` authorizes — is a source string in every locale it
 * carries, and is read as one here (#14749, maintainer ruling 2026-09-03,
 * Q2 = B1). It used to be read as nothing at all: the walker narrowed it to
 * `undefined` on its way here, which is also what an absent prop produces, so
 * a prop localised into four languages and a prop nobody wrote were the same
 * input to this file. Locales the map carries now count as covered; locales it
 * omits are gaps, on the same footing as a bundle that omits them. The map is
 * still never extracted and never gets a bundle row — that half is the
 * extractor's header, and ⛔ no key is invented from a node path.
 *
 * Which locales get checked is the project's call, never an assumption: the
 * `i18n.supportedLocales` block declares them, and absent that block only the
 * locales a bundle already exists for are checked. A project that does not
 * translate therefore reports nothing at all — see {@link computeI18nCoverage}.
 *
 * Pure: no filesystem or network. Safe to invoke from `os lint`, `os i18n
 * check`, IDE tooling, and unit tests.
 */

import { deepMerge } from '@objectstack/core';
import type { TranslationBundle, TranslationData } from '@objectstack/spec/system';
import { resolveI18nLabel } from '@objectstack/spec/ui';
import { collectExpectedEntries, type ExpectedEntry } from './i18n-bundle-extract.js';

export type CoverageSeverity = 'error' | 'warning';

export interface CoverageIssue {
  severity: CoverageSeverity;
  /** BCP-47 locale code where the key is missing. */
  locale: string;
  /** Dot-path of the missing key (e.g. `objects.account._views.all_accounts.label`). */
  key: string;
  /** Source kind the key was harvested from. */
  source:
    | 'object'
    | 'field'
    | 'option'
    | 'section'
    | 'view'
    | 'action'
    | 'globalAction'
    | 'app'
    | 'navigation'
    | 'dashboard'
    | 'widget'
    | 'dataset'
    | 'report'
    | 'picklist'
    | 'page'
    | 'form'
    | 'flow'
    | 'hook'
    | 'position'
    | 'permission'
    | 'capability'
    | 'sharingRule'
    | 'queue'
    | 'knowledgeSource'
    | 'book'
    | 'mapping'
    | 'package'
    | 'metadataForm';
  /** Human-readable explanation. */
  message: string;
}

export interface CoverageStats {
  locale: string;
  expected: number;
  translated: number;
  missing: number;
  /** Coverage percent rounded to one decimal (0–100). */
  coveragePercent: number;
}

export interface CoverageReport {
  /** Locales discovered across all bundles attached to the stack. */
  locales: string[];
  /**
   * The source locale — the language the inline text is written in, which the
   * inline text satisfies and errors are raised against: the caller's
   * override, else the config's `i18n.sourceLocale`, else `i18n.defaultLocale`,
   * else `'en'`. Named `defaultLocale` because that is the field `os i18n check
   * --json` has always carried; on a stack declaring `sourceLocale` it is that
   * value, not the users' `defaultLocale`.
   */
  defaultLocale: string;
  /** Per-locale coverage statistics. */
  stats: CoverageStats[];
  /** Per-issue listing (errors + warnings, locale-scoped). */
  issues: CoverageIssue[];
  /** Aggregate counts. */
  totals: {
    expectedKeys: number;
    issues: number;
    errors: number;
    warnings: number;
  };
  /**
   * What this run did with the registry-driven `metadataForms.*` baseline, and
   * how many keys that decision moved.
   *
   * Reported rather than left implicit because the decision moves the
   * **denominator**: `stats[].expected` and `coveragePercent` mean different
   * things under the two modes, and a consumer reading a percentage out of
   * `os i18n check --json` has no other way to tell which one it is holding.
   * The console hint line is rendered from these same two numbers, so the two
   * faces of the command cannot disagree about it.
   *
   * `excludedKeys` is `0` under `'included'` — never absent, so a machine
   * consumer keying off presence never has to distinguish "counted them" from
   * "this version does not tell me".
   */
  platformMetadataForms: {
    mode: PlatformMetadataFormsMode;
    /** Authored platform keys dropped from the expected set (0 when included). */
    excludedKeys: number;
  };
}

/** The disposition a report actually reached — never `'auto'`, which is a request. */
export type PlatformMetadataFormsMode = 'included' | 'excluded';

/**
 * What a caller asks for; {@link resolvePlatformMetadataForms} turns it into a
 * {@link PlatformMetadataFormsMode}.
 *
 *  - `'include'` — count the baseline. The **default**, because `os lint` is
 *    the other caller and it folds the baseline away at the REPORT seam
 *    instead, off `CoverageIssue['source']`, so it needs the issues to exist
 *    in order to count them for its `--include-platform` hint line. ⛔ Flipping
 *    this default would zero that hint silently; `i18n-platform-bucket.test.ts`
 *    pins the coupling.
 *  - `'exclude'` — drop it.
 *  - `'auto'` — drop it unless this stack authors it (see
 *    {@link stackAuthorsMetadataForms}).
 */
export type PlatformMetadataFormsOption = 'include' | 'exclude' | 'auto';

export interface CoverageOptions {
  /**
   * Override of the SOURCE locale — the language the inline text is written
   * in (the `--default-locale` flag). The inline text satisfies it, missing
   * keys here surface as errors, and missing keys in other locales surface as
   * warnings. Defaults to the config's `i18n.sourceLocale`, else its
   * `i18n.defaultLocale`, else `'en'`.
   */
  defaultLocale?: string;
  /**
   * Restrict the check to this set of locales (in addition to the default
   * locale). When omitted, every locale that appears in any bundle is
   * checked.
   */
  locales?: string[];
  /**
   * When `true`, missing keys in non-default locales are also reported as
   * errors. Useful for CI gates that demand full translation parity.
   */
  strict?: boolean;
  /**
   * How to treat the registry-driven `metadataForms.*` baseline. Defaults to
   * `'include'` — see {@link PlatformMetadataFormsOption} for why that, and not
   * `'auto'`, is the default at THIS seam.
   */
  platformMetadataForms?: PlatformMetadataFormsOption;
}

// ─── Bundle helpers ────────────────────────────────────────────────────

/**
 * Fold a stack's bundles into one tree per locale, exactly as the runtime
 * serves them (#27087).
 *
 * The runtime's `loadTranslations` deep-merges each bundle into the locale's
 * tree, in order: the kernel's in-memory fallback with `deepMerge` from
 * `@objectstack/core`, `service-i18n`'s `FileI18nAdapter` with a byte-identical
 * copy of it. Objects merge key by key at every depth; anything else — a
 * string, an array — is replaced by the later bundle. This calls core's
 * function, so the lint reads exactly what `GET /api/v1/i18n/translations/LOCALE`
 * serves, never more and never less. `apps.APP.navigation` is a map keyed by
 * node id, so it merges per id with no rule of its own.
 *
 * ⛔ No merge of this file's own. The one it used to keep folded only
 * `objects`, `globalActions`, `apps` (a later `apps.APP` replacing the whole
 * entry, navigation included), `messages` and `metadataForms`, and dropped
 * every other group of a later bundle: a multi-package artifact, one bundle
 * per package, read hundreds of served keys as missing.
 * `test/i18n-multi-bundle-merge.test.ts` pins this against the served tree.
 */
export function mergeTranslationBundles(
  bundles: readonly TranslationBundle[],
): { merged: TranslationBundle; locales: string[] } {
  const merged: Record<string, Record<string, unknown>> = {};
  for (const bundle of bundles) {
    if (!bundle || typeof bundle !== 'object') continue;
    for (const [locale, data] of Object.entries(bundle)) {
      if (!data || typeof data !== 'object') continue;
      merged[locale] = deepMerge(merged[locale] ?? {}, data as Record<string, unknown>);
    }
  }
  return { merged: merged as TranslationBundle, locales: Object.keys(merged).sort() };
}

// ─── Who owns the platform baseline ────────────────────────────────────

/**
 * Does this stack author the registry-driven `metadataForms.*` baseline
 * itself?
 *
 * ## Why the question is asked of the CONFIG and not of a flag
 *
 * The `metadataForms.*` family is not walked out of the stack under
 * examination at all: {@link collectExpectedEntries} builds it from
 * `METADATA_FORM_REGISTRY` + `DEFAULT_METADATA_TYPE_REGISTRY`, identically for
 * every config, empty ones included — ~773 Studio-form keys. For an
 * application that is somebody else's surface: `@objectstack/platform-objects`
 * ships those translations and the runtime serves them, so an app-shipped copy
 * would *override* the platform's and go stale at the next upgrade. Counting
 * them against an app's coverage percentage therefore reports a debt the app
 * must not pay, which is what made `--strict` / `--threshold` unusable for an
 * app package — the two flags whose entire purpose is CI gating.
 *
 * An unconditional exclusion is the wrong repair and is deliberately not what
 * this is. It would turn the app side green by deleting the gate on the side
 * that *does* own those strings: `platform-objects`' own extract config carries
 * `metadataForms` in every locale bundle it declares, and its coverage number
 * is a real number about real work. So ownership is **observed**, from the one
 * place it is already written down — the bundles the stack itself attaches.
 * Ship the baseline and you are asked to complete it; ship none of it and it
 * is not yours.
 *
 * A non-empty **string leaf** is the test, not the mere presence of the group:
 * an empty `metadataForms: {}`, or a scaffold of empty strings, is what `os
 * i18n extract --fill=empty` leaves behind before anyone translates anything,
 * and reading that as a claim of ownership would hand an app the 773-key debt
 * on the strength of a placeholder. That is the same rule {@link lookupKey}
 * applies on every other bundle read: an empty translation is not a
 * translation.
 */
export function stackAuthorsMetadataForms(config: any): boolean {
  const bundles: unknown[] = Array.isArray(config?.translations) ? config.translations : [];
  const hasText = (node: unknown): boolean => {
    if (typeof node === 'string') return node.length > 0;
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    return Object.values(node as Record<string, unknown>).some(hasText);
  };
  for (const bundle of bundles) {
    if (!bundle || typeof bundle !== 'object') continue;
    for (const data of Object.values(bundle as Record<string, unknown>)) {
      if (!data || typeof data !== 'object') continue;
      if (hasText((data as Record<string, unknown>).metadataForms)) return true;
    }
  }
  return false;
}

/** Turn a caller's request into the disposition a report will record. */
function resolvePlatformMetadataForms(
  option: PlatformMetadataFormsOption | undefined,
  config: any,
): PlatformMetadataFormsMode {
  switch (option ?? 'include') {
    case 'exclude':
      return 'excluded';
    case 'auto':
      return stackAuthorsMetadataForms(config) ? 'included' : 'excluded';
    default:
      return 'included';
  }
}

// ─── Expected key extraction ───────────────────────────────────────────

interface ExpectedKey {
  source: CoverageIssue['source'];
  /** Lookup path expressed as an array of segments. */
  path: string[];
  /**
   * [ADR-0159 D8] The address the translator reads when a bundle has no value
   * at {@link path} (the walker's `ExpectedEntry.fallbackPath`): a value there
   * translates the string too.
   */
  fallbackPath?: string[];
  /** Friendly display key (joined with dots). */
  displayKey: string;
  /** Description shown in the issue message when the key is missing. */
  context: string;
  /**
   * The source string the reader sees in the default locale, when the metadata
   * authors one. This *is* the default-locale text — see `computeI18nCoverage`.
   */
  inline?: string;
  /**
   * The inline locale map the author wrote at this prop, when they wrote one
   * (`{ en: 'Members', 'zh-CN': '成员' }`) — the second authorized form of an
   * `I18nLabel`, carried here verbatim by the walker.
   *
   * Present ⇒ this key IS authored, whatever `inline` says. See
   * {@link inlineLocaleText} for how a locale is read out of it, and
   * `computeI18nCoverage` for why that read is narrower than the renderer's.
   */
  inlineLocales?: Readonly<Record<string, string>>;
}

/**
 * Map the shared walker's fine-grained kinds onto the coverage taxonomy.
 *
 * The three registry-driven kinds all describe the same Studio metadata-form
 * baseline, so they collapse to one `metadataForm` bucket — that is the bucket
 * `os lint` hides wholesale unless `--include-platform` is passed.
 */
const COVERAGE_SOURCE: Record<ExpectedEntry['source'], CoverageIssue['source']> = {
  object: 'object',
  field: 'field',
  option: 'option',
  // An object section heading (`objects.<o>._sections.<s>.label`) is the
  // user's own metadata, not the Studio-form baseline — it keeps its own
  // bucket so `os lint` reports it as `i18n/missing-section` rather than
  // folding it away with `--include-platform`.
  section: 'section',
  view: 'view',
  action: 'action',
  globalAction: 'globalAction',
  app: 'app',
  navigation: 'navigation',
  dashboard: 'dashboard',
  widget: 'widget',
  // Analytics dataset copy (`datasets.<d>.label`, `.description`, and each
  // dimension's / measure's `label`) — the author's own semantic layer, drawn
  // under every metric tile and on every chart axis, so it keeps its own
  // bucket and reports as `i18n/missing-dataset` rather than folding away with
  // `--include-platform`. A dataset is bound BY REFERENCE from N widgets
  // across M dashboards (ADR-0021 D1), which is also why it is not folded into
  // the `dashboard` bucket: the string is defined once, not once per
  // presentation.
  dataset: 'dataset',
  // Report copy (`reports.<r>.label` / `.description`, and a joined report's
  // block headings at `reports.<r>.blocks.<b>.*`) — the author's own
  // reports, listed by these two strings on the app's report index and headed
  // by the label on the report page, so it keeps its own bucket and reports as
  // `i18n/missing-report` rather than folding into `dashboard`.
  report: 'report',
  // Shared option-list copy (`picklists.<p>.label`, `.description`,
  // `.options.<value>`) — the author's own vocabulary, translated once for
  // every field that references it, so it keeps its own bucket and reports as
  // `i18n/missing-picklist`.
  picklist: 'picklist',
  page: 'page',
  // A `form` item's copy (`forms.<f>.label`, `.title`, the thank-you tails, ADR-0159) — its own bucket, reported as `i18n/missing-form`.
  form: 'form',
  // Flow copy (every flow's `flows.<f>.label`, `flows.<f>.screens.<n>.title` /
  // `.description` (#22507), and the per-field `label` / `placeholder` /
  // option labels), the terminal
  // toasts (`flows.<f>.successMessage` / `.errorMessage`, #22507) and a refused
  // `end` node's message (`flows.<f>.refusals.<n>.message`, #22450), and an
  // approval flow's label with each `approval` node's step label
  // (`flows.<f>.approvals.<n>.label`, #24916), and every other step a docs
  // flow embed draws (`flows.<f>.nodes.<n>.label`, ruling 7076440876) — the
  // author's own text, so
  // it keeps its own bucket and reports as `i18n/missing-flow` rather than
  // folding away with `--include-platform`. Until this bucket existed the
  // family could not report a screen-flow gap at all: HotCRM measured
  // `0 i18n/missing-*` while six screen dialogs rendered English in all four
  // locales (#11485). Its six approval flows stayed that invisible until
  // #24916.
  flow: 'flow',
  // A hook's declared refusal messages (`hooks.<h>.refusals.<CODE>.message`,
  // #26170) — the sentence a user reads when the app says "not yet", so it
  // keeps its own bucket and reports as `i18n/missing-hook`. Until the
  // catalogue existed a hook refusal had no key at all, and the family reported
  // `0 missing` while a zh-CN user read every refusal in English.
  hook: 'hook',
  // Security-catalog copy (`positions.<p>.label` / `.description`,
  // `permissions.<s>.label` / `.description`) — the author's own positions and
  // permission sets, read in Setup and on every approval step that waits on a
  // position, so each keeps its own bucket and reports as
  // `i18n/missing-position` / `i18n/missing-permission`. A declared queue
  // (`queues.<q>.label` / `.description`) is read by everybody who claims a
  // record or changes its owner, and reports as `i18n/missing-queue`.
  position: 'position',
  permission: 'permission',
  // A capability's name and description (`capabilities.<c>.label` /
  // `.description`), read beside the permission sets that grant it, reported
  // as `i18n/missing-capability` (#47663).
  capability: 'capability',
  // A declared sharing rule's name and description (`sharingRules.<r>.label` /
  // `.description`), read in Setup's list of the rules apps ship, reported as
  // `i18n/missing-sharingRule` (#47968).
  sharingRule: 'sharingRule',
  queue: 'queue',
  // A knowledge source's name and description (`knowledgeSources.<k>.label` /
  // `.description`), read in Setup's sync-state list, reported as
  // `i18n/missing-knowledgeSource` (#47437).
  knowledgeSource: 'knowledgeSource',
  // Doc-book spine copy (`books.<b>.label` / `.description`,
  // `books.<b>.groups.<key>.label`) — the title and section titles of a docs
  // sidebar, reported as `i18n/missing-book` (#26690).
  book: 'book',
  // A named import mapping's label (`mappings.<m>.label`) — the name the
  // import wizard offers it by, reported as `i18n/missing-mapping` (#34939).
  mapping: 'mapping',
  // A package's display name and description (`packages.<id>.name` /
  // `.description`) — what Setup's package list and Studio's package switcher
  // call it, reported as `i18n/missing-package` (#35513).
  package: 'package',
  metadataType: 'metadataForm',
  metadataFormSection: 'metadataForm',
  metadataFormField: 'metadataForm',
};

const SOURCE_NOUN: Record<CoverageIssue['source'], string> = {
  object: 'Object',
  field: 'Field',
  option: 'Option',
  section: 'Section',
  view: 'View',
  action: 'Action',
  globalAction: 'Global action',
  app: 'App',
  navigation: 'Navigation item',
  dashboard: 'Dashboard',
  widget: 'Widget',
  dataset: 'Dataset',
  report: 'Report',
  picklist: 'Picklist',
  page: 'Page',
  form: 'Form',
  flow: 'Flow',
  hook: 'Hook',
  position: 'Position',
  permission: 'Permission set',
  capability: 'Capability',
  sharingRule: 'Sharing rule',
  queue: 'Queue',
  knowledgeSource: 'Knowledge source',
  book: 'Book',
  mapping: 'Import mapping',
  package: 'Package',
  metadataForm: 'Metadata form',
};

/**
 * The same taxonomy, spelled as the plural surface noun a *reader* of
 * `os i18n check --help` needs — `SOURCE_NOUN` above is the singular subject of
 * a per-issue message ("Object \"account\" fields.name.label"), which is a
 * different sentence and cannot serve both.
 *
 * ⚠️ This is the SET, not a sample. `os i18n check --help` used to name five of
 * these kinds in a parenthetical, and a five-item sample of a fifteen-member
 * taxonomy does not read as an illustration — it reads as a scope statement, so
 * a reader who wanted app navigation or dashboard widgets checked concluded the
 * command did not cover them and went looking for a second tool that does not
 * exist. The capability was shipped and hidden by its own description.
 *
 * The `Record<CoverageIssue['source'], string>` type is what keeps that from
 * happening again: it is exhaustive by construction, so a new member of the
 * union is a **compile error** here until it is named, and naming it publishes
 * it in `--help` in the same edit. ⛔ Never widen this to a partial map or an
 * index signature — that restores exactly the drift this file measured.
 *
 * Kinds that fold together do so here too, because they fold in the *report*:
 * a filter-preset tab is reported as `view`, an action parameter as `action`,
 * and the three registry-driven metadata-form kinds as `metadataForm`.
 */
const SOURCE_SURFACE: Record<CoverageIssue['source'], string> = {
  object: 'objects',
  field: 'fields',
  option: 'options',
  section: 'sections',
  view: 'views',
  action: 'actions',
  globalAction: 'global actions',
  app: 'apps',
  navigation: 'navigation items',
  dashboard: 'dashboards',
  widget: 'widgets',
  dataset: 'datasets',
  report: 'reports',
  picklist: 'picklists',
  page: 'pages',
  form: 'forms',
  flow: 'flow screens, steps, approval steps, toasts and refusals',
  hook: 'hook refusals',
  position: 'positions',
  permission: 'permission sets',
  capability: 'capabilities',
  sharingRule: 'sharing rules',
  queue: 'queues',
  knowledgeSource: 'knowledge sources',
  book: 'doc books',
  mapping: 'import mappings',
  package: 'packages',
  metadataForm: 'metadata forms',
};

/**
 * Every source kind a {@link CoverageIssue} can carry, in declaration order.
 * Derived from {@link SOURCE_SURFACE}, never retyped.
 */
export const COVERAGE_SOURCE_KINDS = Object.keys(SOURCE_SURFACE) as ReadonlyArray<
  CoverageIssue['source']
>;

/**
 * The translatable surfaces this detector reports on, as one comma-separated
 * phrase — the text `os i18n check --help` shows.
 *
 * Derived from the taxonomy rather than retyped beside it: the command's
 * description and the kinds its report can emit are then one fact with one
 * source, and cannot drift apart the way they did.
 */
export const COVERAGE_SURFACE_PHRASE = COVERAGE_SOURCE_KINDS.map((kind) => SOURCE_SURFACE[kind]).join(', ');

/** Subject line for the "missing translation" message. */
function describeEntry(entry: ExpectedEntry, source: CoverageIssue['source']): string {
  const noun = SOURCE_NOUN[source];
  const owner = entry.objectName ?? entry.appName ?? entry.metadataType ?? entry.flowName;
  // Everything past the owning collection and its name reads as the attribute
  // path: `objects.account.fields.name.label` → `fields.name.label`.
  const attribute = entry.path.slice(2).join('.');
  return owner && attribute ? `${noun} "${owner}" ${attribute}` : `${noun} ${entry.path.join('.')}`;
}

/**
 * Every key a bundle *may* carry, paired with the text the metadata already
 * shows for it. Sourced from the extractor's walker so the gated surface and
 * the scaffolded surface can never disagree. Callers drop the keys that are
 * authored nowhere — see {@link computeI18nCoverage}.
 */
function collectExpectedKeys(config: any): ExpectedKey[] {
  return collectExpectedEntries(config).map((entry) => {
    const source = COVERAGE_SOURCE[entry.source];
    return {
      source,
      path: entry.path,
      ...(entry.fallbackPath ? { fallbackPath: entry.fallbackPath } : {}),
      displayKey: entry.path.join('.'),
      context: describeEntry(entry, source),
      inline: entry.inline,
      inlineLocales: entry.inlineLocales,
    };
  });
}

// ─── Lookup ────────────────────────────────────────────────────────────

/**
 * The text an inline locale map holds **for `locale` specifically** — or
 * `undefined`, which is this detector's word for "not translated here".
 *
 * ## Why this is narrower than the renderer's rule, deliberately
 *
 * `resolveI18nLabel` (and objectui's `pickLocalized`, which it is pinned to
 * limb for limb) answers a different question: *what should I put on screen
 * for this reader?* Its six limbs therefore end in three fallbacks — the
 * untagged `default` entry, the `en` entry, then any string in the map — so it
 * essentially never misses. Reading coverage off it would report every locale
 * as covered the moment a map exists, which is the mirror image of the bug
 * this function was added to fix: one answer standing for two opposite facts.
 *
 * So only the **tag-matching** limbs count as coverage: the entries whose
 * language subtag is the locale's (the exact tag, the bare language, a
 * region-qualified sibling). Which of them the reader sees is asked of
 * `resolveI18nLabel` itself, over the map cut down to those entries, so this
 * function keeps no copy of the resolver's limb order: `zh-CN` reads `zh-CN`,
 * else `zh`; `zh` reads `zh-CN`; `zh-TW` reads `zh-CN` when the map has no
 * Traditional entry, and `zh-TW` over `zh-CN` when it has both (the script
 * preference where the platform table splits a language). Same language,
 * other region: what the renderer really shows, and a translation into the
 * language asked for.
 *
 * The fallback limbs are excluded because falling back **is** what an
 * untranslated locale looks like: a `ja-JP` reader shown the `en` entry is
 * precisely the gap this gate exists to report, and `default` is the entry an
 * author writes for locales they did **not** translate.
 *
 * `i18n-label-resolver.ts` is the authority on the limb rule and on the case
 * asymmetry mirrored here (region case is irrelevant because limb 3 compares
 * language subtags only; language case is significant, because the reference
 * folds neither side). The describe block "coverage reads the map the way the
 * renderer does" in `test/i18n-inline-locale-map-coverage.test.ts` pins this
 * function against `resolveI18nLabel`: whenever this says "covered", the
 * renderer really shows that entry.
 *
 * Empty values do not count, matching {@link lookupKey}'s rule on the bundle
 * side — an empty translation is not a translation, whichever side it is
 * written on. They are judged AFTER the resolver has picked, not before: the
 * renderer shows an empty entry when it is the one its limbs reach, so a blank
 * `zh-TW` beside `zh-CN` leaves a `zh-Hant` reader looking at nothing, and a
 * blank exact `zh-CN` beside `zh` leaves a `zh-CN` reader the same. Dropping
 * empties first would let the other entry stand in and report that reader
 * covered (#31074).
 */
export function inlineLocaleText(
  map: Readonly<Record<string, string>> | undefined,
  locale: string,
): string | undefined {
  if (!map) return undefined;
  const tag = (locale || 'en').trim();
  const base = tag.split('-')[0];
  const sameLanguage: Record<string, string> = {};
  for (const key of Object.keys(map)) {
    const value = map[key];
    if (typeof value === 'string' && key.split('-')[0] === base) sameLanguage[key] = value;
  }
  if (Object.keys(sameLanguage).length === 0) return undefined;
  const shown = resolveI18nLabel(sameLanguage, tag);
  return shown !== undefined && shown.length > 0 ? shown : undefined;
}

/**
 * Any text the inline map holds at all — the test for "did the author write
 * something here", used only to decide whether the key is worth reporting on.
 *
 * ⛔ Not a coverage answer: see {@link inlineLocaleText} for that.
 */
function inlineLocaleAny(map: Readonly<Record<string, string>> | undefined): string | undefined {
  if (!map) return undefined;
  for (const value of Object.values(map)) {
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function lookupKey(data: TranslationData | undefined, path: string[]): string | undefined {
  let current: any = data;
  for (const segment of path) {
    if (!current || typeof current !== 'object') return undefined;
    current = current[segment];
  }
  return typeof current === 'string' && current.length > 0 ? current : undefined;
}

// ─── Public API ────────────────────────────────────────────────────────

/**
 * The stack's declared SOURCE locale — the language its inline metadata text
 * is written in: `i18n.sourceLocale`, else `i18n.defaultLocale`, else `'en'`.
 *
 * `defaultLocale` is the users' default language, and it stands in for the
 * source language only because most stacks author in the language their
 * users get. The one reading shared by `os lint`, `os i18n check` (through
 * {@link computeI18nCoverage}) and `os i18n extract`, so the three never
 * disagree about which locale the inline text satisfies; each command's
 * `--default-locale` flag still overrides it.
 */
export function resolveSourceLocale(i18n: unknown): string {
  const block = i18n !== null && typeof i18n === 'object'
    ? (i18n as { sourceLocale?: unknown; defaultLocale?: unknown })
    : undefined;
  for (const candidate of [block?.sourceLocale, block?.defaultLocale]) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return 'en';
}

/**
 * The users' default locale as a locale the tooling must GATE — the declared
 * `i18n.defaultLocale`, but only on a stack that also declares
 * `i18n.sourceLocale`; `undefined` otherwise.
 *
 * Without `sourceLocale` the users' default IS the source locale, and every
 * reader already puts the source locale first, so there is nothing to add —
 * which is what keeps a stack that declares no `sourceLocale` reading exactly
 * as before. With it, the two differ, and the users' default is the language
 * every user without a preference is served: it must stay gated (and, in
 * `os i18n extract`, scaffolded) even when `supportedLocales` omits it or no
 * bundle for it exists yet. Read through {@link withGatedDefaultLocale}.
 */
function resolveGatedDefaultLocale(i18n: unknown): string | undefined {
  if (i18n === null || typeof i18n !== 'object') return undefined;
  const block = i18n as { sourceLocale?: unknown; defaultLocale?: unknown };
  if (typeof block.sourceLocale !== 'string' || block.sourceLocale.length === 0) return undefined;
  return typeof block.defaultLocale === 'string' && block.defaultLocale.length > 0 ? block.defaultLocale : undefined;
}

/**
 * `locales` with the stack's gated users' default appended when it is missing
 * (see `resolveGatedDefaultLocale`): unchanged — the same array, `undefined`
 * included — on a stack that declares no `sourceLocale`. The one rule
 * {@link computeI18nCoverage} applies to the locales it gates and
 * `os i18n extract` to the locales it scaffolds, when no `--locales` list is
 * given; an explicit list is the caller's whole answer and never passes here.
 */
export function withGatedDefaultLocale<L extends string[] | undefined>(locales: L, i18n: unknown): L | string[] {
  const gated = resolveGatedDefaultLocale(i18n);
  if (gated === undefined || locales?.includes(gated)) return locales;
  return [...(locales ?? []), gated];
}

/**
 * Compute a coverage report for a normalized stack config.
 */
export function computeI18nCoverage(config: any, opts: CoverageOptions = {}): CoverageReport {
  // Source-locale selection, most specific first: an explicit caller override,
  // then the project's own `i18n` block, then 'en'. Reading the config matters
  // for a monolingual non-English project — forcing 'en' on a stack whose
  // source strings are Chinese would report a language it never claimed to
  // speak. Within the block `sourceLocale` (the language the inline text is
  // written in) outranks `defaultLocale` (the users' default): an
  // English-authored app defaulting its users to zh-CN must not have its
  // English inline text read as Chinese — that reported every key "missing"
  // in `en` and hid every real zh-CN gap. See `resolveSourceLocale`.
  const declared = config?.i18n;
  const declaredLocales: string[] = Array.isArray(declared?.supportedLocales)
    ? declared.supportedLocales.filter((l: unknown): l is string => typeof l === 'string' && l.length > 0)
    : [];
  const defaultLocale = opts.defaultLocale ?? resolveSourceLocale(declared);
  const bundles: TranslationBundle[] = Array.isArray(config?.translations) ? config.translations : [];
  const { merged, locales: discovered } = mergeTranslationBundles(bundles);

  // A project only owes translations for locales it opted into. `supportedLocales`
  // is that opt-in; without it the check falls back to the locales some bundle
  // already exists for. Declare neither — the monolingual case — and the only
  // active locale is the default one, which every inline label already satisfies,
  // so the gate reports nothing rather than inventing a translation debt.
  //
  // On a stack declaring `sourceLocale`, the users' `defaultLocale` is a
  // second locale the project opted into by declaring it, so the three arms
  // that read the config gate it too, whatever `supportedLocales` and the
  // bundles say: it is what every user without a preference is served. An
  // explicit `--locales` list is the caller's whole answer and is left alone.
  const withGatedDefault = (locales: string[]): string[] => withGatedDefaultLocale(locales, declared);
  let activeLocales: string[];
  if (opts.locales && opts.locales.length > 0) {
    activeLocales = Array.from(new Set<string>([defaultLocale, ...opts.locales]));
  } else if (declaredLocales.length > 0) {
    activeLocales = withGatedDefault(Array.from(new Set<string>([defaultLocale, ...declaredLocales, ...discovered])));
  } else if (discovered.length === 0) {
    activeLocales = withGatedDefault([defaultLocale]);
  } else {
    activeLocales = withGatedDefault(discovered.includes(defaultLocale) ? discovered : [defaultLocale, ...discovered]);
  }

  // A key is only worth translating if a source string is authored somewhere:
  // inline in the metadata, or in some bundle (a project may externalize a
  // string it never wrote inline — other locales still owe a translation for
  // it). A key authored in neither place has no text to translate at all; a
  // missing label is `required/label`'s finding, not an i18n gap.
  //
  // An inline LOCALE MAP is authored text too (#14749, maintainer ruling
  // 2026-09-03, Q2 = B1). It used to fail this test — the walker narrowed a
  // map to `undefined` on its way here, the same value an absent prop
  // produces — so a prop written out in four languages was dropped from the
  // expected set exactly as if nobody had written it, and a bundle entry for
  // one of its locales pulled it back in and then reported every OTHER locale
  // as missing. Both readings were the same defect: one diagnostic standing
  // for two opposite facts.
  const authoredInBundle = (path: string[]): boolean =>
    Object.values(merged).some((data) => lookupKey(data, path) !== undefined);
  const authored = collectExpectedKeys(config).filter(
    (key) =>
      key.inline !== undefined
      || inlineLocaleAny(key.inlineLocales) !== undefined
      || authoredInBundle(key.path)
      || (key.fallbackPath !== undefined && authoredInBundle(key.fallbackPath)),
  );

  // The platform baseline is dropped from the POPULATION, not from the issue
  // list, because this report's headline number is a percentage: an app that
  // has translated every string it owns reads 38.9% while 773 of its 1265
  // "expected" keys belong to `@objectstack/platform-objects`. `os lint` folds
  // the same family away one seam later (`foldCoverageIssues`, keyed on
  // `CoverageIssue['source']`) and can afford to, because it reports findings
  // and never a denominator.
  const platformMode = resolvePlatformMetadataForms(opts.platformMetadataForms, config);
  const expected =
    platformMode === 'included' ? authored : authored.filter((key) => key.source !== 'metadataForm');
  const excludedPlatformKeys = authored.length - expected.length;
  const issues: CoverageIssue[] = [];
  const stats: CoverageStats[] = [];

  for (const locale of activeLocales) {
    const data = merged[locale];
    let translated = 0;
    for (const key of expected) {
      // Three sources, most specific first.
      //
      // 1. The bundle entry for this locale.
      // 2. The inline locale map's entry FOR THIS LOCALE — tag-matched, never
      //    the renderer's fallback limbs (see `inlineLocaleText`). A locale
      //    the map carries is translated; one it does not is a gap, which is
      //    the whole of what the B1 ruling asks this gate to be able to say.
      // 3. The inline `label:` IS the default-locale text — the runtime
      //    resolver falls back to it (i18n-resolver `translateObject`), and
      //    `os i18n extract` seeds bundles from it. Demanding a default-locale
      //    bundle entry that merely restates it reports a gap that does not
      //    exist. A map satisfies the default locale on the same grounds and
      //    by the same reading: whatever it resolves to there IS the source
      //    text a reader of the default locale sees, so `inlineLocaleAny`
      //    stands in for `inline` when the author wrote a map instead of a
      //    string.
      // [ADR-0159 D8] 1b. The address the translator falls back to.
      const value = lookupKey(data, key.path)
        ?? (key.fallbackPath !== undefined ? lookupKey(data, key.fallbackPath) : undefined)
        ?? inlineLocaleText(key.inlineLocales, locale)
        ?? (locale === defaultLocale ? (key.inline ?? inlineLocaleAny(key.inlineLocales)) : undefined);
      if (value !== undefined) {
        translated += 1;
        continue;
      }
      const isError = locale === defaultLocale || opts.strict === true;
      issues.push({
        severity: isError ? 'error' : 'warning',
        locale,
        key: key.displayKey,
        source: key.source,
        message: `${key.context} missing translation for locale "${locale}"`,
      });
    }
    const missing = expected.length - translated;
    stats.push({
      locale,
      expected: expected.length,
      translated,
      missing,
      coveragePercent: expected.length === 0 ? 100 : Math.round((translated / expected.length) * 1000) / 10,
    });
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;

  return {
    locales: activeLocales,
    defaultLocale,
    stats,
    issues,
    totals: {
      expectedKeys: expected.length,
      issues: issues.length,
      errors,
      warnings,
    },
    platformMetadataForms: { mode: platformMode, excludedKeys: excludedPlatformKeys },
  };
}

/**
 * The translation gaps `os lint` reports as ONE summary instead of one issue
 * each: every missing key in a locale other than the source locale.
 *
 * Translation completeness belongs to `os i18n check` (maintainer ruling on
 * #38456, record 7378033089): a project that declares the eleven platform
 * locales and writes its labels in the source language alone is a normal
 * project, and listing every untranslated key in every other locale as a
 * default lint finding buries the findings an author can act on now. What stays
 * an issue is what is wrong today: a gap in the source locale itself (the text
 * the runtime falls back to), and a bundle that references metadata which does
 * not exist (`@objectstack/lint`'s translation-reference rules, which never pass
 * through this report). `--i18n-strict` keeps every gap an issue.
 */
export interface UntranslatedSummary {
  /** One row per non-source locale with at least one gap, in report order. */
  locales: Array<{ locale: string; missing: number }>;
  /** Sum of `locales[].missing`: (locale, key) pairs left out of `issues`. */
  missing: number;
}

/** Accumulates `issue` into `summary`, keeping the locales in first-seen order. */
export function addUntranslated(summary: UntranslatedSummary, issue: CoverageIssue): void {
  const row = summary.locales.find((r) => r.locale === issue.locale);
  if (row) row.missing += 1;
  else summary.locales.push({ locale: issue.locale, missing: 1 });
  summary.missing += 1;
}

/**
 * The console line for a non-empty summary, or `null` when nothing was left
 * out. Names the command that lists the keys, never the keys themselves.
 */
export function formatUntranslatedSummary(summary: UntranslatedSummary): string | null {
  const n = summary.locales.length;
  if (n === 0) return null;
  const locales = n === 1 ? `1 locale has` : `${n} locales have`;
  return `translations: ${locales} untranslated keys (${summary.missing} missing) — run \`os i18n check\` for the list`;
}
