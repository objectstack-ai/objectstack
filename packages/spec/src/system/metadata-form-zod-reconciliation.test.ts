// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * **Metadata form ↔ Zod reconciliation** (#3786).
 *
 * Every entry in {@link METADATA_FORM_REGISTRY} is a hand-written `defineMetadataForm`
 * layout that names keys of a Zod schema it never imports. That is the
 * hand-copied-list shape #3786 was filed about: two descriptions of one key set,
 * a comment asking the next author to keep them in step, and nothing that fails
 * when they don't. Four of the seventeen forms had already drifted when this
 * file was written, each silently:
 *
 * | form | drift | what an author saw |
 * |---|---|---|
 * | `object` | `capabilities` — no such key (`enable`) | the whole Capabilities section saved nothing |
 * | `object` | 16 keys `FieldSchema` never declared | PII / Encrypted / Indexed / … toggles saved nothing |
 * | `report` | `aria`, `performance` pruned by #3496 | two Advanced fields saved nothing |
 * | `hook`, `action` | `body.memoryMb` absent | the L2 memory cap was unauthorable |
 * | `page` | `interfaceConfig.sort` absent | a page's default sort was unauthorable |
 *
 * All of it failed the same way: **no error**. `FieldSchema` / `ObjectSchema` are
 * deliberately not `.strict()`, so a key the schema does not declare parses clean
 * and is stripped on the way to storage — the ADR-0104 failure class the
 * `field.zod.ts` prune tombstone already names in prose.
 *
 * ## The two directions are not symmetric
 *
 * - **form-only** (the form offers a key the Zod does not accept) is *always* a
 *   defect. There is no design under which an author should be shown a control
 *   whose value is discarded. Not ledgerable.
 * - **zod-only** (the Zod accepts a key the form does not offer) is sometimes
 *   deliberate: a deprecated key kept out of new authoring, or a curated
 *   quick-add subset that defers to a fuller editor. Ledgerable — with a reason,
 *   checked below for non-vacuity and for still resolving on both sides, the
 *   #4045 / #4040 ledger discipline.
 *
 * ## "Accepts" is not "is in the shape" (#5280)
 *
 * The original predicate for the form-only direction was `key ∈ shape`. That was
 * the same question as "the author may write this key" right up until
 * `retiredKey()` (`shared/retired-key.ts`) existed — and then it stopped being.
 * A tombstone **deliberately keeps the key in the walked shape** (the retirement
 * kit's liveness ledger says so in as many words: the row stays *because* the
 * key stays), while typing it `z.never().optional()`. So a tombstoned key reads
 * as "the Zod accepts it" to `key ∈ shape`, and this gate stayed green over
 * eight `app` form controls whose every value was **hard-rejected** on save.
 *
 * That is the louder of the two failure modes, and it arrives earlier: an
 * undeclared key is silently stripped (or, on a `.strict()` schema, rejected as
 * unknown), whereas a tombstoned key fails the parse outright with the removal
 * prescription — a 422 the author should never have been able to provoke,
 * because the control should not have been on screen. Both are asserted below,
 * separately, so a failure names which one it is.
 *
 * The detector judges the **schema node** (`z.never()` under the optional
 * wrapper), never the key's name — the zod-side twin of `isRetired()` in
 * `scripts/build-schemas.ts`, which asks the same question of the emitted JSON
 * Schema (`{ "not": {} }`, Zod's rendering of `z.never()`).
 *
 * ## The walk is recursive (#14327)
 *
 * `nestedLists` once collected a hand-written list only for a **top-level**
 * entry carrying `fields`, so a repeater or composite nested inside another
 * nested list — the object designer's per-field `options` / roll-up lists and
 * its four `lifecycle.*` blocks — was outside the population entirely, not
 * reconciled loosely. That is how the options repeater offered an `icon` input
 * `SelectOptionSchema` refuses, through three hand-retirements of the same
 * offer-vs-door class, with this gate green throughout. The walk now descends
 * `entry.fields[*].fields` at every depth, keys each list by its dotted path,
 * and resolves the sub-schema by walking `subSchemaOf` down the same path
 * (unions looked through, arrays and records peeled). The ledger vocabulary is
 * unchanged — a `subset` / `omit` entry simply carries a dotted `path` — and
 * the walk is pinned at the bottom against a synthetic fixture, so a gate that
 * reaches nothing at depth two cannot report green.
 *
 * ## The coordinates include the root, and the overlay is not surface
 *
 * Two instruments the top-level direction (#19188) needs:
 *
 * - **The ledger had no top-level coordinate.** Every `path` was a
 *   `nestedLists` path, so a deliberate omission at the *top* level could not
 *   be recorded at all — the resolve test looks a coordinate up in
 *   `nestedLists(form)`, which yields only nested paths, and
 *   `subSchemaAt(root, '')` walks one empty segment because `''.split('.')` is
 *   `['']` and not `[]`. `ROOT_PATH` is that missing coordinate and
 *   `resolveCoordinate` is the single place that knows both spellings.
 * - **The ADR-0010 provenance/lock overlay is not authoring surface.** 132 of
 *   the 274 top-level keys no form offered when the skip was written were that
 *   overlay — 119 of them the seven `_`-prefixed envelope keys on all 17 forms,
 *   plus `protection` on 13 — so a top-level zod-only direction without a skip
 *   would have been half overlay noise, and 132 ledger rows for one overlay
 *   with one reason is the wrong shape.
 *   `FRAMEWORK_FIELDS` skips it, mirroring the liveness gate, which grades the
 *   same set auto-live (`FRAMEWORK_FIELDS` in `scripts/liveness/`).
 *
 * The skip is kept off every nested coordinate, where a leg asserts over a
 * sub-schema that really does carry the overlay.
 *
 * ## The top-level zod-only direction is wired (#19188, #19333)
 *
 * The per-type top level used to assert only form-only and retired, so "the
 * schema declares this key and no form row offers it" had no reader there.
 * Now it does: on every object-rooted type, a key the author may write at the
 * top level is either offered by the form or excused by a root ledger row that
 * carries its reason, and any other key fails the gate by name. The overlay
 * and tombstones need no row, for the reasons above. `view` is the one type
 * outside the direction, recorded by name with its reason in
 * `TOP_LEVEL_DEFERRED`: its root is a union, and it is reconciled per arm once
 * an arm form exists (the #19330 ruling, letter A).
 *
 * @see control-flow-form-zod-ledger.test.ts — same pattern for the flow designer
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { resolveMetadataFormLabels } from './i18n-resolver';
import { METADATA_FORM_REGISTRY } from './metadata-form-registry';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { getMetadataTypeSchema } from '../kernel/metadata-type-schemas';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { retiredKey } from '../shared/retired-key';
import { FormSelectOptionSchema } from '../ui/view.zod';
import { TranslationDataSchema } from './translation.zod';

// ────────────────────────────────────────────────────────────────────────────
// Coordinates — what a ledger `path` may say, including the one the dotted
// algebra has no spelling for.
// ────────────────────────────────────────────────────────────────────────────

/**
 * The ledger coordinate for a form's **top level**.
 *
 * Every other coordinate is a dotted path produced by `nestedLists`
 * (`fields`, `fields.options`, `lifecycle.ttl`). The top level is the
 * zero-segment path, and the dotted algebra has no zero-segment element, so it
 * needs a coordinate of its own. Why a sentinel and not `''`:
 *
 * - `''` is **falsy**, and `path ? … : …` is the load-bearing spelling in this
 *   very file (`nestedLists`' own `prefix` test). Any reader written that way
 *   reads the root coordinate as "no path given" — the one confusion a
 *   coordinate must not have.
 * - A `path` a future author leaves unfilled then cannot masquerade as a
 *   deliberate root row: `''` is not this sentinel, so an empty one fails the
 *   resolve test loudly instead of quietly excusing a top-level key.
 * - Parentheses cannot occur in a form's `field:` name, so the sentinel cannot
 *   collide with a real dotted path — asserted over the live registry below,
 *   rather than assumed.
 * - It reads unambiguously in a failure label: `object.(root).apiMethods`, not
 *   `object..apiMethods`.
 */
const ROOT_PATH = '(root)';

/**
 * The ADR-0010 provenance/lock overlay: system-stamped onto a metadata item by
 * the loader, never authored in a form. The liveness gate grades exactly this
 * set auto-live (`FRAMEWORK_FIELDS`, `scripts/liveness/check-liveness.mts`);
 * this is the reconciliation gate's equivalent, and it exists because the
 * overlay was 132 of the 274 top-level keys the forms did not offer when it
 * was written.
 *
 * **Derived, not hand-copied.** The seven `_`-prefixed keys ARE
 * `MetadataProtectionFields` — the one raw shape every metadata schema spreads
 * — so a key added to or dropped from the envelope moves this set in the same
 * commit. A second copy of the liveness gate's eight names would have been the
 * hand-copied-list shape this whole file exists to abolish, and that `const`
 * is module-local to a `.mts` script, so there is nothing to import from it
 * anyway: the shape is the better source for both.
 *
 * `protection` is the one name written out. It is the author-facing block the
 * loader translates INTO that envelope (`applyProtection`,
 * `shared/protection.zod.ts`), spliced under that name by each schema rather
 * than carried in a shape of its own — so it is pinned below against what it
 * resolves to on every live type that declares it, and the name stays a
 * measured claim.
 */
const FRAMEWORK_FIELDS: ReadonlySet<string> = new Set<string>([
  ...Object.keys(MetadataProtectionFields),
  'protection',
]);

/** Is `key` part of that overlay — i.e. not authoring surface at all? */
const isFrameworkField = (key: string): boolean => FRAMEWORK_FIELDS.has(key);

// ────────────────────────────────────────────────────────────────────────────
// Ledger — deliberate zod-only omissions. `omit` names one key; `subset`
// declares a whole nested list as a curated subset (coverage unenforced there,
// the form-only direction still is). `path` is a `nestedLists` path or
// {@link ROOT_PATH}.
// ────────────────────────────────────────────────────────────────────────────

type OmitEntry = { kind: 'omit'; type: string; path: string; key: string; why: string };
type SubsetEntry = { kind: 'subset'; type: string; path: string; why: string };

const LEDGER: ReadonlyArray<OmitEntry | SubsetEntry> = [
  {
    kind: 'omit',
    type: 'page',
    path: 'interfaceConfig',
    key: 'sourceView',
    why: '@deprecated legacy named-view inheritance, honored at runtime as a fallback but deliberately not offered to new authors — a page defines columns/sort/filterBy directly (ADR-0047 revised)',
  },
  {
    kind: 'omit',
    type: 'page',
    path: 'interfaceConfig.userActions',
    key: 'refresh',
    why: 'a list page does not hand it to its toolbar (`InterfaceListPage` relays eight switches, not this one), so a row would be a switch that does nothing; the view form offers it, where the toolbar reads it',
  },
  {
    kind: 'omit',
    type: 'page',
    path: 'interfaceConfig.userActions',
    key: 'addRecordForm',
    why: 'a list page does not hand it to its toolbar, so a row would be a switch that does nothing; how a page adds a record is `interfaceConfig.addRecord`',
  },
  {
    kind: 'omit',
    type: 'page',
    path: 'interfaceConfig.userActions',
    key: 'buttons',
    why: 'a list page does not hand it to its toolbar, so a row would do nothing; the buttons of a page are `interfaceConfig.buttons`, which has its own row',
  },
  {
    kind: 'omit',
    type: 'view',
    path: 'userActions',
    key: 'buttons',
    why: 'nothing reads it (`liveness/view.json`, the note on `userActions`), so a row here would name a button the toolbar never draws',
  },
  {
    kind: 'omit',
    type: 'view',
    path: 'data',
    key: 'schemaId',
    why: 'belongs to the `schema` source, which names the metadata a FORM view edits; this form edits list views, which read an object or a fixed list',
  },
  {
    kind: 'omit',
    type: 'view',
    path: 'data',
    key: 'schema',
    why: 'the inline half of the `schema` source, for form views only, like `schemaId`',
  },
  {
    kind: 'omit',
    type: 'view',
    path: 'timeline',
    key: 'scale',
    why: 'a list view draws its timeline as a list of entries by date (`ObjectTimeline`, vertical), which has no scale; only a timeline with authored rows reads it, so a row here would be a choice that does nothing',
  },
  // #30267 — `view.metadata-form.ts` now spells out `userFilters`' children. This walk
  // resolves the block through the view union to the page-shaped
  // `UserFiltersSchema`; the list arm the view form lays out takes
  // `ObjectUserFiltersSchema`, which omits these three page-only keys and
  // refuses them on an object view.
  ...(['tabs', 'showAllRecords', 'allowAddTab'] as const).map((key): OmitEntry => ({
    kind: 'omit',
    type: 'view',
    path: 'userFilters',
    key,
    why: "page-only — a list view's `userFilters` is `ObjectUserFiltersSchema`, which omits this key and refuses it on an object view (named presets on an object view are `listViews` entries); the view form lays out that list arm, so a control here would offer a value the save rejects",
  })),
  {
    kind: 'omit',
    type: 'object',
    path: 'enable',
    key: 'apiMethods',
    why: 'the Capabilities block is a toggle grid; apiMethods is a method whitelist (array of ApiMethod) that needs its own control, and is authored on the object body rather than as a switch',
  },
  {
    kind: 'omit',
    type: 'object',
    path: 'enable',
    key: 'aiReadable',
    why: "the read-only AI exposure of a system object (ruling A on the read half of #32442): the parse refuses it on any object whose name does not start with sys_, and the Studio object editor authors business objects, so a toggle there would offer a value every save of that object refuses. Its writers are system objects declared in code (sys_approval_request first, the server half's)",
  },
  {
    kind: 'subset',
    type: 'object',
    path: 'fields',
    why: "the object editor's inline column grid is a QUICK-ADD surface covering the common authoring keys; the full per-field editor is `field.metadata-form.ts` (registered as the `field` metadata type), which is where the long tail of FieldSchema is authored",
  },
  // ── Depth two (#14327): the lists nested inside the `fields` quick-add row ──
  {
    kind: 'subset',
    type: 'object',
    path: 'fields.options',
    why: "one row of the `fields` quick-add grid (the subset entry above), so the same design applies one level down: an option is captured as label / value / color / description, and the long tail — `default`, the per-option `visibleWhen` CEL predicate — is authored in the full per-field editor (`field.metadata-form.ts`), whose `options` repeater is schema-derived and so offers every SelectOptionSchema key",
  },
  {
    kind: 'subset',
    type: 'object',
    path: 'fields.summaryOperations',
    why: "one row of the `fields` quick-add grid (the subset entry above): the roll-up is captured as object / field / function; `relationshipField` (auto-detected unless the child references this object twice) and the `filter` FilterCondition are authored in the full per-field editor (`field.metadata-form.ts`), whose own `summaryOperations` composite offers both with their dedicated widgets (`ref:object`, `filter-condition`)",
  },
  // ── Depth two (#14327): the lifecycle policy blocks ──
  {
    kind: 'omit',
    type: 'object',
    path: 'lifecycle.retention',
    key: 'onlyWhen',
    why: "a per-field row-filter map ({ field: value | { $in: [...] } | { $null: bool } }) with no scalar rendering among the block's text inputs; every writer of it today is a platform system object declared in code — sys_job_queue, sys_automation_run, the storage service's system_file / system_upload_session — where the interleaved live-vs-terminal rows it exists for live. A Studio-authored object gets the plain age window; offering the filter needs a structured control, a form-face addition rather than a reconciliation",
  },
  {
    kind: 'omit',
    type: 'object',
    path: 'lifecycle.ttl',
    key: 'onlyWhen',
    why: "the mirror of `retention.onlyWhen` — one shape by design (`lifecycleOnlyWhenSchema`, object.zod.ts) — with the same boundary: a row-filter map with no scalar rendering among the ttl block's text inputs, and its one writer today is the code-declared sys_session object (`revoked_at: { $null: true }`). Offering it needs a structured control, a form-face addition rather than a reconciliation",
  },
  {
    kind: 'omit',
    type: 'object',
    path: 'lifecycle',
    key: 'seal',
    why: "ADR-0154 D10's tamper-evidence opt-in for an `audit`-class compliance ledger, written today only by platform objects declared in code (the first default, sys_audit_log's, lands with the expiry amendments, ADR-0154 P4), and nothing checks a seal before `os audit verify` (P2). Revisited in P2, or by the card that offers it: offering it needs a picker of the object's own declared fields for `valueFields`, a form-face addition rather than a reconciliation",
  },
  // ── The `fieldGroups` repeater (ruling record 5861442317, #19332) ──
  //
  // The three `[DEPRECATED → collapse]` aliases of a field group, the
  // `page.interfaceConfig.sourceView` precedent at the top of this ledger one
  // list down. The parse still accepts each and derives `collapse` from it
  // when `collapse` is absent (`normalizeSemanticRoleAliases`, object.zod.ts),
  // so a stored entry that carries one keeps its meaning. The repeater offers
  // the canonical `collapse` select instead, and a set `collapse` outranks
  // every alias, at parse and in `deriveFieldGroupLayout` alike.
  {
    kind: 'omit',
    type: 'object',
    path: 'fieldGroups',
    key: 'defaultExpanded',
    why: "`[DEPRECATED → collapse]` alias (ADR-0085), deliberately not offered to new authors (ruling record 5861442317): the parse maps it onto `collapse` only when `collapse` is absent (`true` → 'expanded', `false` → 'collapsed'), this repeater offers the canonical `collapse` select, and a second control beside it would teach the retired spelling",
  },
  {
    kind: 'omit',
    type: 'object',
    path: 'fieldGroups',
    key: 'collapsible',
    why: "`[DEPRECATED → collapse]` UI-dialect alias (ADR-0085), one half of the `collapsible` / `collapsed` pair, deliberately not offered to new authors (ruling record 5861442317): the parse maps the pair onto `collapse` only when `collapse` is absent, this repeater offers the canonical `collapse` select, and the pair can spell the contradictions the enum replaced",
  },
  {
    kind: 'omit',
    type: 'object',
    path: 'fieldGroups',
    key: 'collapsed',
    why: "`[DEPRECATED → collapse]` UI-dialect alias (ADR-0085), the other half of the `collapsible` / `collapsed` pair, deliberately not offered to new authors (ruling record 5861442317): the parse maps it onto `collapse` only when `collapse` is absent (`true` → 'collapsed' on its own), and this repeater offers the canonical `collapse` select",
  },
  // ── The placing group's `formColumns` repeater (ruling record 5861442317, #19332, #41414) ──
  //
  // The `object.fields` subset precedent at the top of this ledger: a curated
  // repeater over five of `InlineGridColumnSchema`'s twenty-two keys. Unlike
  // `object.fields` there is no fuller editor to defer to, so the long tail is
  // authored in source, and the reason says why that is the right place for
  // each group of keys left out. The field form offered the same repeater as
  // a relationship field's `inlineColumns` until 19.1.0, when the list moved
  // to the field group that places the child (#41414).
  {
    kind: 'subset',
    type: 'object',
    path: 'fieldGroups.formColumns',
    why: "a curated inline-grid column (ruling record 5861442317): `name` plus the four keys that apply to a column of any type (`label`, `width`, `defaultHidden`, `visibleWhen`). An entry naming only a field is the shape the key's own describe recommends, because objectui's `hydrateColumns` completes it from the child field, so the rest is authored in source: `type`, since declaring it opts the column out of that hydration; the keys that apply to one cell type only (`options`, `reference`, `displayField`, `idField`, `autofill`, `multiple`, `accept`, `max`, `prefix`, `step`, `scale`, `computed`, `expr`), since a column takes its type from the child field at render and a sub-row here cannot be gated on it, so each would be offered on every column; and `required` / `readonlyWhen` / `requiredWhen`, which hydration copies from the child field, where the rule the server enforces lives",
  },
  // ── The root coordinate (#19333): top-level keys no form may offer ──
  //
  // Three reasons, each read off the key's own `describe()` or its liveness
  // verdict (`packages/spec/liveness/TYPE.json`) rather than decided here:
  // platform-written state, a deprecated or legacy alias, and a key declared
  // but not enforced yet. A fourth reason covers far more keys and has no row
  // at all: the ADR-0010 provenance/lock overlay, whose one reason is
  // `FRAMEWORK_FIELDS` above — a root row naming one of its keys is refused by
  // the resolve test below. A fifth, a renderer-owned vocabulary, is read off
  // the key's `describe()` and the forms together; its admission test heads
  // its group below. Three more were ruled rather than read (ruling record
  // 5861442317, #19332): authored through its own editor, code-declared
  // platform configuration, and no registered widget spells this union. Each
  // holds exactly the keys that ruling put in it, plus any key a later ruling
  // of its own added (`field.picklist`, record 5995552118), and the test at the
  // end of this file also reads what this package can read of each.
  //
  // `view` rows are here although `view` is outside the top-level direction
  // until its per-arm forms exist: each reason holds on every arm, so none of
  // these rows can excuse a key a future arm form ought to offer. Seven other
  // `view` keys carry no row; the block at the end of this ledger records
  // what was measured for each of them, and why none gets a row.
  //
  // The not-enforced-yet rows hold only while the verdict does. Once a key is
  // enforced its row is stale: delete it and decide the offer then — that
  // decision belongs to the enforcement, not to this gate.

  // A boolean whose UNSET state is the meaning, and no default to show it.
  {
    kind: 'omit',
    type: 'skill',
    path: ROOT_PATH,
    key: 'mcpPrompt',
    why: "unset means offered as an MCP prompt and only `false` withholds the skill, so the key's meaning lives in its absence, and it deliberately has no schema default (an undeclared skill parses byte-identical). The form's boolean control is a switch that draws unset as off, so every offered skill would read as withheld; a select writes its option value as a string, which this boolean key refuses. Authored in source or through the metadata API, where the describe text says what `false` does",
  },

  // A true-only flag: the form's boolean control would write the value the schema refuses.
  {
    kind: 'omit',
    type: 'tool',
    path: ROOT_PATH,
    key: 'requiresConfirmation',
    why: "a tool record's own confirmation flag takes `true` alone: it only tightens (ADR-0109 amendment, 'Not decided by this amendment' point 5), so the schema refuses `false` rather than parse a value that lowers nothing. The form's boolean control is a switch that writes `false` when it is turned off, so a record switched on and then off would be refused at save. Authored in source or through the metadata API, where the describe text says what `true` does",
  },

  // cloud#5023 slice 1: controls withdrawn from the agent form, keys still declared.
  // (`access` / `permissions` were withdrawn with it; their keys are retired now,
  // #40906, and a retired key is excused automatically.)
  ...([
    ['surface', "the agent form no longer offers the product-surface pick (cloud#5023 slice 1, the card's item 3): an administrator's agent takes the schema default 'ask'. The key stays declared and authorable in source or through the metadata API"],
  ] as const).map(([key, why]): OmitEntry => ({ kind: 'omit', type: 'agent', path: ROOT_PATH, key, why })),

  // [#13718, #45611] The keys of a bundled `handler`: they exist in source only.
  ...([
    ['hook', 'capabilities'],
    ['action', 'handler'],
    ['action', 'capabilities'],
    ['action', 'timeoutMs'],
    ['hook', 'memoryMb'],
    ['action', 'memoryMb'],
    ['job', 'capabilities'],
    ['job', 'memoryMb'],
  ] as const).map(([type, key]): OmitEntry => ({
    kind: 'omit',
    type,
    path: ROOT_PATH,
    key,
    why: 'authored in source beside (or as) a `handler` function, which a form cannot hold: the build moves it into `body`, whose own control the form offers, so no stored row and no artifact carries the key, and the parse refuses it without the function',
  })),

  // [#47065] The author's note that a handler was checked for a hidden field.
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'handlerReads',
    why: 'answers a build warning (`security-action-handler-reads-hidden-field`) that saving an action does not raise, so Studio has nothing an author would settle with it. It is written in source, where `os lint` and `os build` report the warning; a save keeps the key an action already carries',
  },

  // Platform-written, never authored.
  {
    kind: 'omit',
    type: 'app',
    path: ROOT_PATH,
    key: '_unpublished',
    why: "platform-written, never authored — the schema's own words: `Machine-managed publish gate (ADR-0045 §3) … Written by AI materialization, cleared by publish-drafts. Never authored`. The `_` prefix is the tooling-stamped channel ADR-0010's envelope also uses, but the key is not in that envelope (`MetadataProtectionFields`), so the overlay skip does not reach it and this row does. A control would let an author publish or re-gate an app by hand",
  },
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'system',
    why: "platform-written, never authored — the schema calls it the `Auto-injected system/audit field` marker, kept apart from `author-declared business fields`, and every writer is platform code (the injected-column provenance table, the search companion, audit-field governance). The record validator reads it on the write path and skips its required and multi-value checks for a flagged column, so a control would let an author claim a false provenance that silently switches those checks off",
  },
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'requires',
    why: "platform-written, never authored — the schema's own words: `derived from the source at save — omit it`. The key exists only on an `html` / `jsx` page, where, on a server with the deployment's SDUI manifest, the save door stamps the compiled list and refuses a written list that disagrees (`page-requires-disagrees-with-source`); on every other kind the parse refuses it; and the Studio page editor drops the key on every save. A control would invite the list the describe tells every author to omit",
  },
  // #22158 — the print declaration (ruling B′ on #8346) lands spec-first:
  // `planned` in the liveness ledger, read by no renderer until card ② (the
  // console's print rendering), which is also where the ruling puts its
  // authoring UI — "Studio's page designer is the designer, the print
  // declaration is a few fields on it". Offering the keys in this form before
  // anything applies them would be the UI half of declared-not-enforced.
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'print',
    why: "planned, not yet rendered — the print declaration's keys (paper, margins, running header and footer, page numbers, page-break hints) are validated at parse and its printable block subset is enforced at the authoring doors, but no renderer applies them until the console's print rendering lands, and the ruling places the authoring UI in the Studio page designer with it. A form control offered today would let an author set a layout nothing prints",
  },
  // #24265 — an app page's row binding lands spec-first the same way:
  // `planned` in the liveness ledger, read by no renderer until the console
  // mounts it at the page root.
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'record',
    why: "planned, not yet rendered — the binding's one-row query is validated at parse and refused on every page that is not `type: 'app'`, but no renderer mounts it as the page's `record` until the console's page-root binding lands. A form control offered today would let an author bind a row no predicate can read yet",
  },
  // #28979 — a record page's app scope landed spec-first the same way and is
  // `live` since the console's page assignment reads the route's app. The
  // form offer was decided with the enforcement: not offered yet, for the
  // reason below.
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'apps',
    why: "live, not offered in this form — the console opens the scoped page inside each app the list names (the page assignment reads the route's app), but no registered form widget spells a list of app names: there is no app picker, and a free-text list would let an author type a package id or a label where an app name is required, which the parse refuses only after the fact. Authored in source or the page JSON until an app-name picker exists",
  },
  // #32955 — an object's schema-read delegate is `live` (the object-schema
  // posture asks it), and deliberately never offered: each declaration is a
  // recorded exception to ruling record 6787890900 (ADR-0106, "Exception
  // (2026-11-13)"), and the service it names exists only in code.
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'schemaReadDelegate',
    why: "live, reserved to code — the key names a kernel service whose `authorizeSchemaRead` serves this object's definition to callers the object read check refuses, and ADR-0106 makes every declaration a further exception to ruling record 6787890900 that is recorded in the ADR and reviewed before it ships. The service exists only where a plugin registers it, so the declaration belongs in that plugin's own object source beside the service (as `sys_approval_request` and `sys_approval_action` declare `approvals`). A form control would hand every author a declaration the ADR reserves, and one naming a service the deployment lacks leaves the object absent anyway",
  },
  // #28022 — an app's per-audience landing list lands spec-first the same way:
  // `planned` in the liveness ledger, read by no console until the landing
  // redirect card. Offering it in the app form first would be the UI half of
  // declared-not-enforced.
  {
    kind: 'omit',
    type: 'app',
    path: ROOT_PATH,
    key: 'landing',
    why: "planned, not yet rendered — each entry's `item` is refused at parse unless it names an openable entry of the app's own navigation, and its audience predicate is shape-checked, but no console opens an app on it until the landing redirect lands. A form control offered today would let an author set a landing nobody is sent to",
  },
  // #41504 — the repeater's row inputs leave a navigation row's `dataSource`
  // out on purpose. Its reader is in (the console's navigation gates, #39904
  // flipped the ledger row `live`); what is left is the nested binding form.
  {
    kind: 'omit',
    type: 'app',
    path: 'navigation',
    key: 'dataSource',
    why: "not offered by this reconciliation: the reader is in — the console's navigation gates read a navigation item's `dataSource` and bind the value its `path` selects as `data` for the entry's `visible` — but the binding is a nested object (`provider`, `read.url`, `read.method`, `path`), and its form would draw those inputs under every row of the repeater, so offering it is a form-face addition rather than a reconciliation of a scalar key. A stored value is kept by the row as it is",
  },
  // #41739 — an area's navigation rows share the app's row inputs, so the
  // same key is left out there for the same reason.
  {
    kind: 'omit',
    type: 'app',
    path: 'areas.navigation',
    key: 'dataSource',
    why: "not offered by this reconciliation: an area's navigation items are the same item union as the app's own list and share its row inputs, so their `dataSource` is left out for the same reason — the reader is in, but the binding is a nested object whose form would draw its inputs under every row, a form-face addition rather than a reconciliation of a scalar key",
  },
  // #22228 — a field's cell formatting rules land spec-first the same way:
  // `planned` in the liveness ledger, read by no renderer until objectui's cell
  // card. Offering the key in the field form first would be the UI half of
  // declared-not-enforced.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'conditionalFormatting',
    why: "planned, not yet rendered — a field's cell formatting rules (`[{ condition, style }]`, the list view's own rule element) are validated at parse and their CEL is judged at the authoring doors (it parses, it reads only `value` and `record`), but no renderer styles a cell from them until objectui's cell renderers read them, after the spec publishes. A form control offered today would let an author set a style nothing paints",
  },
  // [ADR-0158 U4, U5; Open item 8] A quantity's unit declaration is read at
  // write from the day it ships (the engine's unit membership check), but the
  // designer's control for it is the unit picker's card (#35490), which owns
  // the Setup face and its locale strings. Until then the key is authored in
  // the package source, as `homeAmount` was.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'unitConfig',
    why: "authored in the package source until the unit picker's card offers it — the declaration is validated at parse (a `fixed` unit is one standard code, a `record` pointer names a `text` sibling, a `code` marker sits on a `text` field) and read at every write by the engine's unit membership check, but the field designer's control, the unit picker and their labels ship with the display card. A control offered before it would ask an author for a unit code with no picker and no list of the organization's units",
  },
  // cloud#3652 ruling D3 — a field's rename declaration lands spec-first the
  // same way: `planned` in the liveness ledger, read by no upgrade until the
  // rename execution card. Offering the key in the field form first would be
  // the UI half of declared-not-enforced.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'renamedFrom',
    why: "planned, not yet read — the earlier keys of a field are validated at parse (each a field key, once, never the field's own key, a key another field still declares, or an old key another field also claims), but no package upgrade carries a column on them until the rename execution lands. It is a package author's declaration about the field's history, written in the package source beside the rename itself; a form control offered today would let an author declare a rename no upgrade performs",
  },
  // #32983 (ruling A1) — a position's earlier names are the package author's
  // declaration about the position's history, the field `renamedFrom` above's
  // sibling, and like it are written in the package source, not in Setup.
  {
    kind: 'omit',
    type: 'position',
    path: ROOT_PATH,
    key: 'renamedFrom',
    why: "a package author's declaration, not a Setup setting — the earlier names of a position are validated at parse (each a position name, once, never the position's own name, a name another position still declares, or an old name another position also claims) and read by the boot holder carry, which moves every holder of an old name to this position in every organization. It belongs in the package source beside the rename itself; a form control would let an administrator point a position at another name's holders from Setup",
  },
  // [ADR-0144 D5] A record-mode amount's home-currency projection lands
  // spec-first the same way: declared and judged at parse, written by nothing
  // until the engine's write-time projection lands in the same release (D9).
  {
    kind: 'omit',
    type: 'field',
    path: 'currencyConfig',
    key: 'homeAmount',
    why: "planned, not yet written — the `{ field, rateDate, rateField }` pointers are validated at parse (all three required, each judged against the object's field map), but no engine converts the amount or stores the home amount and the rate until the write-time home-currency projection lands, which ADR-0144 D9 releases with this key. A form control offered today would let an author declare a home amount nothing writes",
  },
  // #48129 (record 8296609929) — read by the server from the day it ships. The
  // designer's control and its words come with the Console half, where the
  // amount input reads the key too.
  {
    kind: 'omit',
    type: 'field',
    path: 'currencyConfig',
    key: 'maxDecimals',
    why: "authored in the package source until the Console reads it: the server refuses an amount with more decimals than its currency from the day the key ships, but the amount input still judges every field the same way, so a control offered today would let an author choose `any` and meet an input that does not follow it",
  },
  // #27946 — an action's pressed-state predicate lands spec-first the same
  // way: `planned` in the liveness ledger, drawn by no action surface until
  // the console card that draws `aria-pressed` on the header buttons.
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'pressed',
    why: "planned, not yet rendered — the reader's pressed-state predicate is validated at parse (CEL only, no boolean literal) and judged at the authoring doors in the `record` scope, but no action surface draws the pressed face until the console's header buttons read it. A form control offered today would let an author write a predicate nothing shows",
  },
  // #39182 — the notices an action's confirm and param dialogs draw land
  // spec-first the same way: `planned` in the liveness ledger, drawn by
  // neither dialog until the console half of #39045 reads the key. The
  // console change that flips the ledger row deletes this row and offers the
  // key in `action.metadata-form.ts`.
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'notices',
    why: "planned, not yet rendered — each notice's `record:alert` vocabulary is validated at parse (a closed severity, a plain title or body, a condition in the action's own shape, only on an action that opens a confirm or param dialog), translated by `translateAction` and its condition checked at the authoring doors, but neither dialog draws a notice until the console reads it. A form control offered today would let an author write a notice nothing shows",
  },
  // #31840 — an action's preflight read lands spec-first the same way:
  // `planned` in the liveness ledger, sent by no param dialog until the console
  // card (#31808) draws the panel and applies the seeds.
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'preflight',
    why: "planned, not yet read — the same-origin `GET`, its closed hole set and its answer-to-param seeds are validated at parse (each hole and seed judged against the action's declared params), but no param dialog sends the read, shows the answer or fills a param until the console's param dialog reads it. A form control offered today would let an author declare a read nothing sends",
  },
  // A param's own picker filters: live, written in code today.
  {
    kind: 'omit',
    type: 'action',
    path: 'params',
    key: 'lookupFilters',
    why: "a list of { field, operator, value } rules whose value may be a { $record } path into the row the dialog opens on, an attachedOnRead leaf included — no scalar rendering among the params row's columns, each of which is a translated label the form's i18n catalog carries. Its writers today are platform objects declared in code (the approval request's Reassign param, the user's Set manager param); offering it in Studio needs a structured filter control on the row, a form-face addition rather than a reconciliation",
  },

  // #27945 — a lookup's pick autofill lands spec-first the same way: `planned`
  // in the liveness ledger, read by no form or grid until the ui card's lookup
  // widget writes the declared targets on pick.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'lookupAutofill',
    why: "planned, not yet read — a lookup's pick autofill pairs (`[{ target, source, overwrite? }]`) are validated at parse (a single-value relationship; each target a writable field of the same object, named once) and their sources at `os validate` / `os build`, but no form or grid fills a field from them until the ui card's lookup widget writes the declared targets on pick. A form control offered today would let an author declare a fill nothing performs",
  },
  // Ruling A on #39156 — a field's create-time suggestion, read by the record
  // create form (the form renderer honours it, renderer fork ruled B, record
  // 7878869573); Studio's field row offers no control for it yet.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'suggestFrom',
    why: "a field's create-time suggestion (`{ field, transform }`), read by the record create form, which suggests the target's value from its source until the person edits it. It is validated at parse (a closed transform, `slugify` only; a field a person writes; a source that is another declared field of the same object), and its writers today are platform objects declared in code (the queue, assignment rule, sharing rule and webhook `name` fields). Offering it in Studio needs a sibling-field picker on the field row, a form-face addition rather than a reconciliation",
  },
  {
    kind: 'omit',
    type: 'view',
    path: ROOT_PATH,
    key: 'isPinned',
    why: "platform-written, never authored — `Console round-trip: the view is pinned in the object's view switcher. … Not authored.`; the authoring door (`ViewItemSchema`) rejects the key by name",
  },
  {
    kind: 'omit',
    type: 'view',
    path: ROOT_PATH,
    key: 'sortOrder',
    why: "platform-written, never authored — `Console round-trip: the view's position among the object's saved views in the switcher … Not authored`; the authoring door (`ViewItemSchema`) rejects the key by name and points the author at `order`, the authored default",
  },

  // Deprecated or legacy alias — deliberately not offered to new authors, the
  // `page.interfaceConfig.sourceView` precedent at the top of this ledger.
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'displayNameField',
    why: "`[DEPRECATED → nameField]` alias, accepted on read for back-compat and deliberately not offered to new authors: this form offers the canonical `nameField` (ADR-0079), and a second control beside it would teach the retired spelling",
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'titleFormat',
    why: "`[DEPRECATED → nameField (ADR-0079)]` render-only title template the server cannot return or query, deliberately not offered to new authors; its own describe prescribes the migration — a single-field title to `nameField`, a composite title that import, sort or search must match to a stored computed field (a non-formula field with an `expression`) designated as `nameField`, a text formula staying legal for display only — and every target is authorable",
  },
  // [ADR-0159 D7] The `view` form's `groups` omit left in protocol 19: it was
  // a key of the form overlay member, and a view holds lists only now.

  // Renderer-owned vocabulary — a key is admitted here only when all three
  // hold: its `describe()` says the spec declares no vocabulary for its value;
  // every server-side meaning it has is superseded by another key this form
  // already offers; and every other word it carries is a display hint whose
  // vocabulary the renderers that read it declare. A control over such a key
  // is a free-text box with no contract behind it.
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'format',
    why: "renderer-owned vocabulary — the schema's own words: `The spec declares NO vocabulary for it and checks nothing but that it is a string` (a bare `z.string()`). Its one server-side meaning is the autonumber pattern shorthand, which `resolveAutonumberFormat` reads only after the canonical `autonumberFormat` (that key wins when both are present), and both forms that author a field already offer `autonumberFormat` on an autonumber: this form at its root, and the object designer's `fields` quick-add grid. Every other word is a display hint the Studio renderers declare and read (the text-cell format-to-renderer map, the date and datetime display styles). A free-text control would invite the guess its describe warns about: `format: 'email'` on an autonumber mints `email1`",
  },

  // Authored through its own editor (ruling record 5861442317, #19332): the
  // value is authored whole in another editor, so a copy in this form would
  // be a second, poorer editor beside it. Each row names that editor. Where
  // the editor is another registered metadata type, the key stores that
  // type's own node, and the test at the end of this file reads it. The page
  // designer and the import flow live outside this package, so those two
  // rows rest on the ruling alone. `field.picklist` joined the class by a
  // ruling of its own (record 5995552118, #21863 2B); its editor, the object
  // designer's shared-picklist picker, lives in objectui (objectui#10202
  // phase 2), so that row rests on that ruling and on the one that placed the
  // picker there (record 5755653853, #18164 batch #209 item 1 A).
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'actions',
    why: "authored through its own editor — the `action` type (ruling record 5861442317): each element is that type's own node, the schema `getMetadataTypeSchema('action')` answers and `action.metadata-form.ts` edits, and the key's own describe says the list is `auto-populated from top-level actions via objectName`, so an inline editor here would be a second, poorer copy of the action form",
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'listViews',
    why: "authored through its own editor — the `view` type (ruling record 5861442317; per-arm view forms, ruled: one registered form per view kind): each value is the very node the `view` container declares under the same key (`ObjectListViewSchema`), which is where the example apps and HotCRM write their list views (`defineView({ listViews })`), so an inline editor here would be a second list-view editor beside the view type's",
  },
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'slots',
    why: 'authored through its own editor — the page designer (ruling record 5861442317): the Studio page designer writes `slots.NAME` one slot at a time from its block inspector, and each slot holds a component tree (a `PageComponentSchema` or an array of them) that the designer composes block by block, so an inline editor here would be a second, poorer designer',
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'external',
    why: 'authored through its own editor — the import flow (ruling record 5861442317): the external-datasource import, which the Studio import dialog and `os datasource introspect` both reach through `POST /datasources/:name/external/tables/:remote/draft`, drafts the binding from the remote table it read, so the binding comes from the remote table rather than from a name typed into this form',
  },
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'picklist',
    why: "authored through its own editor — the object designer's shared-picklist picker (ruling record 5861442317; the picker placed there by ruling record 5755653853): the key is enforced, liveness verdict `live` (the server resolves the named picklist onto the served field's `options` and judges a write against that set), and its offer was decided as that picker in the object designer's select-field editor, so a text row in this form would be a second, weaker entry beside it, where an author types a list name instead of picking one",
  },

  // Code-declared platform configuration (ruling record 5861442317, #19332):
  // this is the `lifecycle.*.onlyWhen` precedent applied at the root. Every
  // writer is a platform object or app declared in code, and no example app
  // or HotCRM writes the key. Two of the four keys are isolation switches,
  // and they stay out of the form. Nothing this package can read admits the
  // class: neither the four keys' `describe()` nor their writers, which are
  // declared in other packages. So the class rests on the ruling's key list
  // alone, and each row names the writers measured when it was written.
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'tenancy',
    why: 'code-declared platform configuration (ruling record 5861442317): an isolation switch, where `enabled: false` takes the object out of organization scoping (the `isTenancyDisabled` opt-out the SQL driver honours and the security plugin reads), written only by platform objects declared in code (`sys_api_key`, `sys_sso_provider`), so a form row would put organization isolation one click away',
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'systemFields',
    why: "code-declared platform configuration (ruling record 5861442317): an isolation switch, where `{ tenant: false }` withholds `organization_id` and reads as the tenancy opt-out on the object's security posture, and `false` withholds every injected column, the audit family included (`resolveInjectedSystemColumns`), written only by a platform object declared in code (`sys_metadata_activation`, `{ tenant: false }`), so a form row would put both one click away",
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'attachedOnRead',
    why: "not a form's to offer, by ruling (ruling record 6070963704, letter A): the blocks a service attaches to the rows it serves, computed per caller and never stored, which the ruling says no form reads; a block is declared in code beside the service that attaches it (plugin-approvals' `viewer` on `sys_approval_request`), because nothing authored in a designer can make a service attach a block, and its readers are build-time checks",
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'defaultRowScope',
    why: "not offered by this reconciliation (#24164 ruling E′, item 1): the reader is in — the security plugin's `collectRLSPolicies` applies the object's default row scope when no held set carries a row policy for the object and operation (#24340) — but a row policy is a composite of a select, two predicate strings and a positions list, so offering it is a form-face addition rather than a reconciliation of a scalar key; its writers are to be the platform identity objects, declared in code (#24341)",
  },
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'membershipKeys',
    why: "not offered while nothing applies it (#25234 ruling A, PR 1, the spec half): no server stages a declared membership key until plugin-security's `stageRlsMembership` reads it (PR 2), so a form row would let an author declare a set every policy reading it fails closed on, the declared-not-enforced trap Prime Directive #10 names. The ruling makes the Studio object-form row a separate objectui card; code, REST `/meta` and MCP authoring carry the key meanwhile. Revisit when the reader lands: a key is a named map entry of two column pickers, a filter and two prose strings, a form-face addition rather than a reconciliation",
  },
  {
    kind: 'omit',
    type: 'app',
    path: ROOT_PATH,
    key: 'contextSelectors',
    why: 'code-declared platform configuration (ruling record 5861442317): scope dropdowns, each fetching its options from a REST endpoint through a key mapping (`optionsSource`), written only by an app declared in code (the Studio app, `studio.app.ts`), so offering one needs a designed control for an endpoint mapping, a form-face addition rather than a reconciliation',
  },
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'resultDialog',
    why: 'code-declared platform configuration (ruling record 5861442317): the one-shot reveal of what an API action returns (a TOTP URI, backup codes, a freshly minted OAuth client secret), written only by the actions of identity platform objects declared in code (`sys_user`, `sys_two_factor`, `sys_oauth_application`, `sys_sso_provider`), so offering it needs a designed control for its `fields` list, a form-face addition rather than a reconciliation',
  },

  // No registered widget spells this union (ruling record 5861442317,
  // #19332): the key is a union with a boolean or `false` arm. An option
  // `value` is a lowercase system identifier, so no select can offer that
  // arm. A union renders only its first arm when a record is created, so a
  // control would silently never reach the rest. The test at the end of this
  // file reads the first half here: the node is a union, and
  // `FormSelectOptionSchema` refuses the arm's value. The widget registry
  // belongs to objectui, so the second half rests on the ruling.
  {
    kind: 'omit',
    type: 'object',
    path: ROOT_PATH,
    key: 'stageField',
    why: 'no registered widget spells this union (ruling record 5861442317): a field name or `false` (the status field is non-linear, so the stage heuristics are suppressed), and `false` cannot be an option value while a union renders only its first arm on create, so a control would offer the name and never reach `false`',
  },
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'relatedList',
    why: "no registered widget spells this union (ruling record 5861442317): since its layout arms `true` and `'primary'` were retired (#41413) the key is the lone value `false`, a one-arm union, and `false` cannot be an option value, so no select reaches it, while a switch would also write the refused `true`",
  },
  {
    kind: 'omit',
    type: 'field',
    path: ROOT_PATH,
    key: 'externalId',
    why: "graded `dead` (`liveness/field.json`): no upsert, import or seed matches on a field's `externalId`, so a control would invite an author to rely on a flag nothing reads, and `os lint` then warns on the value the form offered. The schema still parses the key, so a stored value stays valid. A seed dataset names its match field in its own `externalId`, an import mapping in its `upsertKey`",
  },

  // Measured, and deliberately NOT recorded: seven `view` keys with no
  // liveness verdict at any coordinate. `liveness/view.json` cannot hold them:
  // the liveness walk stops at the union's `container` arm (its `shapeOf`
  // takes the first OBJECT member, and the `viewItem` arm is a discriminated
  // union), so a row for any of the seven is an ORPHAN — planting `config`
  // there failed `check:liveness`. Read at framework 7e6ca1787a and objectui
  // 62597c588, then re-read at framework 980bc05e5b and objectui f8a9d0fb0596
  // (the console pin on that main) with the same readings:
  //
  //   config     the viewItem arm's REQUIRED body. Authored (`defineViewItem`,
  //              the console's `viewEnvelope`); `getViewsByObject` serves it.
  //   viewKind   that arm's discriminator. Authored, and also stamped by
  //              `expandViewContainer`, `viewIdentityPatch` and the console's
  //              `buildPersistedViewBody`; `getViewsByObject` filters on it.
  //   order      authored: the authoring door's own guidance names it the
  //              authored default beside the per-user `sortOrder`.
  //              `getViewsByObject` sorts on it.
  //   isDefault  declared on the strict authoring door, AND written by the
  //              console's set-default (`setDefaultViewPatches`); the
  //              console's switcher reads it.
  //   scope      stamped `package` by `expandViewContainer`; nothing writes
  //              `shared` or `personal`.
  //   owner      no writer and no reader of the view key in either repo —
  //              RETIRED since (#20085): a `retiredKey()` tombstone on the
  //              shared view-item shape, so no form can offer it.
  //   hidden     no writer and no reader of the view key in either repo —
  //              RETIRED since (#20085), the same tombstone.
  //
  // None of them gets a row. The first four are authored, so a row would
  // excuse a key a per-arm form may owe an offer, and that is a question for
  // the first arm form rather than for this ledger. `scope` has no live writer
  // of `shared` or `personal`, so there is no platform-written state to give as
  // the reason; `owner` and `hidden` are no longer writable at all.

  // ADR-0146 D2 — the override declaration lands spec-first: `planned` in the
  // liveness ledger, admitted by no write gate and served by no read until the
  // ADR-0146 doors land. Studio writes it when an administrator customizes a
  // base item into its `<base>.custom` package; a form control an author fills
  // by hand would declare an override nothing yet honours.
  {
    kind: 'omit',
    type: 'report',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'dataset',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'app',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'dashboard',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'action',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'page',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  {
    kind: 'omit',
    type: 'flow',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  // #34655 — the default of the packaged-flow switch (ADR-0126 §4 amendment).
  {
    kind: 'omit',
    type: 'flow',
    path: ROOT_PATH,
    key: 'defaultActive',
    why: "a package's declaration, refused on every flow this form saves — the schema says a flow authored in the environment is switched by `status` and may not declare this key. The automation engine refuses it at registration on a flow no installed package ships, which is every flow the form writes, so a control would offer a value the save door always rejects. Like `skill.mcpPrompt`, its meaning also lives in its absence (unset ships the flow on, with no schema default), which a switch would draw as off. Authored in package source; an administrator's on/off for a packaged flow is the activation toggle, not this key",
  },
  {
    kind: 'omit',
    type: 'email_template',
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  },
  // The two documentation types carry the same declaration.
  ...(['doc', 'book'] as const).map((type): OmitEntry => ({
    kind: 'omit',
    type,
    path: ROOT_PATH,
    key: 'overrides',
    why: 'declared, not enforced yet — liveness verdict `planned`: the override declaration (ADR-0146 D2) parses, is stored and travels through export, but no door admits or serves it until the write gate and the effective read land. Studio writes it when it saves a customization into `<base>.custom`; a hand-filled control is not how it is authored',
  })),
  {
    kind: 'subset',
    type: 'translation',
    path: ROOT_PATH,
    why: "the form holds the item's `name`, `label` and `locale`; its text groups are edited on the same Studio page, in the translation table or the JSON view below it, or in the Source tab of an item page that has neither (ruling record 8066577365, for this type only). The describe block `the translation form offers every key that is not a text group` holds the row to that",
  },
  {
    kind: 'omit',
    type: 'connector',
    path: ROOT_PATH,
    key: 'authentication',
    why: "refused on an authored connector unless it is `none`, which is its default: this is the runtime shape that carries secrets inline, supplied by the plugin that registers the connector, and a saved connector is stored whole. The form offers `auth`, which names each secret by its reference",
  },
  {
    kind: 'omit',
    type: 'job',
    path: 'body',
    key: 'timeoutMs',
    why: "refused on a job: `JobSchema` bans the script body's own limit, because one attempt of a job is one sandbox run and the job's `timeoutMs` is its one limit. The key is in the shape only because hooks and actions share that body, so a row here would offer a value every save refuses",
  },
];

// ────────────────────────────────────────────────────────────────────────────
// Zod introspection — reads `.def` directly so the test needs no `zod` import
// beyond what the schemas already are, and tolerates the `lazySchema` proxy.
// ────────────────────────────────────────────────────────────────────────────

/** Peel wrapper nodes until an object/union/record-value node is reached. */
function unwrap(schema: unknown, depth = 0): any {
  const s = schema as any;
  if (!s || depth > 25) return s;
  const d = s.def ?? s._def;
  if (!d) return s;
  switch (d.type) {
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'catch':
    case 'nonoptional':
      return unwrap(d.innerType, depth + 1);
    case 'array':
      return unwrap(d.element, depth + 1);
    case 'record':
      return unwrap(d.valueType, depth + 1);
    case 'lazy':
      return unwrap(d.getter(), depth + 1);
    case 'pipe': {
      // #4488's finding, applied here at #5074: `a.transform(fn)` authors
      // against the IN side, while `z.preprocess(fn, schema)` puts the TRANSFORM
      // on IN and the authorable schema on OUT. Taking `def.in` unconditionally
      // made this gate report `view` as "not key-bearing" — i.e. stop
      // reconciling it — the moment `ViewMetadataSchema` gained its
      // console-decoration preprocess. Same shape as the `translation` outage
      // #4488 fixed in `check-liveness.mts`.
      const inner = unwrap(d.in, depth + 1);
      const innerType = (inner?.def ?? inner?._def)?.type;
      return innerType === 'transform' ? unwrap(d.out, depth + 1) : inner;
    }
    default:
      return s;
  }
}

/**
 * Keys an object node accepts, or `null` when the node is not key-bearing.
 * A union contributes the union of its members' keys — an author may legally
 * write any member's key, so offering one is not a form-only defect.
 */
function keysOf(schema: unknown): string[] | null {
  const u = unwrap(schema);
  const d = u?.def ?? u?._def;
  if (d?.type === 'object') return Object.keys(d.shape ?? u.shape ?? {}).sort();
  if (d?.type === 'union' || d?.type === 'discriminated_union') {
    const all = new Set<string>();
    let keyBearing = false;
    for (const option of d.options ?? []) {
      const k = keysOf(option);
      if (k) {
        keyBearing = true;
        for (const key of k) all.add(key);
      }
    }
    return keyBearing ? Array.from(all).sort() : null;
  }
  return null;
}

/**
 * Is this property node a **tombstone** — `retiredKey()`, i.e.
 * `z.never().optional().describe(…)`?
 *
 * Judged on the node, not on the key's name: a name list would have to be
 * hand-maintained here, which is the very hand-copied-list defect #3786 exists
 * to abolish. `unwrap` peels the `optional` (and any other wrapper a future
 * tombstone spelling adds), leaving the `never` for the shape test — the same
 * fact `scripts/build-schemas.ts` reads on the JSON-Schema side as `{ not: {} }`.
 */
function isRetiredNode(prop: unknown): boolean {
  const u = unwrap(prop);
  const d = u?.def ?? u?._def;
  return d?.type === 'never';
}

/**
 * Is `key` unwritable at `schema` — declared, but only as a tombstone?
 *
 * A union needs care in the safe direction: one member may tombstone the key
 * while another still declares it live, and an author may legally write the
 * live member's shape. So a key counts as retired only when **every** member
 * that declares it tombstones it.
 */
function isRetiredAt(schema: unknown, key: string): boolean {
  const u = unwrap(schema);
  const d = u?.def ?? u?._def;
  if (d?.type === 'union' || d?.type === 'discriminated_union') {
    let declaredSomewhere = false;
    for (const option of d.options ?? []) {
      if (!keysOf(option)?.includes(key)) continue;
      declaredSomewhere = true;
      if (!isRetiredAt(option, key)) return false;
    }
    return declaredSomewhere;
  }
  if (d?.type === 'object') {
    const prop = (d.shape ?? u.shape ?? {})[key];
    return prop !== undefined && isRetiredNode(prop);
  }
  return false;
}

/**
 * Keys an author may actually write: declared **and** not a tombstone. This is
 * what `keysOf` was being used as before #5280, and what it never was.
 */
function authorableKeysOf(schema: unknown): string[] | null {
  const keys = keysOf(schema);
  return keys ? keys.filter((k) => !isRetiredAt(schema, k)) : null;
}

/** The sub-schema stored under `key`, looking through union members. */
function subSchemaOf(schema: unknown, key: string): unknown {
  const u = unwrap(schema);
  const d = u?.def ?? u?._def;
  if (d?.type === 'object') return (d.shape ?? u.shape ?? {})[key];
  if (d?.type === 'union' || d?.type === 'discriminated_union') {
    for (const option of d.options ?? []) {
      const found = subSchemaOf(option, key);
      if (found) return found;
    }
  }
  return undefined;
}

// ────────────────────────────────────────────────────────────────────────────
// Form introspection
// ────────────────────────────────────────────────────────────────────────────

type FormEntry = { field?: string; fields?: FormEntry[]; keyField?: { field?: string } };

/** Top-level `field:` names a form offers, across every section. */
function topLevelFields(form: any): string[] {
  const names: string[] = [];
  for (const section of form.sections ?? []) {
    for (const entry of (section.fields ?? []) as FormEntry[]) {
      if (entry?.field) names.push(entry.field);
    }
  }
  return names.sort();
}

type NestedList = { path: string; depth: number; offered: string[] };

/**
 * Every nested list a form spells out by hand — `{ field, fields: [...] }` under
 * a composite / repeater / record entry — at **any** depth, keyed by the dotted
 * path from the section root (`fields`, `fields.options`, `lifecycle.ttl`).
 * These are the hand-copied lists; an entry with no `fields` is derived from
 * the schema by the renderer and cannot drift.
 *
 * Recursive since #14327: the walk used to stop at the section's own entries,
 * so a repeater inside a record editor — where the object designer keeps its
 * per-field option and roll-up lists — was outside the population entirely.
 */
function nestedLists(form: any): NestedList[] {
  const out: NestedList[] = [];
  const walk = (entries: FormEntry[], prefix: string, depth: number) => {
    for (const entry of entries) {
      if (!entry?.field || !Array.isArray(entry.fields) || entry.fields.length === 0) continue;
      const path = prefix ? `${prefix}.${entry.field}` : entry.field;
      const offered = entry.fields.map((f) => f?.field).filter((f): f is string => !!f);
      // A record editor authors its map key through `keyField`, so that name is
      // offered even though it is not in the `fields` array — at every depth.
      if (entry.keyField?.field) offered.push(entry.keyField.field);
      out.push({ path, depth, offered: offered.sort() });
      walk(entry.fields, path, depth + 1);
    }
  };
  for (const section of form.sections ?? []) walk((section.fields ?? []) as FormEntry[], '', 1);
  return out;
}

/**
 * The sub-schema a dotted form path lands on: one `subSchemaOf` step per
 * segment, so every level looks through unions and peels the array / record
 * wrapper a repeater or record editor sits under. `undefined` as soon as a
 * segment is not declared — the caller reports that as an unanchored list.
 */
function subSchemaAt(root: unknown, path: string): unknown {
  let node: unknown = root;
  for (const segment of path.split('.')) {
    node = subSchemaOf(node, segment);
    if (node === undefined) return undefined;
  }
  return node;
}

/**
 * The two sides a ledger coordinate resolves to: the keys the form offers
 * there, and the schema node they are judged against. `undefined` when the
 * form has no hand-written list at that coordinate any more — the state the
 * resolve test reports.
 *
 * The root coordinate is why this is a function rather than a
 * `nestedLists(form).find(…)` at the call site. `nestedLists` yields only
 * nested paths, so a root entry looked up there is always missing, and
 * `subSchemaAt(root, '')` resolves to `undefined` because the walk takes one
 * empty segment. The top level is resolved instead from the pair that actually
 * describes it: every `field:` across every section, against the type's own
 * root schema.
 */
function resolveCoordinate(
  form: any,
  root: unknown,
  path: string,
): { offered: string[]; sub: unknown } | undefined {
  if (path === ROOT_PATH) return { offered: topLevelFields(form), sub: root };
  const list = nestedLists(form).find((l) => l.path === path);
  return list ? { offered: list.offered, sub: subSchemaAt(root, path) } : undefined;
}

/**
 * The keys a form could offer at a coordinate: authorable (not a tombstone),
 * and — at the root coordinate **only** — not the ADR-0010 overlay. `null`
 * when the node is not key-bearing, same as `authorableKeysOf`.
 *
 * The skip stops at the root deliberately. The overlay is spread into nested
 * shapes as well (three times in `view.zod.ts` alone), and one hand-written
 * nested list resolves to a sub-schema carrying all seven `_`-prefixed keys:
 * `object.fields`, whose `subset` entry has to keep earning its place against
 * the keys the quick-add grid really could offer. Skipping the overlay there
 * would move a number a leg reads today — and the top-level direction this
 * instrument is for is not that leg.
 */
function offerableKeysAt(sub: unknown, path: string): string[] | null {
  const keys = authorableKeysOf(sub);
  if (!keys) return null;
  return path === ROOT_PATH ? keys.filter((k) => !isFrameworkField(k)) : keys;
}

type Ledger = ReadonlyArray<OmitEntry | SubsetEntry>;
const TYPES = Object.keys(METADATA_FORM_REGISTRY);
const ledgerFor = (ledger: Ledger, type: string, path: string) =>
  ledger.filter((e) => e.type === type && e.path === path);
const isSubset = (ledger: Ledger, type: string, path: string) =>
  ledgerFor(ledger, type, path).some((e) => e.kind === 'subset');
const omittedAt = (ledger: Ledger, type: string, path: string) =>
  ledgerFor(ledger, type, path).flatMap((e) => (e.kind === 'omit' ? [e.key] : []));

/**
 * One hand-written nested list, judged against the sub-schema its dotted path
 * resolves to. Empty arrays are the passing state; `unanchored` means the path
 * resolved to nothing key-bearing, so the three key sets could not be judged.
 */
type NestedVerdict = {
  path: string;
  depth: number;
  unanchored: boolean;
  /** offered by the form, not declared by the Zod — silently dropped on save */
  formOnly: string[];
  /** offered by the form, tombstoned in the Zod — hard-fails the save */
  retired: string[];
  /** authorable in the Zod, not offered by the form, not excused by the ledger */
  zodOnly: string[];
};

/**
 * The nested-list predicate: one form against one root schema and one ledger.
 * The `it.each` below applies it to the registry; the self-test at the bottom
 * applies the SAME function to a synthetic fixture, which is what makes "the
 * gate reaches depth two" a measured fact rather than an assumption.
 */
function reconcileNestedLists(type: string, form: any, root: unknown, ledger: Ledger): NestedVerdict[] {
  return nestedLists(form).map(({ path, depth, offered }) => {
    const sub = subSchemaAt(root, path);
    const subKeys = keysOf(sub);
    if (!subKeys) return { path, depth, unanchored: true, formOnly: [], retired: [], zodOnly: [] };
    const excused = omittedAt(ledger, type, path);
    return {
      path,
      depth,
      unanchored: false,
      formOnly: offered.filter((k) => !subKeys.includes(k)),
      retired: offered.filter((k) => isRetiredAt(sub, k)),
      // A tombstoned key needs no ledger entry to excuse its absence — the
      // *only* correct thing to do with it is not offer it. Demanding one back
      // (or a ledger row for it) is this gate's blind spot inverted: before
      // #5280 the sole thing keeping `object.fields.conditionalRequired` off
      // this list was an unrelated `subset` entry, i.e. luck.
      zodOnly: isSubset(ledger, type, path)
        ? []
        : subKeys.filter((k) => !offered.includes(k) && !excused.includes(k) && !isRetiredAt(sub, k)),
    };
  });
}

/**
 * The top-level zod-only predicate: the keys an author may write at the root
 * that the form does not offer and no root ledger row excuses. It is the
 * nested predicate's `zodOnly` at {@link ROOT_PATH}, resolved through the same
 * `resolveCoordinate` / `offerableKeysAt` pair the resolve test uses, so a
 * tombstone and the ADR-0010 overlay are left out without a row. `null` when
 * the root is not key-bearing.
 */
function reconcileRoot(type: string, form: any, root: unknown, ledger: Ledger): string[] | null {
  const at = resolveCoordinate(form, root, ROOT_PATH)!;
  const offerable = offerableKeysAt(at.sub, ROOT_PATH);
  if (!offerable) return null;
  if (isSubset(ledger, type, ROOT_PATH)) return [];
  const excused = omittedAt(ledger, type, ROOT_PATH);
  return offerable.filter((k) => !at.offered.includes(k) && !excused.includes(k));
}

/**
 * The registered types outside the top-level zod-only direction, each with its
 * reason. A union root answers `keysOf` with the union of its arms' keys: the
 * safe side for form-only, and the unsafe side here, because one form would be
 * asked to offer mutually exclusive arms. The test below holds this map equal
 * to the union-rooted registered types, so it cannot excuse an object-rooted
 * type, and a union-rooted one cannot slip into the direction unexcused.
 */
const TOP_LEVEL_DEFERRED: Readonly<Record<string, string>> = {
  view: "union-rooted: its four arms declare mutually exclusive keys, so the one registered view form cannot offer them all. It is reconciled per arm, each arm against its own registered form, as ruled; until the first arm form exists, the top-level direction covers the object-rooted types only",
};

/** The types the top-level zod-only direction judges. */
const TOP_LEVEL_TYPES = TYPES.filter((type) => !(type in TOP_LEVEL_DEFERRED));

describe('metadata form ↔ Zod reconciliation — a hand-written form held to its schema by a gate', () => {
  it('the registry is non-empty and every form resolves a schema', () => {
    // Without this the per-type assertions below would pass over an empty set —
    // the failure mode a reconciliation test must not have.
    expect(TYPES.length).toBeGreaterThan(10);
    for (const type of TYPES) {
      expect(getMetadataTypeSchema(type), `no Zod schema registered for '${type}'`).toBeDefined();
    }
  });

  it.each(TYPES)('%s: every field the form offers is a key the author may write', (type) => {
    const root = getMetadataTypeSchema(type);
    const rootKeys = keysOf(root);
    expect(rootKeys, `${type}: root schema is not key-bearing`).toBeTruthy();
    const offered = topLevelFields(METADATA_FORM_REGISTRY[type]);

    // An offered key the schema does not declare is silently stripped on save —
    // the author fills the control and the value never lands.
    expect(
      offered.filter((f) => !rootKeys!.includes(f)),
      `${type}: offered by the form but not declared by the Zod (saved value is dropped)`,
    ).toEqual([]);

    // An offered key the schema TOMBSTONES is worse than dropped: `retiredKey()`
    // is `z.never()`, so filling the control fails the whole save with the
    // removal prescription. The control must not exist (#5280).
    expect(
      offered.filter((f) => isRetiredAt(root, f)),
      `${type}: offered by the form but RETIRED in the Zod (retiredKey tombstone — filling the control hard-fails the save). Delete the form entry and leave a comment naming the retirement`,
    ).toEqual([]);
  });

  it.each(TOP_LEVEL_TYPES)('%s: every top-level key the author may write is offered, or its omission is recorded', (type) => {
    // The cell that had no reader: a key the schema declares that no form row
    // offers is unauthorable in the Studio, and every gate stayed green over it.
    const zodOnly = reconcileRoot(type, METADATA_FORM_REGISTRY[type], getMetadataTypeSchema(type), LEDGER);
    expect(zodOnly, `${type}: root schema is not key-bearing`).not.toBeNull();
    expect(
      zodOnly,
      `${type}.${ROOT_PATH}: accepted by the Zod but unauthorable in the form — offer it, or add a root ledger entry that records why it is not offered`,
    ).toEqual([]);
  });

  it('the types outside the top-level direction are exactly the union-rooted ones, each with its reason', () => {
    const unionRooted = TYPES.filter((type) => {
      const u = unwrap(getMetadataTypeSchema(type));
      const kind = (u?.def ?? u?._def)?.type;
      return kind === 'union' || kind === 'discriminated_union';
    });
    expect(Object.keys(TOP_LEVEL_DEFERRED).sort(), 'the deferred types are not the union-rooted types').toEqual(unionRooted.sort());
    for (const [type, why] of Object.entries(TOP_LEVEL_DEFERRED)) {
      expect(why.length, `${type} needs a reason a reader can act on`).toBeGreaterThan(20);
    }
    // Not vacuous: the direction judges every registered type but the deferred ones.
    expect(TOP_LEVEL_TYPES.length).toBeGreaterThan(10);
    expect(TOP_LEVEL_TYPES.length).toBe(TYPES.length - unionRooted.length);
  });

  it.each(TYPES)('%s: every hand-written nested list matches its sub-schema', (type) => {
    const root = getMetadataTypeSchema(type);

    // `expect.soft`, so one run names EVERY list that drifted in this form
    // rather than the first: a form carries several hand-written lists, and a
    // gate that reports one per red build is the sequential-artifact failure
    // mode AGENTS.md describes for `check:generated` — triage wants the table.
    for (const v of reconcileNestedLists(type, METADATA_FORM_REGISTRY[type], root, LEDGER)) {
      // A non-key-bearing sub-schema (a plain array of scalars, say) has nothing
      // to reconcile against — but a hand-written list under it is then
      // unanchored, so say so rather than skipping silently.
      expect.soft(v.unanchored, `${type}.${v.path}: hand-written sub-list over a non-key-bearing schema`).toBe(false);

      expect.soft(
        v.formOnly,
        `${type}.${v.path}: offered by the form but not declared by the Zod (saved value is dropped)`,
      ).toEqual([]);

      expect.soft(
        v.retired,
        `${type}.${v.path}: offered by the form but RETIRED in the Zod (retiredKey tombstone — filling the control hard-fails the save). Delete the form entry and leave a comment naming the retirement`,
      ).toEqual([]);

      expect.soft(
        v.zodOnly,
        `${type}.${v.path}: accepted by the Zod but unauthorable in the form — offer it, or add a ledger entry`,
      ).toEqual([]);
    }
  });

  it('every ledger entry still resolves on both sides', () => {
    // Stops the ledger rotting into references to keys that were renamed or
    // removed, and stops an `omit` outliving the omission it excuses.
    for (const entry of LEDGER) {
      const root = getMetadataTypeSchema(entry.type);
      expect(root, `ledger references unknown metadata type '${entry.type}'`).toBeDefined();

      // One lookup for both coordinate spellings — a dotted `nestedLists`
      // path, and the root.
      const at = resolveCoordinate(METADATA_FORM_REGISTRY[entry.type], root, entry.path);
      expect(at, `${entry.type}.${entry.path}: no hand-written list at this path any more`).toBeDefined();

      // Authorable, not merely present, and at the root not the overlay: the
      // keys the form COULD offer here. `null` iff the node is not key-bearing,
      // which is the same fact `keysOf` reports.
      const offerable = offerableKeysAt(at!.sub, entry.path);
      expect(offerable, `${entry.type}.${entry.path}: sub-schema is not key-bearing any more`).toBeTruthy();

      if (entry.kind === 'omit') {
        // The overlay is skipped at the root, so a row naming one of its keys
        // excuses an omission that was never owed — the same reasoning
        // `reconcileNestedLists` applies to a tombstone: the only correct thing
        // to do with a key that is not authoring surface is not to offer it,
        // and no ledger row is owed for it.
        if (entry.path === ROOT_PATH) {
          expect(
            isFrameworkField(entry.key),
            `${entry.type}.${entry.path}.${entry.key}: an ADR-0010 provenance/lock overlay field, skipped at the root coordinate — a ledger row excuses nothing here. Drop the entry`,
          ).toBe(false);
        }

        // An `omit` whose key has since been TOMBSTONED is excusing an omission
        // that is now mandatory, and the entry has to go — otherwise the
        // ledger's own "still resolves" check is what keeps a dead excuse alive.
        expect(
          offerable,
          `${entry.type}.${entry.path}.${entry.key}: not an authorable key any more — removed, or retired to a tombstone (a retired key is excused automatically). Drop the ledger entry`,
        ).toContain(entry.key);
        expect(
          at!.offered,
          `${entry.type}.${entry.path}.${entry.key}: the form offers it now — drop the ledger entry`,
        ).not.toContain(entry.key);
      } else {
        // A `subset` that covers everything is no longer a subset — counted over
        // the keys the form could offer, so neither a tombstone left in the
        // shape nor (at the root) the overlay can prop up an entry whose real
        // coverage gap has closed.
        expect(
          offerable!.filter((k) => !at!.offered.includes(k)).length,
          `${entry.type}.${entry.path}: the form now covers the whole authorable schema — drop the ledger entry`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('the ledger is not vacuous and every entry carries a reason', () => {
    expect(LEDGER.length).toBeGreaterThan(0);
    for (const entry of LEDGER) {
      const label = `${entry.type}.${entry.path}${entry.kind === 'omit' ? `.${entry.key}` : ''}`;
      expect(entry.why.length, `${label} needs a reason a reader can act on`).toBeGreaterThan(20);
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────
// The tombstone predicate itself (#5280).
//
// Pinned against a SYNTHETIC schema rather than against whichever live schema
// happens to carry a tombstone today: tombstones age out (`retired-key.ts` says
// one major, #25767), and a self-test anchored to one would either rot or, worse, go
// quietly vacuous the release its anchor is deleted — leaving a gate that
// filters nothing and still reports green.
// ────────────────────────────────────────────────────────────────────────────

describe('retiredKey tombstones are not authoring surface', () => {
  const probe = z.object({
    gone: retiredKey('`Probe.gone` was removed in @objectstack/spec 17.0.0. Delete the key.'),
    live: z.string().optional(),
  });

  it('a tombstone stays in the shape — which is exactly why `key ∈ shape` was the wrong predicate', () => {
    expect(keysOf(probe)).toEqual(['gone', 'live']);
    expect(isRetiredAt(probe, 'gone')).toBe(true);
    expect(isRetiredAt(probe, 'live')).toBe(false);
    expect(authorableKeysOf(probe)).toEqual(['live']);
  });

  it('and the value it rejects fails the parse outright, carrying its prescription', () => {
    // The half of the story the old assertion's wording ("silently stripped on
    // save") could not describe: this one is loud, and earlier.
    const result = probe.safeParse({ gone: 'anything', live: 'ok' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message).join('\n')).toContain('was removed in @objectstack/spec');
    expect(probe.safeParse({ live: 'ok' }).success).toBe(true);
  });

  it('detects by schema node, not by key name', () => {
    // A key NAMED like a retirement but declared live is authorable; a key with
    // an unremarkable name that is `z.never()` is not. Nothing here may depend
    // on a hand-maintained list of retired names — that list is the #3786 defect.
    const named = z.object({
      sharing: z.string().optional(),
      ordinary: retiredKey('`Named.ordinary` was removed in @objectstack/spec 17.0.0. Delete the key.'),
    });
    expect(isRetiredAt(named, 'sharing')).toBe(false);
    expect(isRetiredAt(named, 'ordinary')).toBe(true);
  });

  it('a key still declared live by one union member stays authorable', () => {
    // Safe direction: an author may write the live member's shape, so offering
    // the key is not a defect even though another member tombstones it.
    const union = z.union([
      z.object({
        kind: z.literal('a'),
        shared: retiredKey('`A.shared` was removed in @objectstack/spec 17.0.0. Delete the key.'),
      }),
      z.object({ kind: z.literal('b'), shared: z.string().optional() }),
    ]);
    expect(keysOf(union)).toEqual(['kind', 'shared']);
    expect(isRetiredAt(union, 'shared')).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// The nested walk itself (#14327).
//
// A gate observed only green is indistinguishable from a gate that matches
// nothing — which is exactly what the depth-one walk was, at depth two, for as
// long as it existed. Two kinds of pin: the live registry's deep lists, by
// name, so the population cannot collapse back to depth one unnoticed; and a
// SYNTHETIC form + schema run through the same `reconcileNestedLists`, so the
// predicate is shown to go red on a depth-two form-only key (positive control)
// and green on a depth-two designed subset carrying its ledger entry (negative
// control).
// ────────────────────────────────────────────────────────────────────────────

describe('the nested walk reaches every depth', () => {
  it('the live registry has hand-written lists below depth one, and the walk reaches them', () => {
    const deep = TYPES.flatMap((type) =>
      nestedLists(METADATA_FORM_REGISTRY[type])
        .filter((l) => l.depth >= 2)
        .map((l) => `${type}.${l.path}`),
    );
    // The six the depth-one walk never reached, measured over all seventeen
    // registered forms when this pin was written: the object designer keeps
    // its per-field and lifecycle blocks one level down. Named, not counted —
    // a count would pass over any six.
    expect(deep).toEqual(
      expect.arrayContaining([
        'object.fields.options',
        'object.fields.summaryOperations',
        'object.lifecycle.retention',
        'object.lifecycle.ttl',
        'object.lifecycle.storage',
        'object.lifecycle.archive',
      ]),
    );
  });

  // A record editor (keyed by `name`) whose rows carry a repeater — the object
  // designer's shape in miniature, with one tombstone in the deep shape so the
  // retired direction is exercised at depth two as well.
  const schema = z.object({
    items: z.record(
      z.string(),
      z.object({
        name: z.string(),
        label: z.string(),
        options: z
          .array(
            z.object({
              label: z.string(),
              value: z.string(),
              extra: z.string().optional(),
              gone: retiredKey('`Probe.options.gone` was removed in @objectstack/spec 17.0.0. Delete the key.'),
            }),
          )
          .optional(),
      }),
    ),
  });
  const form = (optionInputs: string[]) => ({
    sections: [
      {
        fields: [
          {
            field: 'items',
            type: 'record',
            keyField: { field: 'name' },
            fields: [
              { field: 'label' },
              { field: 'options', type: 'repeater', fields: optionInputs.map((field) => ({ field })) },
            ],
          },
        ],
      },
    ],
  });
  const at = <T extends { path: string }>(xs: T[], path: string) => xs.find((x) => x.path === path);

  it('keys the lists by dotted path and resolves each level through the record and the array', () => {
    const lists = nestedLists(form(['label', 'value']));
    expect(lists.map((l) => [l.path, l.depth])).toEqual([
      ['items', 1],
      ['items.options', 2],
    ]);
    expect(at(lists, 'items')?.offered).toEqual(['label', 'name', 'options']);
    expect(keysOf(subSchemaAt(schema, 'items.options'))).toEqual(['extra', 'gone', 'label', 'value']);
    expect(subSchemaAt(schema, 'items.nothing')).toBeUndefined();
  });

  it('positive control: a form-only key two levels down is reported at its dotted path', () => {
    const verdicts = reconcileNestedLists('probe', form(['label', 'value', 'icon']), schema, []);
    expect(at(verdicts, 'items')?.formOnly).toEqual([]);
    expect(at(verdicts, 'items.options')?.formOnly).toEqual(['icon']);
  });

  it('positive control: a tombstoned key offered two levels down is reported as retired, not as form-only', () => {
    const verdicts = reconcileNestedLists('probe', form(['label', 'value', 'gone']), schema, []);
    expect(at(verdicts, 'items.options')?.retired).toEqual(['gone']);
    expect(at(verdicts, 'items.options')?.formOnly).toEqual([]);
  });

  it('negative control: a designed depth-two subset is green with its ledger entry and red without', () => {
    const offered = form(['label', 'value']);
    const bare = reconcileNestedLists('probe', offered, schema, []);
    // `gone` is a tombstone and is excused automatically; `extra` is the gap.
    expect(at(bare, 'items.options')?.zodOnly).toEqual(['extra']);

    const asSubset = reconcileNestedLists('probe', offered, schema, [
      { kind: 'subset', type: 'probe', path: 'items.options', why: 'synthetic: the probe row is a quick-add subset' },
    ]);
    expect(at(asSubset, 'items.options')?.zodOnly).toEqual([]);

    const asOmit = reconcileNestedLists('probe', offered, schema, [
      { kind: 'omit', type: 'probe', path: 'items.options', key: 'extra', why: 'synthetic: extra is deliberately not offered' },
    ]);
    expect(at(asOmit, 'items.options')?.zodOnly).toEqual([]);

    // An entry at the PARENT path excuses nothing one level down — the ledger
    // is keyed by the full dotted path, so a subset row cannot cover its
    // children by accident.
    const misfiled = reconcileNestedLists('probe', offered, schema, [
      { kind: 'subset', type: 'probe', path: 'items', why: 'synthetic: the parent list is a subset' },
    ]);
    expect(at(misfiled, 'items.options')?.zodOnly).toEqual(['extra']);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// The root coordinate, and the overlay skip.
//
// Both are instruments for the top-level direction (#19188), and both are
// pinned the way the depth-two walk above is: a SYNTHETIC form and schema
// driven through the same `resolveCoordinate` / `offerableKeysAt` the live
// resolve test uses, plus two readings taken from the live registry — so "a
// root entry can be recorded" and "the overlay is skipped at the root and
// nowhere else" are measured facts rather than assumptions.
//
// The direction itself is asserted over the live registry in the first block
// of this file. Here the same `reconcileRoot` is driven over the synthetic
// pair, so the predicate is shown to name an unexcused key (positive control)
// and to stay quiet over an excused key, the overlay and a tombstone (negative
// control): a direction observed only green would otherwise be
// indistinguishable from one that matches nothing.
// ────────────────────────────────────────────────────────────────────────────

describe('the ledger has a root coordinate, and the overlay is not surface', () => {
  const schema = z.object({
    name: z.string(),
    label: z.string().optional(),
    tags: z.array(z.string()).optional(),
    gone: retiredKey('`Probe.gone` was removed in @objectstack/spec 17.0.0. Delete the key.'),
    nested: z.object({ a: z.string(), b: z.string().optional(), ...MetadataProtectionFields }).optional(),
    protection: ProtectionSchema.optional(),
    ...MetadataProtectionFields,
  });
  const form = {
    sections: [
      { fields: [{ field: 'name' }, { field: 'label' }] },
      { fields: [{ field: 'nested', fields: [{ field: 'a' }] }] },
    ],
  };

  it('the root coordinate resolves to the top-level pair, which no nested path can', () => {
    // The failure mode the coordinate exists to end, named: the resolve test
    // looks a coordinate up among the hand-written lists, and those are nested
    // by construction — the root is never among them.
    expect(nestedLists(form).map((l) => l.path)).toEqual(['nested']);
    expect(nestedLists(form).find((l) => l.path === ROOT_PATH)).toBeUndefined();

    const at = resolveCoordinate(form, schema, ROOT_PATH);
    expect(at?.offered).toEqual(['label', 'name', 'nested']);
    expect(at?.sub).toBe(schema);
    // …and the zod side is the whole top-level shape, so a key no section
    // offers is reachable from the coordinate at all.
    expect(keysOf(at?.sub)).toContain('tags');
  });

  it('the empty string is not the coordinate — an unfilled path fails loudly instead', () => {
    // Why the coordinate is a sentinel: a row whose `path` was never filled in
    // must not read as a deliberate root row. `''` resolves to nothing on
    // either side, which is what the resolve test reports as "no hand-written
    // list at this path any more".
    expect(resolveCoordinate(form, schema, '')).toBeUndefined();
    expect(subSchemaAt(schema, '')).toBeUndefined();
  });

  it('no live form has a hand-written list at the sentinel, so it cannot be shadowed', () => {
    // Dark control over the real registry: parentheses cannot occur in a
    // `field:` name, and this is what keeps that a measurement.
    const collisions = TYPES.flatMap((type) =>
      nestedLists(METADATA_FORM_REGISTRY[type])
        .filter((l) => l.path === ROOT_PATH)
        .map((l) => `${type}.${l.path}`),
    );
    expect(collisions).toEqual([]);
  });

  it('the overlay set IS the ADR-0010 shape, not a second hand-copied list', () => {
    const envelope = Object.keys(MetadataProtectionFields);
    expect(envelope.length).toBeGreaterThan(0);
    expect([...FRAMEWORK_FIELDS].sort()).toEqual([...envelope, 'protection'].sort());
    // Every `_`-prefixed member comes from the shape — nothing is hand-added
    // beside it, so the envelope cannot drift away from the skip.
    expect([...FRAMEWORK_FIELDS].filter((k) => k.startsWith('_')).sort()).toEqual([...envelope].sort());

    // `protection` is the one name written out, so it is pinned against what it
    // resolves to on every live type that declares it.
    const declaring = TYPES.filter((type) => (keysOf(getMetadataTypeSchema(type)) ?? []).includes('protection'));
    expect(declaring.length).toBeGreaterThan(0);
    for (const type of declaring) {
      expect(
        keysOf(subSchemaOf(getMetadataTypeSchema(type), 'protection')),
        `${type}.protection no longer resolves to ProtectionSchema's shape — the one hand-written name in the overlay set`,
      ).toEqual(keysOf(ProtectionSchema));
    }
  });

  it('positive control: the overlay drops out of the offerable keys at the root, and nothing else does', () => {
    expect(FRAMEWORK_FIELDS.size).toBeGreaterThan(0);
    const offerable = offerableKeysAt(schema, ROOT_PATH)!;
    for (const key of FRAMEWORK_FIELDS) {
      expect(keysOf(schema), `the probe must declare ${key} for this control to measure anything`).toContain(key);
      expect(offerable, `${key} is overlay and must not be offerable at the root`).not.toContain(key);
    }
    // The skip is narrow: an ordinary key the form does not offer is still
    // offerable, so the top-level direction keeps something to ask for.
    expect(offerable).toContain('tags');
    // And a tombstone is still excluded — by `authorableKeysOf`, not by the skip.
    expect(offerable).not.toContain('gone');
  });

  it('dark control: the skip does not reach a nested coordinate, live instance included', () => {
    // Applying it below the root would move a number an asserting leg reads
    // today: `object.fields` resolves to a sub-schema carrying the whole
    // envelope, and its `subset` entry is judged on how much of that schema the
    // quick-add grid does NOT cover.
    const envelope = Object.keys(MetadataProtectionFields);
    expect(offerableKeysAt(subSchemaAt(schema, 'nested'), 'nested')).toEqual(expect.arrayContaining(envelope));
    expect(offerableKeysAt(subSchemaAt(getMetadataTypeSchema('object'), 'fields'), 'fields')).toEqual(
      expect.arrayContaining(envelope),
    );
  });

  it('a top-level omission is recordable, and a row naming the overlay is not', () => {
    // The whole point of the coordinate, driven through the same two functions
    // the live resolve test uses: `tags` is authorable, unoffered and not
    // overlay, so a root `omit` for it resolves on both sides…
    const at = resolveCoordinate(form, schema, ROOT_PATH)!;
    const offerable = offerableKeysAt(at.sub, ROOT_PATH)!;
    expect(offerable).toContain('tags');
    expect(at.offered).not.toContain('tags');
    expect(isFrameworkField('tags')).toBe(false);

    // …while a root `omit` naming an overlay key is the row the resolve test
    // rejects: it is not offerable there, and the predicate says why.
    expect(isFrameworkField('_lock')).toBe(true);
    expect(isFrameworkField('protection')).toBe(true);
    expect(offerable).not.toContain('_lock');
  });

  it('positive control: the top-level direction names an unoffered, unexcused key', () => {
    // `tags` is authorable and no section offers it. The overlay, `protection`
    // and the tombstone `gone` are not reported, and neither is the offered
    // composite `nested`.
    expect(reconcileRoot('probe', form, schema, [])).toEqual(['tags']);
  });

  it('negative control: a root row excuses the key, and a row at any other coordinate does not', () => {
    expect(
      reconcileRoot('probe', form, schema, [
        { kind: 'omit', type: 'probe', path: ROOT_PATH, key: 'tags', why: 'synthetic: tags is deliberately not offered' },
      ]),
    ).toEqual([]);
    expect(
      reconcileRoot('probe', form, schema, [
        { kind: 'subset', type: 'probe', path: ROOT_PATH, why: 'synthetic: the probe form is a curated subset' },
      ]),
    ).toEqual([]);
    // Keyed by coordinate: the same key at a nested path, or a root row for
    // another type, excuses nothing at this root.
    expect(
      reconcileRoot('probe', form, schema, [
        { kind: 'omit', type: 'probe', path: 'nested', key: 'tags', why: 'synthetic: filed at the nested coordinate' },
        { kind: 'omit', type: 'other', path: ROOT_PATH, key: 'tags', why: 'synthetic: filed against another type' },
      ]),
    ).toEqual(['tags']);
  });
});

// The root `subset` row for `translation` excuses every key its form leaves
// out, so this holds what it was ruled to excuse (record 8066577365): the text
// groups. The groups are read off `TranslationDataSchema`, the bundle entry
// that is nothing but those groups today, so a new group needs no edit here, and
// a key added to the item alone is red until the form offers it. A key of another
// kind added to that shared shape would pass as a group: this cannot tell them
// apart.
describe('the translation form offers every key that is not a text group', () => {
  it('its other root keys are the three rows, the protection envelope and the override declaration', () => {
    const textGroups = new Set(keysOf(TranslationDataSchema));
    expect(textGroups.size).toBeGreaterThan(0);
    const rest = keysOf(getMetadataTypeSchema('translation'))!.filter((key) => !textGroups.has(key));
    expect(rest).toEqual([
      'name', 'label', 'locale',
      ...Object.keys(MetadataProtectionFields),
      ...Object.keys(OverrideDeclarationFields),
    ].sort());
    expect(topLevelFields(METADATA_FORM_REGISTRY.translation).sort()).toEqual(['label', 'locale', 'name']);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// The three ruled root reasons (ruling record 5861442317, #19332).
//
// The five root reasons above are read off the key itself: its `describe()`,
// its liveness verdict, the forms. These three were RULED: for each key the
// maintainer chose between a form row and a recorded reason. So what admits a
// row to one of them is the ruling's own key list. A row that claims the class
// for a key the ruling never named is refused, because the class phrase must
// not become a free excuse for the next key no form offers. A ruled key that a
// form offers later loses its row through the resolve test above, and leaves
// this list in the same edit.
//
// Where this package can read the class off the key's own node, the row must
// pass that reading as well:
//
// - Authored through its own editor. When the editor is another registered
//   metadata type, the key stores that type's OWN node. The `object.fields`
//   subset row rests on the same reading (its full editor is the `field`
//   type). The page designer and the import flow live in objectui and in the
//   datasource service, out of this package's reach, and are held to the
//   ruling's word. So is the object designer's shared-picklist picker, in
//   objectui, held to the word of the ruling that admitted `field.picklist`.
// - No registered widget spells this union. The node is a union, and one of
//   its arms has a value `FormSelectOptionSchema` refuses as an option
//   `value`. That no widget renders the whole union is a reading of objectui's
//   widget registry, not of this package.
// - Code-declared platform configuration. Nothing here reads it: neither the
//   four keys' `describe()` nor their writers, which are platform objects
//   declared in other packages. The ruling's key list is its only admission.
// ────────────────────────────────────────────────────────────────────────────

/**
 * The ruling's three classes, each with the keys it put there, transcribed from
 * the record. One key was added later by a ruling of its own, the admission the
 * test below asks for: `field.picklist`, into the own-editor class (record
 * 5995552118, #21863 2B).
 */
const RULED_ROOT_REASONS: ReadonlyArray<{ reason: string; keys: readonly string[] }> = [
  {
    reason: 'authored through its own editor',
    keys: ['object.actions', 'object.listViews', 'object.external', 'page.slots', 'field.picklist'],
  },
  {
    reason: 'code-declared platform configuration',
    keys: ['action.resultDialog', 'app.contextSelectors', 'object.systemFields', 'object.tenancy'],
  },
  {
    reason: 'no registered widget spells this union',
    // `field.inlineEdit` left in the same edit that offered it on the field
    // form (#35926: its boolean arm retired, a select spells `'grid'` / `'form'`).
    keys: ['field.relatedList', 'object.stageField'],
  },
];

/**
 * The editor the ruling names for each own-editor key. It is either a
 * registered metadata type, which the node reading can check, or a surface
 * this package cannot see.
 */
const RULED_EDITORS: Readonly<Record<string, { type: string } | { surface: string }>> = {
  'object.actions': { type: 'action' },
  'object.listViews': { type: 'view' },
  'page.slots': { surface: 'the page designer' },
  'object.external': { surface: 'the import flow' },
  'field.picklist': { surface: "the object designer's shared-picklist picker" },
};

/** Is `type.key` a key the ruling put in the class `reason` names? */
const ruledInto = (reason: string, type: string, key: string): boolean =>
  RULED_ROOT_REASONS.find((c) => c.reason === reason)?.keys.includes(`${type}.${key}`) ?? false;

/**
 * The registered metadata type whose OWN node `type.key` stores, if any. That
 * node is either the other type's root schema or the node the other type
 * declares under the same key. It is judged by node identity, never by name or
 * by key-set overlap: two schemas that merely look alike are two editors.
 */
function editorTypeOf(type: string, key: string): string | undefined {
  const sub = subSchemaOf(getMetadataTypeSchema(type), key);
  if (sub === undefined) return undefined;
  const node = unwrap(sub);
  return TYPES.find((other) => {
    if (other === type) return false;
    const otherRoot = getMetadataTypeSchema(other);
    const sameKey = subSchemaOf(otherRoot, key);
    return unwrap(otherRoot) === node || (sameKey !== undefined && unwrap(sameKey) === node);
  });
}

/**
 * The values of a union's arms that no select option can stand for. An option
 * `value` is a lowercase system identifier, so a boolean or a non-string
 * literal is refused. The refusal comes from `FormSelectOptionSchema` itself,
 * not from a list kept here. Returns `undefined` when the node is not a union.
 */
function unspellableArmValuesOf(type: string, key: string): unknown[] | undefined {
  const node = unwrap(subSchemaOf(getMetadataTypeSchema(type), key));
  const d = node?.def ?? node?._def;
  // A lone literal is a one-arm union (#41413: `field.relatedList` kept only
  // `false` when its other arms were retired); it is read as its one arm.
  const options = d?.type === 'literal' ? [node] : d?.type === 'union' || d?.type === 'discriminated_union' ? d.options : undefined;
  if (!options) return undefined;
  const values: unknown[] = [];
  for (const option of options ?? []) {
    const od = unwrap(option)?.def;
    const finite: unknown[] =
      od?.type === 'boolean'
        ? [true, false]
        : od?.type === 'literal'
          ? (od.values ?? [])
          : od?.type === 'enum'
            ? Object.values(od.entries ?? {})
            : [];
    for (const value of finite) {
      if (!FormSelectOptionSchema.safeParse({ label: 'probe', value }).success) values.push(value);
    }
  }
  return values;
}

describe('the three ruled root reasons admit only the keys ruled into them', () => {
  const rootRows = LEDGER.filter((e): e is OmitEntry => e.kind === 'omit' && e.path === ROOT_PATH);
  const rowsOf = (reason: string) => rootRows.filter((e) => e.why.startsWith(reason));
  const label = (e: OmitEntry) => `${e.type}.${e.key}`;
  const OWN_EDITOR = 'authored through its own editor';
  const PLATFORM_CONFIG = 'code-declared platform configuration';
  const UNION = 'no registered widget spells this union';

  it('the admission is the ruling: a key the ruling put in a class passes, any other key is refused', () => {
    // Lit: one ruled key per class.
    expect(ruledInto(OWN_EDITOR, 'object', 'actions')).toBe(true);
    expect(ruledInto(PLATFORM_CONFIG, 'object', 'tenancy')).toBe(true);
    expect(ruledInto(UNION, 'field', 'relatedList')).toBe(true);
    // Dark: `object.access` is authorable and no form offers it, but the
    // ruling gave it a form row, not a reason. `object.systemFields` passes
    // the union reading below (its `false` arm), and the ruling still put it
    // in the platform-configuration class, so the reading alone does not
    // decide the class.
    expect(ruledInto(OWN_EDITOR, 'object', 'access')).toBe(false);
    expect(ruledInto(PLATFORM_CONFIG, 'object', 'access')).toBe(false);
    expect(ruledInto(UNION, 'object', 'systemFields')).toBe(false);
    expect(unspellableArmValuesOf('object', 'systemFields')).toEqual([false]);
  });

  it('each class holds exactly the keys the ruling put in it, and every row cites the record', () => {
    for (const { reason, keys } of RULED_ROOT_REASONS) {
      const held = rowsOf(reason).map(label).sort();
      expect(
        held,
        `"${reason}": the root rows giving this reason are not the keys ruling record 5861442317 put in it. A key the ruling did not name needs a ruling of its own; a ruled key a form now offers leaves this list together with its row`,
      ).toEqual([...keys].sort());
      for (const e of rowsOf(reason)) {
        expect(e.why, `${label(e)}: cite the ruling record that decided the reason`).toContain('5861442317');
      }
    }
  });

  it('authored through its own editor: where the editor is a registered type, the key stores that type\'s own node', () => {
    // Lit: the two ruled keys whose editor is a registered type, and the
    // `object.fields` subset row, which rests on the same reading.
    expect(editorTypeOf('object', 'actions')).toBe('action');
    expect(editorTypeOf('object', 'listViews')).toBe('view');
    expect(editorTypeOf('object', 'fields')).toBe('field');
    // Dark: a key authored on the object itself.
    expect(editorTypeOf('object', 'tenancy')).toBeUndefined();
    expect(editorTypeOf('object', 'access')).toBeUndefined();
    // And measured, not assumed: the other two ruled editors are not
    // registered types, so their rows rest on the ruling alone.
    expect(editorTypeOf('page', 'slots')).toBeUndefined();
    expect(editorTypeOf('object', 'external')).toBeUndefined();

    const rows = rowsOf(OWN_EDITOR);
    expect(rows.length).toBeGreaterThan(0);
    for (const e of rows) {
      const editor = RULED_EDITORS[label(e)];
      expect(editor, `${label(e)}: the ruling names no editor for this key`).toBeDefined();
      if (!editor) continue;
      if ('type' in editor) {
        expect(
          editorTypeOf(e.type, e.key),
          `${label(e)}: does not store the \`${editor.type}\` type's own node, so that type is not its editor`,
        ).toBe(editor.type);
        expect(e.why, `${label(e)}: name the editor`).toContain(`the \`${editor.type}\` type`);
      } else {
        expect(e.why, `${label(e)}: name the editor`).toContain(editor.surface);
      }
    }
  });

  it('no registered widget spells this union: the key is a union with an arm no option value can spell', () => {
    // The spelling rule itself, read rather than assumed.
    expect(FormSelectOptionSchema.safeParse({ label: 'probe', value: false }).success).toBe(false);
    expect(FormSelectOptionSchema.safeParse({ label: 'probe', value: 'primary' }).success).toBe(true);
    // Lit: a `false` arm, and a lone `false` literal (a one-arm union).
    expect(unspellableArmValuesOf('object', 'stageField')).toEqual([false]);
    expect(unspellableArmValuesOf('field', 'relatedList')).toEqual([false]);
    // Dark: a union with no boolean or `false` arm, and a key that is no
    // union at all.
    expect(unspellableArmValuesOf('object', 'requiredPermissions')).toEqual([]);
    expect(unspellableArmValuesOf('object', 'tenancy')).toBeUndefined();

    const rows = rowsOf(UNION);
    expect(rows.length).toBeGreaterThan(0);
    for (const e of rows) {
      const values = unspellableArmValuesOf(e.type, e.key);
      expect(values, `${label(e)}: not a union, so this reason does not hold`).toBeDefined();
      expect(
        values?.length ?? 0,
        `${label(e)}: an option can spell every arm, so this reason does not hold`,
      ).toBeGreaterThan(0);
      for (const value of values ?? []) {
        expect(e.why, `${label(e)}: name the arm the form cannot reach`).toContain(`\`${String(value)}\``);
      }
    }
  });
});

// Everything above judges the forms that exist, so a form taken out of the
// registry would pass it. Studio then draws the type from its JSON Schema,
// whose texts are English in every locale (#44830).
describe('a type drawn from its declared form keeps it (#44830)', () => {
  it.each(['book', 'connector', 'doc', 'job', 'sharing_rule', 'translation'])('`%s` has a declared form', (type) => {
    expect(METADATA_FORM_REGISTRY).toHaveProperty(type);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Whose words a row shows (#45707)
// ────────────────────────────────────────────────────────────────────────────

/** Is the value a list or a map? Studio draws those as a table or a code box. */
function holdsMany(schema: unknown): boolean {
  const s = schema as any;
  const d = s?.def ?? s?._def;
  if (d?.type === 'array' || d?.type === 'record') return true;
  if (d?.type === 'lazy') return holdsMany(d.getter());
  if (d?.type === 'pipe') return holdsMany(d.in);
  return d?.innerType ? holdsMany(d.innerType) : false;
}

/**
 * The rows Studio draws from the schema's own text, by dotted path: a row with
 * no `helpText` shows the `.describe()` of its key, and an object row with no
 * `fields` builds its sub-rows from the schema, names and help both. Those
 * texts are written for developers and are English in every language, because
 * the catalogs hold only what a form declares.
 *
 * Rows inside a repeater or a record editor are not read: Studio shows no
 * schema text there. Neither is an object row with a registered widget of its
 * own, which draws itself; `json` over an object is a nested form, not a widget.
 */
function rowsInSchemaWords(form: any, root: unknown): string[] {
  const out: string[] = [];
  const walk = (entries: any[], parent: unknown, prefix: string) => {
    for (const entry of entries) {
      const path = `${prefix}${entry.field}`;
      const node = subSchemaOf(parent, entry.field);
      if (!entry.helpText) out.push(`${path}: no help`);
      if (entry.type === 'repeater' || entry.type === 'record') continue;
      const u = unwrap(node);
      const drawsObject = entry.type === 'composite'
        || (!entry.type && !holdsMany(node) && (!entry.widget || entry.widget === 'json') && (u?.def ?? u?._def)?.type === 'object');
      if (entry.fields?.length) walk(entry.fields, node, `${path}.`);
      else if (drawsObject && authorableKeysOf(node)?.length) out.push(`${path}: sub-rows from the schema`);
    }
  };
  for (const section of form.sections ?? []) walk(section.fields ?? [], root, '');
  return out;
}

/**
 * The rows still in schema words, by type. The list only shrinks: a row that
 * gets its words is deleted here, and a new one is given words instead.
 */
const STILL_IN_SCHEMA_WORDS: Readonly<Record<string, readonly string[]>> = {
  action: ['ai: sub-rows from the schema'],
  permission: ['adminScope: sub-rows from the schema'],
};

describe("a form row shows the form's words, never the schema's (#45707)", () => {
  it.each(TYPES)('`%s`', (type) => {
    const found = rowsInSchemaWords(METADATA_FORM_REGISTRY[type], getMetadataTypeSchema(type as any));
    expect(found).toEqual(STILL_IN_SCHEMA_WORDS[type] ?? []);
  });

  // A form that names no sub-rows gets them from the catalog's leftover keys, and
  // `agent.model` had one left, `model.model`: Studio offered the model alone.
  it('the served agent form offers all four model settings in every language', () => {
    const bundle = { 'zh-CN': { metadataForms: { agent: { label: 'AI 智能体', fields: { 'model.model': { label: '模型' } } } } } };
    const served = resolveMetadataFormLabels(METADATA_FORM_REGISTRY.agent as any, 'agent', bundle as any, { locale: 'zh-CN' });
    const model = served.sections.flatMap((s: any) => s.fields).find((f: any) => f.field === 'model');
    expect(model.fields.map((f: any) => f.field)).toEqual(['model', 'temperature', 'maxTokens', 'topP']);
    expect(model.fields[0].label).toBe('模型');
  });

  it('positive control: a row with no help and an object row with no sub-rows are both named', () => {
    const root = z.object({
      title: z.string().optional().describe('For developers'),
      look: z.object({ color: z.string() }).optional(),
      rows: z.array(z.object({ name: z.string() })).optional(),
    });
    const form = {
      sections: [{
        fields: [
          { field: 'title' },
          { field: 'look', type: 'composite', helpText: 'How it looks.' },
          { field: 'rows', type: 'repeater', helpText: 'The rows.', fields: [{ field: 'name', label: 'Name' }] },
        ],
      }],
    };
    expect(rowsInSchemaWords(form, root)).toEqual(['title: no help', 'look: sub-rows from the schema']);
  });
});

// #45707 — a row that spans more columns than its section has makes the grid
// add columns the section never declared. The rows of one column then share what
// is left: on an object's Details tab, User actions was a strip about 25 px wide.
describe('metadata form layout — no row is wider than its section', () => {
  it('every row spans at most the columns its section declares', () => {
    const tooWide = Object.entries(METADATA_FORM_REGISTRY).flatMap(([type, form]) =>
      (form.sections ?? []).flatMap((section) =>
        (section.fields ?? []).flatMap((row) => {
          if (typeof row === 'string') return [];
          const has = Number(section.columns ?? 1);
          const asks = Number(row.colSpan ?? 1);
          return asks > has ? [`${type}: \`${row.field}\` asks for ${asks} columns in a section of ${has}`] : [];
        }),
      ),
    );
    expect(tooWide).toEqual([]);
  });
});
