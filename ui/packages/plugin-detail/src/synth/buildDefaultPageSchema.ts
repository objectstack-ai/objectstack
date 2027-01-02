/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `buildDefaultPageSchema` — Pure function that synthesizes a canonical
 * Lightning-style Page schema from an object definition (and optional
 * record data + overrides).
 *
 * This is the foundation of Track 3 "convergence": once
 * `RecordDetailView` synthesizes a Page schema for the no-assignedPage
 * branch and renders via `<SchemaRenderer>`, the default and custom
 * detail paths share a single rendering pipeline. All Phase D/E/F
 * polish (record-aware header chip, chevron path, flush accordion,
 * discussion slot) then applies to every object's default detail page
 * automatically.
 *
 * Phase G slice 1: pure synthesis only. No runtime wiring yet —
 * `RecordDetailView` is not yet calling this. That comes in Phase H
 * once the synthesizer covers enough surface area to reach parity with
 * the existing DetailView output.
 */

import {
  RECORD_HIGHLIGHTS_MAX,
  deriveFieldGroupLayout,
  isRecordPageBuiltinTab,
  readRelatedListsArrangement,
  relatedListEntryName,
  relatedListsRemainderIndex,
} from '@objectstack/spec/browser-safe';
import type { RecordPageBuiltinTab, SelectOptionKind, ServiceObject } from '@objectstack/spec/data';
import { detectStatusField } from '@object-ui/types';
import { resolveNameField, withoutOfferedCompany } from '@object-ui/core';
import { inferDetailColumns } from '../autoLayout';
import { relatedListEntryNames } from './relatedListEntry';

/** Minimal shape of an object definition we read here. We deliberately
 *  duck-type so this helper has zero hard dependency on a specific
 *  object-schema shape. */
export interface ObjectDefLike {
  name?: string;
  label?: string;
  fields?: Record<string, ObjectDefFieldLike>;
  /** Semantic role (ADR-0085): the linear-lifecycle field driving the
   *  header's stage tag, and a `record:path` a page places itself. `false` =
   *  the status-shaped field is NOT a linear flow — suppress stage detection
   *  entirely (#2065). */
  stageField?: string | false;
  stages?: Array<{ value: any; label: string }>;
  /** Semantic role (ADR-0085): the object's most important fields — the
   *  hover card, a related list's default columns, the record picker, and a
   *  strip a page places itself (first {@link RECORD_HIGHLIGHTS_MAX}). The
   *  default record page draws no strip (objectstack#35891). */
  highlightFields?: string[];
  /**
   * ACCEPTED BUT NEVER READ — do not "tidy" this away (objectui#7287).
   *
   * `primaryField` is a `DetailViewSchema` key (`@object-ui/types` `views.ts`),
   * and reading it off an OBJECT def is the defect objectui#7287 removed:
   * `resolveTitleField` now delegates to `@object-ui/core`'s `resolveNameField`
   * and no code in this module consults this member. No producer can populate
   * it either — `@objectstack/spec`'s object schema is a `strictObject` that
   * answers `unrecognized_keys: ['primaryField']`.
   *
   * It stays declared because this interface is REACHABLE, which is a
   * different question from what it describes: `ObjectDefLike` is re-exported
   * from this package's index and `@object-ui/plugin-detail` is published, so
   * the member is part of a shipped `.d.ts`. Deleting it narrows a published
   * type — an external `const d: ObjectDefLike = { primaryField: 'x' }`
   * compiles today and would stop compiling — and that is a contract change
   * owed its own card, not a rider on a behaviour fix. Retiring it is a
   * deliberate act for someone to take on purpose.
   */
  primaryField?: string;
  /** Optional section grouping for the details region. The heading rides
   *  `label` — the one slot `@object-ui/types` declares (objectui#6190). */
  sections?: Array<{ label?: string; columns?: number; fields?: any[] }>;
  /**
   * Declared field groups from the object designer. Fields opt in via
   * `field.group === group.key`; the detail synthesizer derives sections
   * from them when no explicit sections are provided.
   *
   * DERIVED from the spec's own authorable group, not restated. This key is a
   * pass-through: nothing here reads a member of it, `deriveFieldGroupLayout`
   * (`@objectstack/spec/data`) does — so the set of members this type should
   * admit is by definition the set the spec declares, and hand-listing them
   * could only ever drift from it. It had: the hand-written list this replaces
   * carried `key`/`label`/`collapse` and the deprecated `collapsible`/`collapsed`
   * pair, but not `icon`, `description` or `defaultExpanded`. Two of those three
   * are read by this very file — `deriveFieldGroupDetailSections` passes
   * `s.icon`/`s.description` through to the section descriptors under a comment
   * citing #2548 ("Dropping them here made the spec keys silently inert on
   * detail pages") — so an author declaring the icon the synthesizer honours was
   * rejected by the type of the function that honours it.
   *
   * `Partial` is the one shape difference and it is deliberate: the spec makes
   * `key`/`label` required and `collapse` defaulted, but this is the duck type
   * for a raw object definition that has NOT been through a spec parse (the
   * whole reason it exists — see the interface header), so every member has to
   * be admissible as absent. Nothing here requires a group member to be present.
   */
  fieldGroups?: Array<Partial<NonNullable<ServiceObject['fieldGroups']>[number]>>;
  /**
   * Spec `enable` capability toggles. `enable.files === true` (opt-in,
   * objectstack-ai/objectstack#2727) makes the synthesizer emit an
   * Attachments tab beside Details/Related (objectstack#4358). The activity
   * stream tab follows the stream's three sources (objectstack#36693): it is
   * left out when `feeds` and `activities` are both `false` (opt-out, spec
   * default on) and `trackHistory` is not `true` (opt-in), since such a
   * stream has nothing to draw (`streamHasSource`).
   */
  enable?: { files?: boolean; feeds?: boolean; activities?: boolean; trackHistory?: boolean; [key: string]: any };
  /**
   * The spec's `relatedLists` (objectstack#35897): the record page's tabs
   * beside the overview, in order. Read here for the three built-in tab names
   * (`RECORD_PAGE_BUILTIN_TABS`) and to place each related tab at its
   * entry's position; which related lists exist (and their titles and
   * columns) is the host's `related` option. See {@link buildDefaultTabs}.
   */
  relatedLists?: readonly unknown[];
  /**
   * The served read's `_relatedListsArrangement` decoration (ADR-0146 D10),
   * present when the base's paired `.custom` package arranges this object's
   * tabs. Read only through the spec's `readRelatedListsArrangement`, for
   * `unlisted` (whether an unlisted attachments tab is still drawn, and
   * whether an empty `relatedLists` is a declared list with every tab hidden).
   */
  _relatedListsArrangement?: unknown;
  /**
   * The spec's `fieldTabs` (`ObjectSchema.fieldTabs`, ADR-0085's Note of
   * 2026-11-27): field groups the record page draws as tabs of their own,
   * right after the overview. Each entry names its tab's `key` and its
   * `groups` (keys of `fieldGroups`). See {@link fieldTabPlacement}.
   */
  fieldTabs?: ReadonlyArray<{ key?: unknown; groups?: unknown }>;
  // NOTE: the per-surface `detail` hints block was REMOVED from the spec by
  // ADR-0085 — presentation intent is declared via the top-level semantic
  // roles above (stageField / highlightFields / fieldGroups). Per-page
  // customization goes through an assigned Page schema.
}

/**
 * The field keys this synthesizer reads off an {@link ObjectDefLike}.
 *
 * Renamed off the spec's `ObjectFieldLike` (objectui#3161, objectstack#4115
 * ledger batch 7). Same two words, different subsystem: the spec's
 * `ObjectFieldLike` (`@objectstack/spec/system`) is the duck type
 * `translateObject` reads — `name`/`label`/`help`/`description`/`options`, i.e.
 * exactly the TRANSLATABLE keys — and it ends in `[key: string]: any`, so
 * deriving from it would trade this precise list for a bag that accepts
 * anything (the objectstack#4075 mechanism, on the spec's side this time).
 * This one is the LAYOUT input: `type` picks the widget, `group` matches a
 * `fieldGroups[].key`, `hidden` drops the field — three keys the spec's
 * declaration does not model and cannot report a typo in.
 * Pinned by `__tests__/spec-symbol-batch7.test.ts`.
 */
export interface ObjectDefFieldLike {
  name?: string;
  label?: string;
  type?: string;
  /**
   * The picklist. `kind` is the option's declared lifecycle category
   * (`SelectOption.kind` in `@objectstack/spec/data`, objectstack#23809):
   * {@link deriveStages} carries a `won` / `lost` kind onto the derived stage
   * as its `terminal`, and `record:path` lets any declared kind (`open`
   * included) win over its spelling heuristic (objectui#12907).
   */
  options?: Array<{ value: any; label: string; kind?: SelectOptionKind }>;
  /** Declared group membership — matches a `fieldGroups[].key`. */
  group?: string;
  /** Hidden fields never surface in derived sections. */
  hidden?: boolean;
}

export interface BuildPageOptions {
  /**
   * ACCEPTED BUT NEVER READ by {@link buildDefaultPageSchema} and
   * {@link buildDefaultTabs} (objectstack#35891). The default page draws no
   * highlight strip and no stage bar, and the Details body keeps every
   * grouped field (objectstack#35849), so these three keys have nothing left
   * to override there. Only {@link buildDefaultHighlights} reads them, for a
   * page that places the strip itself.
   *
   * They stay declared because this interface ships in a published `.d.ts`,
   * as `ObjectDefLike.primaryField` does (objectui#7287); removing them is
   * objectstack#35943's change, not a rider here.
   */
  highlightFields?: string[];
  /** Accepted but never read by the default page — see `highlightFields`. */
  statusField?: string;
  /** Accepted but never read by the default page — see `highlightFields`. */
  stages?: Array<{ value: any; label: string }>;
  /** Override the auto-derived section grouping. The heading rides `label` —
   *  the one slot `@object-ui/types` declares (objectui#6190). */
  sections?: Array<{ label?: string; columns?: number; fields?: any[] }>;
  /**
   * Suppress the timeline stream (objectstack#27055): no Timeline tab, no
   * 动态 panel. It used to suppress the discussion footer the stream
   * replaced.
   */
  hideDiscussion?: boolean;
  /** Suppress the auto-emitted Attachments tab (`enable.files`, objectstack#4358). */
  hideAttachments?: boolean;
  // objectstack#27055 (ADR-0085) — the per-surface presentation hints this
  // options bag used to carry are GONE: `hideHighlights`, `hidePath`,
  // `showReferenceRail`, `hideReferenceRail`, `hideRelatedTab`,
  // `relatedLayout`, `recordChrome` and the `slots.rightRail` slot. No console
  // caller passed any of them, ADR-0085 admits no surface hints, and
  // `rightRail` is not a slot the spec's strict slot enum names. The default
  // page is drawn from the object's semantic roles alone; a page that wants
  // a reference rail places an authored `record:reference_rail` node (the
  // renderer stays registered for exactly that).
  /**
   * Action definitions to surface in the header. When provided and
   * non-empty, the synthesizer emits a `record:quick_actions` node
   * immediately after `page:header`. Use ActionDef shape from the spec
   * (must include `locations: ['record_page']` to render).
   */
  headerActions?: any[];
  /**
   * Related child objects. Each entry is one `record:related_list`: a table
   * of the 概览 tab when it is the record's body (`isBody`), otherwise a tab
   * of its own (objectstack#35595).
   *
   * - `objectName` and `relationshipField` are required.
   * - `title` overrides the default child-object label.
   * - `columns` / `recordLink` / `limit` / `icon` / `sort` are forwarded to the renderer.
   * - `tableColumns` (objectstack#41414) replaces `columns` on the list's
   *   BODY TABLE only (the overview's and a field tab's); its tab keeps
   *   `columns`.
   */
  related?: Array<{
    title?: string;
    objectName: string;
    relationshipField: string;
    columns?: any[];
    /**
     * objectstack#41414 — the body table's own columns, from the placing field
     * group's `tableColumns` (ruling 7732150933 Q4: a group-placed table reads
     * the group's columns, a tab reads the `relatedLists` entry's). Absent: the
     * body table reads `columns`, as its tab does.
     */
    tableColumns?: any[];
    /**
     * objectstack#46178 — the lookup whose record a row leads to, from the
     * `relatedLists` entry's `recordLink`. The tab and the body table both
     * read it: they are one list.
     */
    recordLink?: { recordId: string };
    limit?: number;
    icon?: string;
    /**
     * Row order for this list — the spec `record:related_list.sort` union,
     * forwarded verbatim onto the synthesized node.
     *
     * The host supplies it; this synthesizer neither derives nor overrides it.
     * `RecordDetailView` fills it from the child object's DEFAULT LIST VIEW
     * sort (objectui#5795 — ruled direction 1 on objectstack#11345,
     * maintainer 2026-08-23: inherit the child list view's sort, NO new spec
     * key), already lowered to the array arm. Omitted → the node carries no
     * `sort` and the related list falls back to the server's PK order, exactly
     * as before this key had a producer.
     */
    sort?: string | Array<{ field: string; order: 'asc' | 'desc' }>;
    /**
     * This list's own declared SCOPE — forwarded verbatim onto the synthesized
     * node's `filter`, the key `record:related_list` has read since
     * objectstack#7118 (`RelatedList` ANDs it with `{ [relationshipField]:
     * parentId }`, never substituting for it).
     *
     * The host supplies it; this synthesizer neither derives nor merges it.
     * `RecordDetailView` fills it from the FK field's `relatedListFilter`
     * (objectui#4664 — the spec key from objectstack#8704 / PR objectstack-ai/objectstack#8955), already
     * in the canonical Query-DSL `FilterCondition` shape that key declares. The
     * component-level authored `filter` and this derived one are therefore the
     * same vocabulary arriving at the same prop, which is the point: one read
     * site, one lowering, no per-producer dialect.
     *
     * Omitted → the node carries no `filter` and the list sends the parent
     * scope alone, exactly as before this key had a producer.
     */
    filter?: Record<string, any> | any[];
    /**
     * A body table (objectstack#27055): a list a field group of the parent
     * places (objectstack#41413 retired the FK's `relatedList: 'primary'`).
     * Unless `isBody` says otherwise, it is drawn as a table in the Details
     * tab, not as a side card.
     */
    isPrimary?: boolean;
    /**
     * The list is the record's own body (objectstack#27055, Target 8):
     * a `lookup` or `master_detail` FK not declaring `relatedList: false` that
     * a field group of the parent places (objectstack#35889, objectstack#41413;
     * unplaced, it is a tab). Drawn as a full-width table section in the
     * Details tab instead of a tab of its own. Absent: `isPrimary` decides. The
     * host computes it from the FK and the parent's field groups with
     * `@objectstack/spec`'s `isBodyTableRelationship`
     * (objectstack#27478) — the one predicate, which the spec's refusal of a
     * field group naming a side card reads too (no spec key of its own).
     */
    isBody?: boolean;
    /**
     * objectstack#35889 item 4 — a body table that keeps its tab as well: a
     * list a field group of this object makes a body table (the host sets
     * it). Absent: a body table takes no tab.
     */
    keepsTab?: boolean;
    /**
     * objectstack#41112 — a record pointer's list of a child that also holds a
     * lookup / master_detail to this object (the host copies
     * `deriveRelatedLists`' flag): a bare `relatedLists` entry naming the
     * child does not place its tab; only `child.field` does
     * (`relatedListEntryNames`).
     */
    byFieldOnly?: boolean;
  }>;
  // objectstack#27055 (Target 3): `showActivity` and `history` are gone too.
  // The timeline is ONE stream — discussion, activity (`sys_activity`) and
  // field changes (`trackHistory`) — drawn by the Timeline tab's
  // `record:activity` node; the host hands the field changes to it through
  // `RecordFieldChangesContext` instead of building a History tab.
  /**
   * When provided, emit an Approvals tab containing a `record:approvals`
   * renderer (objectui#3461). `node` is spread verbatim onto the node — the
   * host threads its LIVE approvals read (the same one driving the header's
   * decision buttons) through it so the tab and the header can never
   * disagree; the renderer self-fetches only when an authored page places
   * the node without this payload. `count` badges the tab (number of
   * approval requests on the record), same affordance as the auto-derived
   * related-list counts.
   */
  approvals?: { count?: number; node?: Record<string, any> };
  /**
   * Slot override map. When a slot is provided, the synthesizer emits
   * the override verbatim at the slot's position instead of computing
   * the default. Each slot accepts a single SchemaNode or an array
   * (arrays are flattened in place).
   *
   * Slot menu (v1):
   * - `header` — replaces `page:header`.
   * - `actions` — replaces `record:quick_actions`. The override fires
   *   even when `headerActions` is empty (i.e. the override lets you
   *   add a header bar where the synthesizer would have skipped one).
   * - `highlights` — places a highlight strip (chips, a chevron path)
   *   between the header and the tabs. The default page draws none
   *   (objectstack#35891), so this slot is the only way one appears there.
   * - `details` — replaces the Details tab body (the `record:details`
   *   node). Other tabs (Timeline / Related / Approvals) are unaffected.
   *   There is no `tabs` slot (objectstack#27053): the strip is composed
   *   from the object's roles and relationship flags, and a page that
   *   needs its own strip is a `kind: 'full'` page, drawn as authored.
   * - `discussion` — replaces the timeline stream (the Timeline tab's
   *   content, objectstack#27055). Fires even when `hideDiscussion` is true
   *   (the override is explicit intent to surface a custom feed).
   */
  slots?: {
    header?: any | any[];
    actions?: any | any[];
    alerts?: any | any[];
    highlights?: any | any[];
    details?: any | any[];
    discussion?: any | any[];
  };
}

/** Flatten a slot value (single node or array) into a node array. */
function toNodeArray(slot: any | any[] | undefined): any[] {
  if (slot == null) return [];
  return Array.isArray(slot) ? slot.filter((n) => n != null) : [slot];
}

/**
 * Build ONE page component node — the single place this synthesizer decides
 * where a component's props live (objectui#4232).
 *
 * A page component's own shape is CLOSED. `PageComponentSchema` declares
 * `type` / `id` / `label` / `properties` / `events` / `style` / `className` /
 * `responsiveStyles` / `visibleWhen` / `visibility` / `dataSource` /
 * `responsive` / `aria` and nothing else, and ADR-0089 D3a flipped it to
 * `.strict()` — so a widget prop written at the TOP level of the node is not
 * dropped, it is a parse error:
 *
 * ```
 * unrecognized_keys | regions.0.components.0 |
 *   Unrecognized key(s) on this view/page schema: `recordChrome`, `actions`.
 *   Before ADR-0089 D3a these were dropped silently, shipping inert metadata;
 *   a mis-layered or stale key is now a loud parse error.
 * ```
 *
 * That error is what made Studio's page-create never complete: the create path
 * seeds `regions` from `buildDefaultPageSchema(objectDef)`
 * (`app-shell/views/metadata-admin/anchors.ts` → `createSeed`), the console
 * PUT carried the flat props, the server refused the body, and no page row was
 * ever stored.
 *
 * The canonical carrier is the node's `properties` bag — which is exactly
 * where the spec declares these props (`ComponentPropsMap`:
 * `PageHeaderProps.recordChrome`, `PageTabsProps.items`, …), and what
 * `SchemaRenderer` hoists back onto the node before dispatching to a renderer
 * (`packages/react/src/SchemaRenderer.tsx`, "COMPAT: Hoist 'properties' up to
 * schema level"). So the semantics are unchanged in both directions: the same
 * props reach the same renderers, and the body now parses.
 *
 * `undefined` values are dropped rather than written as present-but-undefined
 * keys, and a component with no props at all emits no `properties` key —
 * `PageComponentSchema.properties` is `.optional().default({})`, so `{ type }`
 * is complete.
 */
function componentNode(type: string, props: Record<string, unknown> = {}): any {
  const properties: Record<string, unknown> = {};
  for (const key of Object.keys(props)) {
    if (props[key] !== undefined) properties[key] = props[key];
  }
  return Object.keys(properties).length > 0 ? { type, properties } : { type };
}

/**
 * Detect the canonical "status" / "stage" field on an object definition.
 *
 * The implementation moved to `@object-ui/types` (`detectStatusField`) so
 * non-detail consumers of the `stageField` role — kanban default lanes in
 * app-shell/plugin-list — share the exact semantics (incl. the strict
 * `stageField: false` suppression). Re-exported here unchanged for the
 * long-standing plugin-detail import path.
 */
export { detectStatusField };

/**
 * The `record:path` terminal a declared option `kind` stands for: `won` and
 * `lost` are the spec's `stages[].terminal` values verbatim (the vocabulary
 * objectstack#23809 chose to match), and `open` is no terminal.
 */
export function stageTerminalOfKind(kind: SelectOptionKind | undefined): 'won' | 'lost' | undefined {
  return kind === 'won' || kind === 'lost' ? kind : undefined;
}

/**
 * Derive stage values from an object field's `options` (picklist).
 *
 * A stage carries `terminal` from its option's declared `kind`
 * ({@link stageTerminalOfKind}, objectui#12907), so a `won` option is the
 * path's forward terminus and a `lost` one sits in the separated group
 * whatever it is called. An option that declares no kind, or `open`, gets no
 * `terminal` key: the stage shape is the spec's strict `stages[]` row, which
 * has no way to say "declared open" — `record:path` reads that off the field
 * itself ({@link declaredStageKinds}).
 */
export function deriveStages(
  def: ObjectDefLike | undefined,
  statusField: string | null,
): Array<{ value: any; label: string; terminal?: 'won' | 'lost' }> | null {
  if (!def || !statusField) return null;
  const field = def.fields?.[statusField];
  const options = field?.options;
  if (!Array.isArray(options) || options.length === 0) return null;
  return options.map((o) => {
    const terminal = stageTerminalOfKind(o.kind);
    return terminal ? { value: o.value, label: o.label, terminal } : { value: o.value, label: o.label };
  });
}

/**
 * The lifecycle `kind` each option of `statusField` declares, keyed by option
 * value — only the options that declare one (objectui#12907).
 *
 * ⚠️ Package-internal: exported for `renderers/record-path.tsx`, NOT
 * re-exported from the package entry. `record:path` consults it after a
 * stage's explicit `terminal` and before its spelling heuristic, because the
 * spec's strict `stages[]` row can carry `won` / `lost` but not `open`: a
 * declared `open` on a value spelled `closed_won` has to beat the heuristic
 * from here. Returns `null` when there is nothing to consult.
 */
export function declaredStageKinds(
  def: ObjectDefLike | undefined,
  statusField: string | null,
): Map<unknown, SelectOptionKind> | null {
  if (!def || !statusField) return null;
  const options = def.fields?.[statusField]?.options;
  if (!Array.isArray(options)) return null;
  const kinds = new Map<unknown, SelectOptionKind>();
  for (const o of options) {
    if (o?.kind !== undefined) kinds.set(o.value, o.kind);
  }
  return kinds.size > 0 ? kinds : null;
}

/**
 * WHICH FIELD titles this record — the field whose value the page renders as
 * its H1, in NAME space.
 *
 * DELEGATES to `@object-ui/core`'s `resolveNameField`: the ONE shared ADR-0079
 * ladder (`nameField` -> deprecated `displayNameField` / `NAME_FIELD_KEY` ->
 * type-aware derivation), the same spelling `getRecordDisplayName` reads to
 * produce the H1's VALUE and `leadWithNameField` reads to lead a list. It does
 * not re-implement that ladder. ADR-0079 collapsed ~6 divergent title
 * resolvers and this module grew one back (objectui#7287); a second ladder
 * that agrees today diverges again on the next change, which is the whole
 * history of this defect.
 *
 * Two rungs went away with the delegation:
 *
 *  - `def.primaryField` — a `DetailViewSchema` key (`@object-ui/types`
 *    `views.ts`), read here off an OBJECT def and ranked ABOVE the canonical
 *    `nameField` ADR-0079 Phase 2 made the pointer. No producer can put it
 *    there: `@objectstack/spec`'s object schema is a `strictObject` that
 *    answers `unrecognized_keys: ['primaryField']`, and `ObjectSchema.create()`
 *    throws — which is why objectstack#6326 deleted the identical read from
 *    two lint rules. A census across both repos found zero object payloads
 *    carrying it. Same shape as the undeclared `objectDef.titleField` read
 *    objectui#6531 measured and #6557 removed.
 *  - the literal `['name','full_name','title','subject','display_name']` walk
 *    — a NAME match with no type check. `deriveTitleField` ranks those same
 *    name-ish names first AND rejects non-title types, so a `select` named
 *    `title` stops being named as the H1 field that the H1 never shows.
 *
 * Returns `null` rather than `undefined` for this module's `!== titleField`
 * filters and app-shell's `?? 'name'` call site.
 */
export function resolveTitleField(def: ObjectDefLike | undefined): string | null {
  return resolveNameField(def) ?? null;
}

/**
 * How many highlights a synthesized strip shows (objectstack#27055, the v3
 * header: 「要点 6 项等宽」 — the same six Studio's highlight editor offers).
 * A declared `highlightFields` list longer than this is cut here. The default
 * record page draws no strip; {@link buildDefaultHighlights} builds one for a
 * page that places it in its `highlights` slot.
 *
 * Declared once in `@objectstack/spec/ui` and re-exported here.
 */
export { RECORD_HIGHLIGHTS_MAX };

/**
 * The record's highlight strip: the object's DECLARED `highlightFields`
 * (ADR-0085) minus the record's title field, at most `max`
 * (objectstack#27524 item 12: "Highlights are the object's declared
 * `highlightFields` minus the name field (the title), max 6 … nothing invents
 * one").
 *
 * An object that declares none gets an EMPTY strip, so every field stays in
 * the details body. Nothing is guessed: the preferred-name walk that used to
 * pick up to six fields here (owner first, then amount, industry, …) is gone,
 * by the maintainer's ruling 「没声明就不挑」 (objectstack#28868). It emptied
 * the body of a small object and took the owner the meta line already names.
 *
 * The title field leaves a declared list too: it is already the page H1, and
 * repeating it as the first chip duplicated the record name, truncated,
 * directly under the identical heading (#2548 follow-up). ONE resolver decides
 * which field that is ({@link resolveTitleField}), so "what the strip skips"
 * and "what the H1 shows" cannot disagree (objectui#7287). Filtering before
 * the slice means the title never wastes a slot.
 *
 * Its readers — {@link buildDefaultHighlights} (for a page that places the
 * strip itself; the default page draws none, objectstack#35891), the phone
 * record header and the record hover card — all ask this one function.
 *
 * `_statusField` is accepted and not read. It is part of the published
 * signature from when this function guessed and skipped the stage; a declared
 * list is the author's, and is drawn as written.
 */
export function deriveHighlightFields(
  def: ObjectDefLike | undefined,
  _statusField: string | null,
  max = RECORD_HIGHLIGHTS_MAX,
): string[] {
  if (!def || !Array.isArray(def.highlightFields)) return [];
  const titleField = resolveTitleField(def);
  return def.highlightFields
    .filter((n): n is string => typeof n === 'string' && n.length > 0 && n !== titleField)
    .slice(0, max);
}

/**
 * Sub-builder: the canonical `page:header` node.
 *
 * Exported so authors of slotted pages can compose
 * `[buildDefaultHeader(def), customNode]` without copying the
 * synthesizer's internals.
 */
export function buildDefaultHeader(
  _def: ObjectDefLike | undefined,
  options: { actions?: any[] } = {},
): any {
  // `recordChrome` is the `page:header` prop that draws the title as the
  // record chip; the default record page always wants it, so it is written
  // as `true` rather than read off a caller hint (objectstack#27055).
  return componentNode('page:header', {
    recordChrome: true,
    ...(Array.isArray(options.actions) && options.actions.length > 0
      ? { actions: options.actions }
      : {}),
  });
}

/**
 * Sub-builder: the `record:quick_actions` action bar.
 *
 * Returns `null` when `headerActions` is empty/missing so callers can
 * spread the result conditionally.
 */
export function buildDefaultActions(
  _def: ObjectDefLike | undefined,
  headerActions: any[] | undefined,
): any | null {
  if (!Array.isArray(headerActions) || headerActions.length === 0) return null;
  return componentNode('record:quick_actions', {
    actions: headerActions,
    location: 'record_page',
  });
}

/**
 * Sub-builder: the highlight strip — `record:highlights` chips plus
 * `record:path` chevron (when a status field is configured).
 *
 * The default record page no longer calls it (objectstack#35891): the stage
 * moves from the header's status tag, and the highlight fields stay in their
 * groups. It is kept, unchanged, for a slotted page's `highlights` slot.
 *
 * Returns an array because the strip is conceptually one region with
 * two adjacent nodes.
 *
 * The default page's path turns click-to-advance on (`allowStageChange:
 * true`, maintainer ruling recorded on objectstack#30075, option A): moving a
 * record to its next stage is the record page's most frequent edit, and most
 * apps never author a page to opt in on. Nothing about WHO may press moves
 * here — `record:path`'s `useStageChange` still asks the page's edit session,
 * the field's read-only/computed markers and the caller's field edit grant,
 * offers only the moves the field's blocking `state_machine` admits, confirms
 * every press, and saves through the ordinary record update, so the server's
 * validation decides. A reader who may not edit the field keeps the readout.
 * An authored page — or an authored `highlights` slot — writes its own
 * `record:path` node and keeps whatever it declared; no new key is involved.
 */
export function buildDefaultHighlights(
  def: ObjectDefLike | undefined,
  options: Pick<BuildPageOptions, 'highlightFields' | 'statusField' | 'stages'> = {},
): any[] {
  const statusField = options.statusField ?? detectStatusField(def);
  const stages = options.stages ?? (statusField ? deriveStages(def, statusField) : null);
  const highlightFields = (
    options.highlightFields ?? deriveHighlightFields(def, statusField)
  ).slice(0, RECORD_HIGHLIGHTS_MAX);
  const out: any[] = [];
  if (highlightFields.length > 0) {
    out.push(componentNode('record:highlights', { fields: highlightFields }));
  }
  if (statusField && stages && stages.length > 0) {
    out.push(componentNode('record:path', { statusField, stages, allowStageChange: true }));
  }
  return out;
}

/**
 * One field group, resolved — the section a `record:details` `{ group }`
 * reference stands for — plus the group's own ADR-0089 `visibleWhen`
 * (objectui#11630).
 *
 * ⚠️ Package-internal. It is exported from this module for
 * `renderers/record-details.tsx` and is NOT re-exported from the package entry.
 * The predicate travels BESIDE the section, never on it: `section` is exactly
 * what the public {@link deriveFieldGroupDetailSections} returns, so no caller
 * of the public function can copy a `visibleWhen` onto an enumerated
 * `record:details` section. `@objectstack/spec`'s `RecordDetailsProps.sections[]`
 * is strict and refuses that key on parse; the spec's way to gate a section is
 * to reference the gated group with `{ group }`, which inherits its predicate.
 */
export interface FieldGroupDetailEntry {
  /** The group key. Absent on the trailing ungrouped bucket. */
  key?: string;
  /**
   * The group's `visibleWhen`, verbatim and unevaluated — a bare CEL string or
   * an Expression envelope, as `deriveFieldGroupLayout` passes it through.
   * Never present on the ungrouped bucket.
   */
  visibleWhen?: unknown;
  /** The resolved section, in DetailSection's shape. */
  section: Record<string, any>;
}

/**
 * The derivation behind both {@link deriveFieldGroupDetailSections} and the
 * `{ group }` references {@link resolveDetailSections} emits — one code path,
 * so a reference and the section it resolves to cannot disagree.
 *
 * Package-internal; see {@link FieldGroupDetailEntry}.
 */
export function deriveFieldGroupDetailEntries(
  def: ObjectDefLike | undefined,
): FieldGroupDetailEntry[] | null {
  if (!def) return null;
  // objectstack#44083 — the bucket of ungrouped fields does not gain the company column.
  const derived = deriveFieldGroupLayout(withoutOfferedCompany(def));
  if (!derived) return null;

  const fields = def.fields || {};
  const toField = (name: string) => {
    const f = fields[name] || {};
    return {
      name,
      label: f.label || name,
      type: f.type || 'text',
      ...(f.options ? { options: f.options } : {}),
      // objectui#6837 half 2 narrowed the READ to `reference` (the only
      // spelling the protocol declares — `FieldSchema` refuses `reference_to`
      // by name), and objectui#11070 round 4 moved the EMITTED key with it:
      // the target contract here, the DetailSection field bag
      // (`DetailViewField`), declares `reference`.
      ...((f as any).reference ? { reference: (f as any).reference } : {}),
      ...((f as any).reference_field ? { reference_field: (f as any).reference_field } : {}),
      ...((f as any).currency ? { currency: (f as any).currency } : {}),
      // Spec channel for per-field currency — renderers resolve
      // currency → currencyConfig.defaultCurrency → tenant default (#2548).
      ...((f as any).currencyConfig ? { currencyConfig: (f as any).currencyConfig } : {}),
    };
  };

  // Column count is derived ONCE from the object's TOTAL detail-field count and
  // applied to every section — mirroring the entry form (plugin-form's
  // `derivedSections` uses `inferColumns(totalFieldCount)` uniformly), so a
  // record reads at the same width in view and edit (objectui#2578). Without
  // this each section re-inferred from its OWN field count, so a 15-field group
  // showed 3 columns in detail while the form showed 4. The grid's CSS
  // breakpoints still clamp to the real rendered width.
  const totalFields = derived.reduce((n, s) => n + s.fields.length, 0);
  const columns = inferDetailColumns(totalFields);

  // Untitled trailing bucket: omitting `name`/`label` keeps the section flat
  // (record-details defaults showBorder to false for untitled sections)
  // instead of surfacing an internal key as a header.
  //
  // The heading rides `label`, the slot `@object-ui/types` and the authoring
  // inspector already declare (objectui#6190). This function's output is
  // public API, so the emitted key is part of the contract: it used to be
  // `title`, a second spelling of one slot that `record:details` read with
  // strict priority over `label`. One slot, one spelling.
  return derived.map((s) => ({
    ...(s.key !== undefined ? { key: s.key } : {}),
    // The group's ADR-0089 predicate (objectui#11630), carried BESIDE the
    // section for `record:details` to evaluate per record — grouping is
    // static layout, visibility is per-record state.
    ...(s.visibleWhen !== undefined ? { visibleWhen: s.visibleWhen } : {}),
    section: {
      ...(s.key !== undefined ? { name: s.key, label: s.label ?? s.key } : {}),
      // Group header chrome (ADR-0085 §5): the shared derivation passes the
      // declared icon/description through; DetailSection renders them under
      // the section title. Dropping them here made the spec keys silently
      // inert on detail pages (#2548 follow-up).
      ...(s.icon ? { icon: s.icon } : {}),
      ...(s.description ? { description: s.description } : {}),
      ...(s.collapse !== 'none' ? { collapsible: true } : {}),
      ...(s.collapse === 'collapsed' ? { defaultCollapsed: true } : {}),
      // #39711 — a group that declares its column count (1 or 2) is laid out
      // in that many on every face: the card face reads `columns`, and the
      // default record page's frameless face reads `fieldGroupColumns`, the
      // one key that says the group asked rather than the renderer chose.
      // A group that declares none keeps the object-wide width above.
      columns: s.columns ?? columns,
      ...(s.columns !== undefined ? { fieldGroupColumns: s.columns } : {}),
      fields: s.fields.map(toField),
    },
  }));
}

/**
 * Derive detail sections from the object's declared `fieldGroups` plus each
 * field's `group` membership. The grouping SEMANTICS (declared order, empty
 * groups dropped, trailing untitled bucket, audit-field handling, collapse
 * behaviour incl. legacy alias handling) are single-sourced in
 * `@objectstack/spec` (`deriveFieldGroupLayout`, ADR-0085 §5); this adapter
 * only maps the shared result onto DetailSection's shape.
 *
 * Returns `null` when grouping does not apply — no declared groups, or no
 * visible field references one — so callers fall back to their existing
 * layout (flat or auto-split).
 *
 * Section fields are emitted as rich descriptors (`{ name, label, type,
 * options }`) so DetailSection renders typed values without re-resolving
 * the object definition.
 *
 * ⚠️ This is the RESOLVED form of a group — what `record:details` renders for
 * a `{ group }` reference — and not a page section to write into a
 * `record:details` node: the rich `fields` descriptors are refused by
 * `@objectstack/spec`'s `RecordDetailsProps.sections[].fields` (bare names), and
 * a group's `visibleWhen` is deliberately not on it. A page references the group
 * instead, which is what {@link resolveDetailSections} emits (objectui#11630).
 */
export function deriveFieldGroupDetailSections(
  def: ObjectDefLike | undefined,
): Array<Record<string, any>> | null {
  return deriveFieldGroupDetailEntries(def)?.map((entry) => entry.section) ?? null;
}

/**
 * The `record:details` sections a page writes for the object's field groups —
 * spec-legal, so a Studio seed parses (objectui#11630).
 *
 * Each declared group is emitted as the spec's own reference form,
 * `{ group: KEY, columns }` (`RecordDetailsProps.sections[].group`,
 * ADR-0085 §5): `record:details` resolves it against the object's
 * `fieldGroups`, inheriting the group's members, label, icon, description,
 * collapse AND its `visibleWhen`, which it evaluates per record. `columns` is
 * the group's own declared count (#39711), else the one-object-wide width
 * (objectui#2578), and is a key the spec permits beside `group`. The trailing ungrouped bucket has no group to reference, so
 * it stays an enumerated, untitled section listing bare field NAMES — the
 * only `fields` spelling the spec declares.
 */
function fieldGroupSectionReferences(
  def: ObjectDefLike | undefined,
): Array<Record<string, any>> | null {
  const entries = deriveFieldGroupDetailEntries(def);
  if (!entries) return null;
  return entries.map(({ key, section }) =>
    key !== undefined
      ? { group: key, columns: section.columns }
      : { columns: section.columns, fields: section.fields.map((f: { name: string }) => f.name) },
  );
}

/**
 * Resolve the sections for the Details tab body:
 *   1) explicit `options.sections` from the caller (programmatic API —
 *      Studio preview / metadata-admin anchors);
 *   2) else the object's `fieldGroups` semantic role, as `{ group }`
 *      references plus the ungrouped bucket's field names
 *      (`fieldGroupSectionReferences`, objectui#11630);
 *   3) else `undefined` — a bare `record:details`, which draws the object's
 *      `highlightFields` (the spec's declared fallback for a node with
 *      neither `sections` nor `fields`, objectui#12433), and an empty body
 *      when the object declares none. It does NOT draw every field: a caller
 *      that wants the running app's default body passes that body's sections
 *      in (1) — app-shell's `RecordDetailView`, and Studio's page-create seed
 *      and slotted preview, take them from one derivation (objectui#12442).
 */
export function resolveDetailSections(
  def: ObjectDefLike | undefined,
  sections?: BuildPageOptions['sections'],
): BuildPageOptions['sections'] | undefined {
  if (Array.isArray(sections) && sections.length > 0) return sections;
  return fieldGroupSectionReferences(def) ?? undefined;
}

/**
 * Sub-builder: the Details tab body — a single `record:details` node.
 */
export function buildDefaultDetails(
  def: ObjectDefLike | undefined,
  sections?: BuildPageOptions['sections'],
  hideFields?: string[],
): any {
  return componentNode('record:details', {
    sections: resolveDetailSections(def, sections),
    ...(hideFields && hideFields.length > 0 ? { hideFields } : {}),
  });
}

/**
 * Whether the record page draws a Details section CLOSED when it opens
 * (objectstack#35742): an enumerated section that is `collapsible` and
 * `defaultCollapsed`, or a `{ group }` reference whose group declares the
 * `collapsed` collapse. A reference inherits its presentation from the group
 * — the spec refuses `collapsible` / `defaultCollapsed` beside `group` — so
 * it is read the way `record:details` resolves it, through
 * {@link deriveFieldGroupDetailEntries}. A reference naming no declared group
 * draws nothing and counts as open, which leaves the tables where they are.
 */
function sectionDrawnClosed(def: ObjectDefLike | undefined): (section: Record<string, any>) => boolean {
  let groups: Map<string, Record<string, any>> | null = null;
  return (section) => {
    if (typeof section?.group !== 'string') {
      return section?.collapsible === true && section?.defaultCollapsed === true;
    }
    if (!groups) {
      groups = new Map();
      for (const entry of deriveFieldGroupDetailEntries(def) ?? []) {
        if (typeof entry.key === 'string') groups.set(entry.key, entry.section);
      }
    }
    const resolved = groups.get(section.group);
    return resolved?.collapsible === true && resolved?.defaultCollapsed === true;
  };
}

/** The prefix of a field tab's `value` (and `?related=` id): `fields:<key>`. */
export const RECORD_PAGE_FIELD_TAB_PREFIX = 'fields:';

/** One field tab the synthesized page draws (see {@link fieldTabPlacement}). */
export interface FieldTabPlacement {
  /** The entry's `key`; the tab's value is `fields:<key>`. */
  key: string;
  /** The first drawn group's label, as the object declares it (translated where drawn). */
  label: unknown;
  /** The first drawn group's icon, when it declares one. */
  icon?: string;
  /** The sections the tab draws, in the entry's `groups` order. */
  sections: Array<Record<string, any>>;
  /**
   * objectstack#41075 — what the tab draws, in the entry's `groups` order: a
   * group of fields is its section, a group that places a related table
   * (`fieldGroups[].relatedList`) is that group's `entry`, where the tab draws
   * the table. Only tables a caller's `placesTable` answers for are here.
   */
  slots: Array<{ section: Record<string, any> } | { group: string; entry: string }>;
}

/**
 * The object's `fieldTabs` (`ObjectSchema.fieldTabs`, ADR-0085's Note of
 * 2026-11-27, objectstack#37802) laid over the Details sections the page
 * draws: each tab takes the sections of the groups it names, in its `groups`
 * order, out of the overview. `null` when the object declares no field tab
 * that draws anything, so the page is exactly what it was without the key.
 *
 * A section belongs to a group by `group` (the spec's reference form, which the
 * host and the synthesizer write) or by `name` (a resolved section a caller
 * passes). Read at runtime, not judged (the object's parse refuses an
 * unknown group and a group two tabs name): a group no
 * section draws — undeclared, empty, or replaced by a `.custom` package's
 * `fieldGroups` — is skipped, a group an earlier tab took is not drawn twice,
 * and a tab left with nothing to draw is not drawn.
 *
 * objectstack#41075 (ruling 7725445217, ask 1 = A) — a group that places a
 * related table (`fieldGroups[].relatedList`, ADR-0035) is a table slot of the
 * tab that names it, at its position among the tab's groups: the record page
 * draws that child's table in the tab rather than the overview, while the
 * parent's forms still inline it at the group. `placesTable` answers whether
 * the page has a list the group's entry names (the host decides which lists
 * exist); without it, or when it answers `false`, the group is skipped and its
 * table stays where `bodyTablePlacement` puts it, in the overview.
 */
export function fieldTabPlacement(
  def: ObjectDefLike | undefined,
  // The Details body's sections: `{ group }` references, enumerated ones, or both.
  sections: ReadonlyArray<Record<string, any>> | undefined,
  placesTable?: (entry: string) => boolean,
): { overview: Array<Record<string, any>>; tabs: FieldTabPlacement[] } | null {
  const declared = Array.isArray(def?.fieldTabs) ? def!.fieldTabs : [];
  if (declared.length === 0) return null;
  if ((!Array.isArray(sections) || sections.length === 0) && !placesTable) return null;
  const groups = new Map<string, Record<string, any>>();
  for (const group of Array.isArray(def?.fieldGroups) ? def!.fieldGroups : []) {
    if (group && typeof group.key === 'string' && !groups.has(group.key)) groups.set(group.key, group as Record<string, any>);
  }
  const groupOf = (section: Record<string, any>): string | undefined => {
    const key = typeof section?.group === 'string' ? section.group : typeof section?.name === 'string' ? section.name : undefined;
    return key !== undefined && groups.has(key) ? key : undefined;
  };
  const sectionList: Array<Record<string, any>> = Array.isArray(sections) ? (sections as Array<Record<string, any>>) : [];
  const sectionOfGroup = new Map<string, Record<string, any>>();
  for (const section of sectionList) {
    const key = groupOf(section);
    if (key !== undefined && !sectionOfGroup.has(key)) sectionOfGroup.set(key, section);
  }
  // objectstack#41075 — the entry of a group that places a table the page has.
  const tableEntryOf = (group: string): string | undefined => {
    if (!placesTable) return undefined;
    const entry = (groups.get(group) as { relatedList?: unknown } | undefined)?.relatedList;
    return typeof entry === 'string' && entry.length > 0 && placesTable(entry) ? entry : undefined;
  };
  const taken = new Set<string>();
  const tabKeys = new Set<string>();
  const tabs: FieldTabPlacement[] = [];
  for (const entry of declared) {
    const key = entry?.key;
    if (typeof key !== 'string' || key.length === 0 || tabKeys.has(key) || !Array.isArray(entry?.groups)) continue;
    const drawn: string[] = [];
    const slots: FieldTabPlacement['slots'] = [];
    for (const group of entry.groups as unknown[]) {
      if (typeof group !== 'string' || taken.has(group)) continue;
      const section = sectionOfGroup.get(group);
      const tableEntry = section ? undefined : tableEntryOf(group);
      if (!section && tableEntry === undefined) continue;
      taken.add(group);
      drawn.push(group);
      slots.push(section ? { section } : { group, entry: tableEntry! });
    }
    if (drawn.length === 0) continue;
    tabKeys.add(key);
    const first = groups.get(drawn[0])!;
    tabs.push({
      key,
      label: first.label ?? drawn[0],
      ...(typeof first.icon === 'string' && first.icon ? { icon: first.icon } : {}),
      sections: slots.flatMap((slot) => ('section' in slot ? [slot.section] : [])),
      slots,
    });
  }
  if (tabs.length === 0) return null;
  return {
    overview: sectionList.filter((section) => {
      const key = groupOf(section);
      return key === undefined || !taken.has(key);
    }),
    tabs,
  };
}

/** Rows on the first page of a body table (objectstack#27055, Target 8). */
export const BODY_TABLE_PAGE_SIZE = 10;

/**
 * The Details tab's body with the record's body tables placed in it
 * (objectstack#27055, Target 8; objectstack#27069):
 *
 *  - a body table some field group places — the group's `relatedList` names
 *    its relationship (a child object name, or `object.field`; the ONE
 *    reading is `relatedListEntryNames`) — is drawn at that group's position
 *    among the object's `fieldGroups`: after the sections of the groups
 *    declared before it, before those declared after it. Such a group holds
 *    no fields (the spec refuses one that does), so it is a position, never a
 *    section of its own. A group only POSITIONS a body table: only the
 *    lists in `bodies` are placed, and a side card is never among them (objectstack#27478:
 *    the spec refuses a group naming a side card or a hidden list; a plain
 *    master-detail list a group names is a body table because the group names
 *    it, objectstack#35889, by the same `isBodyTableRelationship` the host
 *    computes `isBody` with);
 *  - every other body table (a host-supplied `isBody` list no group places;
 *    since objectstack#35889 / objectstack#41413 a list is a body table only
 *    where a group places it) goes AFTER the field sections the record page
 *    draws open (objectstack#35742: the record's own fields first, then its
 *    body tables — 「主记录的字段分组 → 主从子表」; on the default
 *    page both sit directly under the header, which draws no stage bar and
 *    no key fields), stacked in the order given — the parent's
 *    `relatedLists`, then the derived order. The sections drawn CLOSED that
 *    trail the last open one (a group whose collapse is `collapsed`, an
 *    enumerated section that is `collapsible` and `defaultCollapsed`) follow
 *    the tables: common fields before the tables, the fields an author tucked
 *    away after them ({@link sectionDrawnClosed}). The declared order of the
 *    sections is never changed — a closed section between two open ones stays
 *    between them — and when no section is drawn open the tables follow every
 *    section, so the record's own fields always lead. With no section at all
 *    the details node leads (it draws the object's highlight fields) and the
 *    tables follow it. (objectstack#27069 drew them after the FIRST section,
 *    objectstack#35597 before every section.)
 *
 * The details node is split around the tables: each run of consecutive
 * sections is one `record:details`. A section names its group by `group` (the
 * spec's reference form) or by `name` (a resolved section); the ungrouped
 * bucket names none and stays after every declared group.
 */
export function bodyTablePlacement(
  def: ObjectDefLike | undefined,
  sections: BuildPageOptions['sections'],
  hideFields: string[] | undefined,
  bodies: any[],
): any[] {
  if (bodies.length === 0) return [buildDefaultDetails(def, sections, hideFields)];
  const resolved = resolveDetailSections(def, sections) ?? [];

  // The declared groups in order, and the position of each group that places
  // a body table.
  const groups = Array.isArray(def?.fieldGroups) ? def!.fieldGroups : [];
  const groupIndex = new Map<string, number>();
  const placingGroups: Array<{ index: number; entry: string }> = [];
  groups.forEach((group, index) => {
    if (!group || typeof group.key !== 'string') return;
    if (!groupIndex.has(group.key)) groupIndex.set(group.key, index);
    const entry = (group as { relatedList?: unknown }).relatedList;
    if (typeof entry === 'string' && entry.length > 0) placingGroups.push({ index, entry });
  });
  const placedAt = (node: any): number | null => {
    const p = { ...node, ...(node?.properties ?? {}) };
    if (typeof p.objectName !== 'string' || typeof p.relationshipField !== 'string') return null;
    const list = { childObject: p.objectName, referenceField: p.relationshipField };
    const group = placingGroups.find(({ entry }) => relatedListEntryNames(entry, list));
    return group ? group.index : null;
  };
  const placed = bodies
    .map((node, order) => ({ node, order, at: placedAt(node) }))
    .filter((b): b is { node: any; order: number; at: number } => b.at !== null)
    .sort((a, b) => a.at - b.at || a.order - b.order);
  const unplaced = bodies.filter((node) => placedAt(node) === null);
  const sectionGroupIndex = (section: Record<string, any>): number => {
    const key = typeof section?.group === 'string' ? section.group : typeof section?.name === 'string' ? section.name : undefined;
    const index = key !== undefined ? groupIndex.get(key) : undefined;
    return index ?? Number.POSITIVE_INFINITY;
  };

  // objectstack#35742 — the unplaced tables follow the last section drawn
  // open; every section after it is drawn closed and follows the tables. No
  // open section: the tables follow every section.
  const closed = sectionDrawnClosed(def);
  let lastOpen = -1;
  resolved.forEach((section, index) => {
    if (!closed(section)) lastOpen = index;
  });
  const tablesAt = lastOpen === -1 ? resolved.length : lastOpen + 1;

  if (placed.length === 0 && tablesAt === resolved.length) {
    return [buildDefaultDetails(def, sections, hideFields), ...bodies];
  }

  // Lay the sections and the tables out in one sequence, then fold each run
  // of consecutive sections into one details node.
  type Slot = { section: Record<string, any> } | { table: any };
  const slots: Slot[] = [];
  let next = 0;
  const flushPlacedBefore = (index: number) => {
    while (next < placed.length && placed[next].at < index) slots.push({ table: placed[next++].node });
  };
  resolved.forEach((section, index) => {
    flushPlacedBefore(sectionGroupIndex(section));
    if (index === tablesAt) for (const node of unplaced) slots.push({ table: node });
    slots.push({ section });
  });
  if (tablesAt === resolved.length) for (const node of unplaced) slots.push({ table: node });
  while (next < placed.length) slots.push({ table: placed[next++].node });

  const out: any[] = [];
  let run: Array<Record<string, any>> = [];
  const closeRun = () => {
    if (run.length > 0) out.push(buildDefaultDetails(def, run, hideFields));
    run = [];
  };
  for (const slot of slots) {
    if ('section' in slot) run.push(slot.section);
    else {
      closeRun();
      out.push(slot.table);
    }
  }
  closeRun();
  // No section at all: the details node still leads (it draws the object's
  // highlight fields, `resolveDetailSections`' rule 3).
  if (resolved.length === 0) out.unshift(buildDefaultDetails(def, sections, hideFields));
  return out;
}

/**
 * Sub-builder: the `page:tabs` node. Emits the 概览 tab (value `details`),
 * always first, then the object's field tabs, one tab per ordinary related
 * list, the Attachments tab,
 * the Approvals tab and the Timeline tab (the one stream, objectstack#27055:
 * field changes join it under its Changes filter, so there is no History
 * tab), each after the first only when the options give it content
 * (objectstack#35595). The order is stable: Timeline sits last for every
 * object (objectstack#34590).
 *
 * Useful for slotted authors who want to add a custom tab — they can
 * call `buildDefaultTabs(def, opts)` and splice their tab into
 * `.items[]`.
 */
export function buildDefaultTabs(
  def: ObjectDefLike | undefined,
  options: Pick<BuildPageOptions,
    'sections' | 'related' | 'highlightFields' | 'statusField' | 'hideAttachments' | 'approvals' | 'hideDiscussion'
  > & {
    /**
     * The Timeline tab's content (objectstack#27055); `buildDefaultPageSchema`
     * passes the `discussion` slot here. Absent: the default stream, unless
     * `hideDiscussion` or the object's stream has no source (objectstack#36693).
     */
    timeline?: any[];
  } = {},
): any {
  return synthTabs(def, options);
}

type DefaultTabsOptions = NonNullable<Parameters<typeof buildDefaultTabs>[1]>;

/**
 * {@link buildDefaultTabs}' body.
 *
 * The Details body draws every field the object's groups hold, the highlight
 * fields and the stage field included (objectstack#35849): the groups an
 * author configured read the same in view and in edit, and nothing the page
 * draws elsewhere is taken out of them. A builder who does not want a field
 * twice leaves it out of `highlightFields` or out of the group.
 */
function synthTabs(
  def: ObjectDefLike | undefined,
  options: DefaultTabsOptions,
): any {
  // Every tab carries a STABLE, semantic `value` (objectui#2257): the active
  // tab is URL-addressable (`?tab=<value>`, ADR-0054 C3), so values must
  // survive related lists being added/removed — an index-derived value
  // (`tab-2`) would silently point at a different tab after a schema change.
  const relatedNode = (rel: NonNullable<BuildPageOptions['related']>[number], defaultLimit?: number) =>
    componentNode('record:related_list', {
      title: rel.title,
      objectName: rel.objectName,
      relationshipField: rel.relationshipField,
      ...(rel.columns ? { columns: rel.columns } : {}),
      ...(rel.recordLink ? { recordLink: rel.recordLink } : {}),
      ...(rel.limit ? { limit: rel.limit } : defaultLimit ? { limit: defaultLimit } : {}),
      ...(rel.icon ? { icon: rel.icon } : {}),
      // objectui#5795. Emitted only when the host actually supplied one, for
      // the reason every sibling key here is: a `sort: undefined` written
      // onto the node is a different fact from "the author said nothing",
      // and it is the one a later liveness audit would read.
      ...(rel.sort ? { sort: rel.sort } : {}),
      // objectui#4664 — same emit-only-when-supplied rule as `sort` above,
      // and for the same reason. The tab strip's count probe reads this key
      // off the node it is badging, so emitting it is also what keeps the
      // badge and the rows asking one question.
      ...(rel.filter ? { filter: rel.filter } : {}),
    });
  // objectstack#41414 — a body table (the overview's, or a field tab's) reads
  // the placing group's `tableColumns` where the host supplied them; the
  // list's tab keeps `columns`.
  const asBodyTable = (rel: NonNullable<BuildPageOptions['related']>[number]) =>
    Array.isArray(rel.tableColumns) && rel.tableColumns.length > 0 ? { ...rel, columns: rel.tableColumns } : rel;
  // objectstack#27055, Target 8 — a list that is the record's own body
  // (`isBody`, else `isPrimary`) is a table section of the Details tab, after
  // the record's own open field sections (objectstack#35742); every
  // other list is a tab of its own (objectstack#35595). Body tables keep the
  // order the host passed (the object's `relatedLists`, then the derived
  // order — objectstack#27069), unless a field group places one
  // (`bodyTablePlacement`).
  const related = Array.isArray(options.related) ? options.related : [];
  const isBody = (rel: (typeof related)[number]) => rel.isBody ?? rel.isPrimary === true;
  // objectstack#41075 (ruling 7725445217) — the body tables a field group's
  // entry names (`relatedListEntryNames`, the one reading), in the order
  // passed: only a list the overview would draw as a body table moves, so the
  // overview and the field tab read the same lists.
  const listsNamedBy = (entry: string) =>
    related.filter(
      (rel) =>
        isBody(rel) &&
        relatedListEntryNames(entry, { childObject: rel.objectName, referenceField: rel.relationshipField, byFieldOnly: rel.byFieldOnly }),
    );
  // objectstack#37802 — the object's field tabs (`fieldTabs`, ADR-0085's Note
  // of 2026-11-27) take their groups' sections out of the overview, and sit
  // right after it, in declared order, before every related and built-in tab.
  // objectstack#41075 — a tab naming a group that places a related table
  // draws that child's table there instead: the table leaves the overview, and
  // the child's own related-list tab (`keepsTab`, or a side list) merges into
  // the field tab, so the child has one tab. A list named by two placing
  // groups is drawn once, in the first.
  const fieldTabs = fieldTabPlacement(
    def,
    resolveDetailSections(def, options.sections),
    (entry) => listsNamedBy(entry).length > 0,
  );
  const inFieldTab = new Set<(typeof related)[number]>();
  const tablesOfSlot = new Map<FieldTabPlacement['slots'][number], Array<(typeof related)[number]>>();
  for (const tab of fieldTabs?.tabs ?? []) {
    for (const slot of tab.slots) {
      if (!('entry' in slot)) continue;
      const lists = listsNamedBy(slot.entry).filter((rel) => !inFieldTab.has(rel));
      for (const rel of lists) inFieldTab.add(rel);
      tablesOfSlot.set(slot, lists);
    }
  }
  // objectstack#48062 — a table a group places is that group's whole content,
  // so the group's `visibleWhen` gates the table. The node names its group
  // (`placingGroup`, internal: no key of the block, never authored), and the
  // block judges the group's rule as a group of fields is judged
  // (`placedTableAdmitted`), not as a page node's own `visibleWhen`. Only the
  // placed table is gated; the list's own tab (`keepsTab`) is not the group.
  const tableGroups = (def?.fieldGroups ?? []) as Array<{ key?: string; relatedList?: unknown; visibleWhen?: unknown }>;
  const placedTable = (rel: (typeof related)[number], group: (typeof tableGroups)[number] | undefined) => {
    const node = relatedNode(asBodyTable(rel), BODY_TABLE_PAGE_SIZE);
    return group?.visibleWhen == null ? node : { ...node, placingGroup: group.key };
  };
  const bodies = related
    .filter((rel) => isBody(rel) && !inFieldTab.has(rel))
    .map((rel) =>
      placedTable(
        rel,
        tableGroups.find(
          (group) =>
            typeof group?.relatedList === 'string' &&
            relatedListEntryNames(group.relatedList, { childObject: rel.objectName, referenceField: rel.relationshipField }),
        ),
      ),
    );
  // objectstack#35889 (item 4) — a body table a field group of this object
  // MAKES one (`keepsTab`, set by the host for a list a group names) keeps
  // its tab too, with its count: the group adds it to the overview, it does
  // not take it off the tab row. A body table without `keepsTab` is body-only.
  const sides = related.filter((rel) => (!isBody(rel) || rel.keepsTab === true) && !inFieldTab.has(rel));
  // objectstack#35595 — the first tab is 「概览」 (the token the tab strip
  // localizes as `detail.recordTabOverview`); its value stays `details`, the
  // URL token a `?tab=` link already names.
  // objectstack#37802 — the field tabs (placed above) leave the overview the
  // rest: the groups no tab names, the ungrouped fields, the body tables no
  // tab takes (the host draws the approval band and the meta line there).
  // Every group moved out leaves an overview of its tables and
  // an empty field body (`@objectstack/lint` warns of that declaration).
  // objectstack#41400 — a long-text field (markdown / richtext / html) is
  // drawn in its group like any other field: its type makes no tab. A field
  // gets a tab of its own only where the object declares one, a `fieldTabs`
  // entry naming the field's own group (above).
  // A field tab that takes only tables leaves every section where it was.
  const overviewChildren = !fieldTabs || !fieldTabs.tabs.some((tab) => tab.sections.length > 0)
    ? bodyTablePlacement(def, options.sections, undefined, bodies)
    : fieldTabs.overview.length > 0
      ? bodyTablePlacement(def, fieldTabs.overview, undefined, bodies)
      : [componentNode('record:details', { sections: [] }), ...bodies];
  const items: any[] = [
    {
      label: 'Overview',
      value: 'details',
      children: overviewChildren,
    },
  ];
  for (const tab of fieldTabs?.tabs ?? []) {
    // objectstack#41075 — the tab's body in its groups' order: each run of
    // field groups is one `record:details`, each placing group its table(s),
    // drawn as the record's body tables are (`BODY_TABLE_PAGE_SIZE`).
    const children: any[] = [];
    let run: Array<Record<string, any>> = [];
    const closeRun = () => {
      if (run.length > 0) children.push(componentNode('record:details', { sections: run }));
      run = [];
    };
    for (const slot of tab.slots) {
      if ('section' in slot) {
        run.push(slot.section);
        continue;
      }
      closeRun();
      const placing = tableGroups.find((group) => group?.key === slot.group);
      for (const rel of tablesOfSlot.get(slot) ?? []) children.push(placedTable(rel, placing));
    }
    closeRun();
    if (children.length === 0) continue;
    // A tab led by a placing group with no label of its own is titled by the
    // table it leads with (the list's title, the child's plural label).
    const lead = tab.slots[0];
    const leadGroup = 'entry' in lead
      ? (def?.fieldGroups ?? []).find((group) => group?.key === lead.group)
      : undefined;
    const leadTitle = 'entry' in lead && leadGroup?.label == null
      ? tablesOfSlot.get(lead)?.[0]?.title
      : undefined;
    items.push({
      label: leadTitle ?? tab.label,
      value: `${RECORD_PAGE_FIELD_TAB_PREFIX}${tab.key}`,
      ...(tab.icon ? { icon: tab.icon } : {}),
      children,
    });
  }
  // objectstack#35595 — EVERY ordinary related list is a tab of its own, in
  // the order the host passed (the object's `relatedLists`, then the derived
  // order), whether or not it has records: one table, one tab, one count. The
  // value is `related:<object>.<field>`, the list's relationship id, so two
  // lists over one child object stay two tabs. A tab merging several tables
  // is an authored page's (it carries no count, `page:tabs`). Then
  // Attachments, Approvals and the timeline stream, each its own tab
  // (objectstack#34590 kept the stream last). The stream tab's token is
  // `Activity stream`, which the strip reads as `detail.timeline` (「动态」); a
  // bare `Timeline` is an author's word.
  const timeline = options.timeline ?? (options.hideDiscussion || !streamHasSource(def) ? [] : [buildDefaultTimeline()]);
  for (const rel of sides) {
    items.push({
      label: rel.title ?? rel.objectName,
      value: `related:${rel.objectName}.${rel.relationshipField}`,
      children: [relatedNode(rel)],
    });
  }
  // Attachments (objectstack#4358) — for `enable.files: true` objects; the
  // tab strip's count badge reads the `record:attachments` node.
  if (def?.enable?.files === true && !options.hideAttachments) {
    items.push({ label: 'Attachments', value: 'attachments', children: [buildDefaultAttachments()] });
  }
  // Approvals tab (objectui#3461) — emitted only when the host reports the
  // record actually HAS approval requests, so approval-free records carry no
  // dead tab. The English label localizes in the tab strip, which reads the
  // pack key for a well-known token (`detail.approvalsPanelTitle` → 审批 /
  // 承認 / Aprobaciones …) — objectui#4645.
  if (options.approvals) {
    items.push({
      label: 'Approvals',
      value: 'approvals',
      ...(options.approvals.count != null ? { count: options.approvals.count } : {}),
      children: [componentNode('record:approvals', { ...(options.approvals.node || {}) })],
    });
  }
  // objectstack#34590 — the 动态 tab closes the strip.
  if (timeline.length > 0) items.push({ label: 'Activity stream', value: 'timeline', children: timeline });
  return componentNode('page:tabs', {
    items: arrangeDeclaredTabs(def?.relatedLists, items, readRelatedListsArrangement(def)?.unlisted, sides),
  });
}

/** The tab value each built-in tab name draws (objectstack#35897). */
const BUILTIN_TAB_VALUES: Readonly<Record<RecordPageBuiltinTab, string>> = {
  sys_attachment: 'attachments',
  sys_approval_request: 'approvals',
  sys_activity: 'timeline',
};

/**
 * objectstack#35897 — the object's declared `relatedLists` arranges the tabs
 * after the overview. Absent or empty: `items` exactly as built (every list,
 * then attachments, approvals, the stream), unless `unlistedTabs` is
 * `'hidden'`, which says the empty list is a declared one. Declared:
 *
 *  - each tab sits at the first entry naming it: a related tab at the entry
 *    naming its relationship (`related:<object>.<field>`), a built-in at its
 *    object name (`sys_attachment`, `sys_approval_request`, `sys_activity`);
 *  - the attachments tab is drawn only when listed (it still needs
 *    `enable.files`, decided above);
 *  - an unlisted approvals tab follows every listed tab, and an unlisted
 *    stream closes the strip, so leaving either out never hides it;
 *  - a related tab no entry names (a list another package brings and does
 *    not place, objectstack#35901, or a host that did not filter it) sits at
 *    the end of the tabs: after the listed tabs, before a trailing run of
 *    listed approvals / stream tabs, in the order passed.
 *
 * `unlistedTabs` (ADR-0146 D10, `unlisted` of the served read's
 * `_relatedListsArrangement` decoration; `undefined` for every object
 * without it). `'shown'`: the list is the base's paired `.custom` package's,
 * laid over an object that declared none, so every tab the automatic list
 * showed still shows. The one difference here: an unlisted attachments tab is
 * drawn too, at the end of the tabs after the unlisted related ones.
 * `'hidden'`: the list is laid over a declared one, and stays a declared list
 * when it is EMPTY (the environment hid every tab of it): the tabs follow the
 * declared rules above with no entry naming any, so an unlisted attachments
 * tab is not drawn.
 *
 * `'*'` (objectstack#41411, the spec's `RELATED_LISTS_REMAINDER`): every
 * related tab no entry names sits at that entry, in the order passed (a list
 * another package brings and does not place included), and an unlisted
 * attachments tab is drawn as the undeclared page draws it, after the listed
 * tabs (beside unlisted approvals, in build order). So `['*']` keeps `items`
 * in the order built.
 *
 * Which related lists exist is the host's: `deriveRelatedLists` drops the
 * unlisted side lists. `related` is the side lists as passed: a pointer list
 * flagged `byFieldOnly` sits at its `child.field` entry, never at the bare
 * child's (objectstack#41112). A pure, stable reorder of the tabs already built.
 */
function arrangeDeclaredTabs(
  declared: readonly unknown[] | undefined,
  items: any[],
  unlistedTabs?: 'shown' | 'hidden',
  related: ReadonlyArray<{ objectName: string; relationshipField: string; byFieldOnly?: boolean }> = [],
): any[] {
  const entries = Array.isArray(declared) ? declared : [];
  if (entries.length === 0 && unlistedTabs !== 'hidden') return items;
  const unlistedShown = unlistedTabs === 'shown';
  const [overview, ...tabs] = items;
  const names = entries.map((entry) => relatedListEntryName(entry));
  const unlisted = names.length;
  // objectstack#41411 — the remainder entry `'*'`, or -1.
  const remainder = relatedListsRemainderIndex(entries);
  // objectstack#35901 — the end of the tabs, for a related tab no entry names
  // (a list another package brings and does not place): before a trailing run
  // of listed approvals / stream tabs, which close the strip.
  let tail = names.length;
  while (tail > 0 && (names[tail - 1] === 'sys_approval_request' || names[tail - 1] === 'sys_activity')) tail -= 1;
  const unlistedRelated = remainder !== -1 ? remainder : tail < names.length ? tail - 0.5 : unlisted;
  const rank = (tab: any): number | null => {
    const value = typeof tab?.value === 'string' ? tab.value : '';
    // objectstack#37802 — a field tab is not a related list: no entry places
    // it, and it stays right after the overview, in declared order.
    if (value.startsWith(RECORD_PAGE_FIELD_TAB_PREFIX)) return -1;
    const builtin = (Object.keys(BUILTIN_TAB_VALUES) as RecordPageBuiltinTab[])
      .find((name) => BUILTIN_TAB_VALUES[name] === value);
    if (builtin) {
      const at = names.indexOf(builtin);
      if (at !== -1) return at;
      if (builtin === 'sys_attachment') return remainder !== -1 ? unlisted : unlistedShown ? unlistedRelated : null;
      return builtin === 'sys_activity' ? unlisted + 1 : unlisted;
    }
    if (value.startsWith('related:')) {
      const id = value.slice('related:'.length);
      const dot = id.indexOf('.');
      const childObject = id.slice(0, dot);
      const referenceField = id.slice(dot + 1);
      // objectstack#41112 — the tab's own list, so a pointer list only
      // `child.field` names is ranked by the one reading the derivation uses.
      const byFieldOnly = related.some((rel) => rel.byFieldOnly === true
        && rel.objectName === childObject && rel.relationshipField === referenceField);
      const list = { childObject, referenceField, byFieldOnly };
      const at = names.findIndex((name) => name !== undefined && !isRecordPageBuiltinTab(name) && relatedListEntryNames(name, list));
      return at === -1 ? unlistedRelated : at;
    }
    return unlisted;
  };
  const ranked = tabs
    .map((tab, index) => ({ tab, index, rank: rank(tab) }))
    .filter((entry): entry is { tab: any; index: number; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  return [overview, ...ranked.map((entry) => entry.tab)];
}

/**
 * Sub-builder: the inline `record:discussion` footer slot. The synthesized
 * page no longer emits it (objectstack#27055: the timeline stream carries the
 * discussion); kept for slotted authors composing one.
 */
export function buildDefaultDiscussion(): any {
  return componentNode('record:discussion');
}

/**
 * objectstack#36693 — whether the default record page's activity stream has a
 * source to draw. The stream merges three, each switched by the object
 * (`buildDefaultTimeline`): the discussion (`enable.feeds`, opt-out), the
 * activity (`enable.activities`, opt-out) and the field changes
 * (`enable.trackHistory`, opt-in; a field's own `trackHistory` /
 * `fieldHistory` only decide whether a change shows its values). With all
 * three off the 动态 tab would be empty, so the synthesizer leaves it out, the
 * way the Attachments tab follows `enable.files`. A `relatedLists` entry
 * `'sys_activity'` does not bring it back (`arrangeDeclaredTabs` only places
 * tabs that were built). An authored page, or an authored `discussion` slot,
 * draws what its author placed.
 */
function streamHasSource(def: ObjectDefLike | undefined): boolean {
  const enable = def?.enable;
  return enable?.feeds !== false || enable?.activities !== false || enable?.trackHistory === true;
}

/**
 * Sub-builder: the timeline stream (objectstack#27055, Target 3) — ONE
 * `record:activity` merging the discussion (`enable.feeds`), the activity
 * (`enable.activities`, `sys_activity`) and the field changes
 * (`trackHistory`), the composer on top. On the default record page the
 * block draws its stream face (filter chips 全部 / 活动 / 讨论 / 变更, compact
 * system lines); its keys are the spec's own `record:activity` inputs:
 * completed tasks shown (a stream shows what happened), replies and
 * reactions on.
 */
export function buildDefaultTimeline(): any {
  return componentNode('record:activity', {
    showCompleted: true,
    enableThreading: true,
    enableReactions: true,
  });
}

/**
 * Sub-builder: the `record:attachments` panel (objectstack-ai/objectstack#2727). Emitted only when the
 * object opts in via `enable.files: true` — the same gate the server enforces
 * on `sys_attachment` rows (403 FILES_DISABLED otherwise).
 */
export function buildDefaultAttachments(): any {
  return componentNode('record:attachments');
}

/**
 * Synthesize the canonical Page schema for an object's default detail
 * page.
 *
 * Shape:
 *   { type:'record', template:'default', regions:[ { name:'main',
 *     components: [page:header, <highlights slot>?,
 *     page:tabs, record:discussion?] } ] }
 *   For `enable.files: true` objects the tabs node carries a peer
 *   Attachments tab (`record:attachments` — objectstack#4358).
 *
 * Notes:
 *   - The `record:details` tab content is registered separately and
 *     internally still defers to DetailView for actual field
 *     rendering (see record-details.tsx). When Phase G fully extracts
 *     DetailSection into a `record:section` renderer, this synthesis
 *     output won't need to change — only the inner record:details
 *     implementation will swap.
 *   - We DO NOT emit `record:related_list` here because related list
 *     metadata is not on `objectDef`; that wiring lives in the related
 *     adapter and remains the author's job until a follow-up phase
 *     exposes it through the synthesizer.
 */
export function buildDefaultPageSchema(
  def: ObjectDefLike | undefined,
  options: BuildPageOptions = {},
): any {
  const slots = options.slots || {};
  const components: any[] = [];

  // 1) Header slot. When no header override is set, fold any
  //    `headerActions` into the header itself so PageHeaderRenderer
  //    renders custom + system actions side-by-side in a single row
  //    (avoids the floating `record:quick_actions` overlay colliding
  //    with the system Edit/Share/Delete cluster).
  if ('header' in slots && slots.header !== undefined) {
    components.push(...toNodeArray(slots.header));
  } else {
    components.push(buildDefaultHeader(def, { actions: options.headerActions }));
  }

  // 2) Header action bar — only emitted as a separate node when an
  //    explicit `actions` slot override is provided. Otherwise actions
  //    are merged into the header above.
  if ('actions' in slots && slots.actions !== undefined) {
    components.push(...toNodeArray(slots.actions));
  }

  // 2.5) Alerts slot — rendered between the header/actions row and the
  //      highlights strip. No default emission; only renders when the
  //      page explicitly provides alerts (e.g. unverified-email banner,
  //      "record is locked" notice). The `record:alert` renderer handles
  //      its own visibility predicate and dismiss persistence.
  if ('alerts' in slots && slots.alerts !== undefined) {
    components.push(...toNodeArray(slots.alerts));
  }

  // 3) Highlights slot. The default page draws no strip (objectstack#35891,
  //    the maintainer's 2026-11-20 「把阶段条和关键字段条去掉」): the stage is
  //    the header's status tag, which opens a menu to move it, and the
  //    highlight fields stay in their groups (objectstack#35849).
  //    `buildDefaultHighlights` and the two blocks are kept, so an authored
  //    `highlights` slot, or an authored page, still places a strip and a path.
  if ('highlights' in slots && slots.highlights !== undefined) {
    components.push(...toNodeArray(slots.highlights));
  }

  // The timeline stream's content (objectstack#27055): an authored
  // `discussion` slot replaces it; `hideDiscussion` drops it, and so does an
  // object whose stream has no source (objectstack#36693, `streamHasSource`).
  const timeline =
    'discussion' in slots && slots.discussion !== undefined
      ? toNodeArray(slots.discussion)
      : options.hideDiscussion || !streamHasSource(def)
        ? []
        : [buildDefaultTimeline()];

  // 4) Tabs — always the synthesized strip (the `tabs` slot that replaced
  //    it retired, objectstack#27053). A `details` slot is spliced into the
  //    Details tab body; the other tabs stay synthesized.
  if ('details' in slots && slots.details !== undefined) {
    const detailsBody = toNodeArray(slots.details);
    const tabsNode = synthTabs(def, {
      sections: options.sections,
      related: options.related,
      approvals: options.approvals,
      hideAttachments: options.hideAttachments,
      hideDiscussion: options.hideDiscussion,
      timeline,
    });
    // Replace the first tab's children (Details) with the override. The items
    // live in the node's `properties` bag — the canonical carrier per
    // ADR-0089 D3a (see `componentNode`).
    const tabItems = tabsNode.properties?.items;
    if (Array.isArray(tabItems) && tabItems.length > 0) {
      tabItems[0] = { ...tabItems[0], children: detailsBody };
    }
    components.push(tabsNode);
  } else {
    components.push(synthTabs(def, {
      sections: options.sections,
      related: options.related,
      approvals: options.approvals,
      hideAttachments: options.hideAttachments,
      hideDiscussion: options.hideDiscussion,
      timeline,
    }));
  }

  // ADR-0085 (objectstack#27055): the synthesized page has ONE region. The
  // opt-in reference rail and the `rightRail` slot that used to add an
  // `aside` here are gone; an authored page places `record:reference_rail`
  // itself.
  const regions: any[] = [
    {
      name: 'main',
      width: 'full',
      components,
    },
  ];

  return {
    type: 'record',
    pageType: 'record',
    object: def?.name,
    // `default`, not `full-width`: the spec's `PageSchema.template` names four
    // layouts and retires `full-width` by name (its replacement is `default`),
    // so a Studio seed carrying it is refused at save. Both names were drawn
    // by the same renderer component, which `default` still names, so the
    // seed lays out unchanged (objectui#12476 dropped `full-width`).
    template: 'default',
    regions,
  };
}
