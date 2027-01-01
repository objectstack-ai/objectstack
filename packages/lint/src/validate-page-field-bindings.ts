// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078 — completeness] Field-reference integrity for page components
 * (issue #3583, assessment R3).
 *
 * `PageComponent.properties` is `z.record(z.string(), z.unknown())` — an
 * untyped bag. The typed prop schemas exist (`ComponentPropsMap` in
 * `@objectstack/spec/ui`) but nothing validates `properties` against them, so
 * every field name a component references ships exactly as typed. The HotCRM
 * audit found KPI cards and page headers bound to fields the object does not
 * have; each renders blank or falls back, and nothing reports the miss.
 *
 * Field-existence lint already exists for forms (`FORM_FIELD_UNKNOWN`),
 * semantic roles, and flow templates. This is the same check for pages.
 *
 * ── Two grades, by what the miss does (#44030) ──────────────────────────
 *
 * A name that reaches the block's READ (a column, a filter, a grouping level,
 * an aggregated field) is an `error`: the server answers an unknown name
 * `400 INVALID_FIELD`, so the block shows an error in place of its records. A
 * name only the renderer looks up is a `warning`: the block still draws, with
 * nothing in that place. {@link PAGE_BLOCK_FIELD_SLOTS} records which is which,
 * property by property, as measured in the running Console; a property nobody
 * measured as breaking is a warning. The member runs on a `page` write as well
 * as at `os validate`, so the errors refuse the save and the warnings return as
 * its advisories. The two findings on a section heading's `count.field` are the
 * one difference between the doors: errors at `os validate`, `os lint` and
 * `os build`, advisories at the save, because the section still draws.
 *
 * ── Which object a component binds ──────────────────────────────────────
 *
 * `dataSource.object` → `properties.object` → the page's `object`. A per-element
 * `dataSource` exists precisely so one page can bind several objects, and the
 * `element:*` family declares its own `object`; both must win over the page's.
 *
 * ── Why a hand-written descriptor table ─────────────────────────────────
 *
 * `ComponentPropsMap` cannot drive this rule: a Zod schema does not say which
 * of its `z.string()` props is a FIELD NAME (`RecordPathProps.statusField` and
 * `ElementImagePropsSchema.alt` are both plain strings), and the type universe is
 * open anyway — `PageComponent.type` is `z.union([PageComponentType,
 * z.string()])`, so unregistered types like `record:line_items` parse and are
 * authored in the wild. The table below names the field-bearing props
 * explicitly; an unknown component type is SKIPPED silently, never flagged.
 *
 * The table once also covered shapes the props schemas did not describe but
 * real pages authored anyway (`record:details` `sections[].fields[]` /
 * `hideFields[]`, the record picker's `labelField`). #5611 and #5775 settled
 * those the other way — the delivered shape got declared — so today every prop
 * this table names is a live (non-retired) key on its `ComponentPropsMap`
 * schema, and `component-field-specs-liveness.test.ts` pins that: a future
 * retirement that forgets this table turns that test red instead of leaving a
 * tombstoned key listed here as if it were still-valid spelling (commit cd584d559).
 *
 * ── Shared with the react page surface ──────────────────────────────────
 *
 * A `kind:'react'` page authors the SAME components, one surface over, as JSX
 * props instead of a `properties` bag (`<RecordHighlights fields={…}>`). The
 * extraction and the check are therefore exported — `COMPONENT_FIELD_SPECS`,
 * {@link componentFieldRefs}, {@link relatedListFieldRefs},
 * {@link indexObjectFields}, {@link checkFieldRefs} — and
 * `validate-react-page-props` runs them on the parsed JSX (#4340). Same table,
 * same skips, same rule id: the two surfaces agree on what counts as a field by
 * construction rather than by two lists that happen to match, which is the
 * drift #4330 had just finished removing from the system-field lists.
 *
 * ── Stored page sorts are not read here (#30093) ─────────────────────────
 *
 * A page `sort` is not a binding a renderer skips: it lowers into the list
 * door's ORDER BY, which answers an unknown name `400 INVALID_SORT` on the
 * first load and every load after it. So every page sort slot (a component's
 * `dataSource.sort`, a related list's `sort` and `parentDataSource.sort`, each
 * sort-carrying block's own `sort`, `interfaceConfig.sort`, an app page's
 * `record.sort`) is judged by `validateSortableFields`, under this family's
 * ids: `page-field-unknown` at `error`, `page-field-unprovisioned` at
 * `warning`. That member is the one the page publish door runs, so the miss
 * refuses the save instead of publishing a page that breaks on its first read.
 * Until #30093 this walk read two of those slots at `warning` and the rest
 * were read by nothing. The react surface's sort props are not page metadata
 * slots and keep their own reading in `validate-react-page-props`.
 */

export const PAGE_FIELD_UNKNOWN = 'page-field-unknown';
/**
 * [#8340] The reference RESOLVES to a registry-injected system column — so
 * {@link PAGE_FIELD_UNKNOWN} is right to stay silent — but the bound object is
 * ADR-0015 `external`, where the platform registers the anchor and provisions
 * no storage behind it. Always `warning`, on both consequences and including
 * the `queried` one that gates for a genuinely missing column: the existence
 * question has a closed oracle here and the provenance question does not (this
 * pass cannot see the remote schema, only that the platform stores nothing) —
 * #8116's severity reasoning, unchanged.
 */
export const PAGE_FIELD_UNPROVISIONED = 'page-field-unprovisioned';
/**
 * [#13855] A section's `group` names a field group the bound object does not
 * declare. The reference form inherits the section's whole membership from that
 * group, so a dangling key leaves the section with no members and it does not
 * render at all. Always `warning` — see `object-field-groups.ts` for why this
 * sits with the family's advisory findings rather than gating.
 */
export const PAGE_SECTION_GROUP_UNKNOWN = 'page-section-group-unknown';
/**
 * [#23013] A section's `count.field` resolves to a declared field that holds
 * ONE value, so the heading's `{{ count }}` can only ever read 0 or 1. The key
 * counts a multi-value field's values (`isMultiValueField`, the spec's one
 * answer to that question), and a count over a scalar renders a confident
 * number that means nothing — so this gates (`error`), like the existence
 * miss on the same key (`page-field-unknown`, `counted`). [#44030] A page save
 * is not refused over either: there both are `warning`
 * ({@link PageFieldBindingsOptions}).
 */
export const PAGE_SECTION_COUNT_NOT_MULTI_VALUE = 'page-section-count-not-multi-value';

export type PageFieldSeverity = 'error' | 'warning';

export interface PageFieldFinding {
  /** What the miss does decides it; see {@link FieldRefConsequence}. */
  severity: PageFieldSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `page "task_detail" · record:highlights`. */
  where: string;
  /** Config path, e.g. `pages[0].regions[1].components[0].properties.fields[2]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /** Names the user-facing sentence fills in (`finding-user-text.ts`); set on a page warning only. */
  userTextParams?: UserTextParams;
}

export interface PageFieldBindingsOptions {
  /**
   * The type of the per-write snapshot being judged; absent on a whole stack.
   * Set, the two findings on a section's `count.field` are advisories: the
   * section draws with 0 or 1 in its heading, and no read breaks.
   */
  runtimeWriteType?: string;
}

import type { UserTextParams } from './finding-user-text.js';
import { walkPageComponents, type AnyRec } from './page-walk.js';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { recordLinkFieldOf, recordLinkHint, recordLinkRefusal } from './related-list-record-link.js';
import { FILTER_FIELD_COMPARISON_REFUSED, fieldComparisonRefusal } from './filter-field-comparison.js';
import { filterGroupRules, ruleComparedWith, walkFilterFieldKeys } from './filter-walk.js';
// Real pages DO reference registry-injected columns — e.g. `sys_user.page.ts`
// lists `created_at` in a related-list's columns — so the shared set is load-
// bearing here, not merely defensive.
import {
  SYSTEM_FIELDS,
  indexUnprovisionedAnchors,
  unprovisionedAnchorCause,
  unprovisionedAnchorFix,
} from './system-fields.js';
// [#13855] The field-group reference question, shared with `validate-form-layout`
// so both layout escape hatches resolve a `section.group` against one index.
import {
  checkSectionGroupRefs,
  indexObjectFieldGroups,
  sectionGroupRefs,
  type SectionGroupRef,
} from './object-field-groups.js';
import { indexObjectGraph, objectsAsServed, recordsOf, resolveFieldPath, suggestName, type ObjectGraph } from './object-graph.js';
// [#23013] The one answer to "does this field hold several values?" — the
// predicate storage, the aggregate answer and the generator already ask.
import { isMultiValueField } from '@objectstack/spec/data';
import { SECTION_GROUPS_REMAINDER } from '@objectstack/spec/ui';
// A cycle (that module reads this one's rule ids), so it is read inside
// functions only, never while the modules load.
import { PAGE_BLOCK_SORT_OBJECT_PROP } from './validate-sortable-fields.js';

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A field reference found in a props bag, with the path that located it. */
export interface FieldRef {
  name: string;
  path: string;
  /** The property that names it (`columns`), when the message is to say so. */
  slot?: string;
  /** [#45477] The field a filter rule compares this one with (`value: { $field }`), when that is what names it. */
  comparedBy?: string;
}

/**
 * Pull field names out of a value that may be a bare string, a `{field}` or
 * `{name}` record, or an array of either — the three shapes the component props
 * use interchangeably (`record:highlights` keys its object form `name`, while
 * columns/sort/filter key theirs `field`).
 */
export function fieldRefsFrom(value: unknown, basePath: string): FieldRef[] {
  const out: FieldRef[] = [];
  const one = (v: unknown, path: string) => {
    const bare = strName(v);
    if (bare) {
      out.push({ name: bare, path });
      return;
    }
    if (!isRec(v)) return;
    const named = strName(v.field) ?? strName(v.name);
    if (named) out.push({ name: named, path: `${path}.${strName(v.field) ? 'field' : 'name'}` });
  };
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) one(value[i], `${basePath}[${i}]`);
  } else {
    one(value, basePath);
  }
  return out;
}

/**
 * [#28020] Field references in a view filter LIST — the `ViewFilterRule` array
 * a list page's `filterBy` and a related list's `filter` carry.
 *
 * Plain rules are ordinary {@link fieldRefsFrom} work. An any-of group element
 * (`{ or: [rule, ...] }`) names no field of its own, so its rules are read in
 * its place: {@link fieldRefsFrom} alone finds neither `field` nor `name` on the
 * group and would skip every field the group's rules filter by.
 */
function filterFieldRefs(value: unknown, basePath: string): FieldRef[] {
  if (!Array.isArray(value)) return fieldRefsFrom(value, basePath);
  const out: FieldRef[] = [];
  for (let i = 0; i < value.length; i++) {
    const rules = filterGroupRules(value[i]);
    out.push(...(rules ? fieldRefsFrom(rules, `${basePath}[${i}].or`) : fieldRefsFrom(value[i], `${basePath}[${i}]`)));
  }
  return out;
}

/**
 * Field references in a `sort` value.
 *
 * The structured form (`[{ field, order }]`) is ordinary {@link fieldRefsFrom}
 * work. The LEGACY bare-string form is not: `ListViewSchema.sort` still accepts
 * `"created_at desc"`, where the string names ONE field followed by a direction
 * word — so reading the whole string as a field name reports `"created_at desc"`
 * as unknown, a finding whose "field" the author never wrote. Read its head
 * instead, which is exactly what the renderer does with it.
 */
export function sortFieldRefs(value: unknown, basePath: string): FieldRef[] {
  if (typeof value === 'string') {
    const head = value.trim().split(/\s+/)[0];
    return head ? [{ name: head, path: basePath }] : [];
  }
  return fieldRefsFrom(value, basePath);
}

/**
 * Per-component-type descriptor: which `properties` paths hold field names, and
 * whether they resolve against this component's own object or another one.
 *
 * `props` entries are read from `component.properties`. Entries under
 * `nestedSections` walk `properties.<key>[].fields[]` — the section shape real
 * pages author for `record:details`.
 */
export interface ComponentFieldSpec {
  /** Props holding field names bound to the component's resolved object. */
  props?: readonly string[];
  /** Props holding `{...}[]` section objects whose `fields[]` are field names. */
  nestedSections?: readonly string[];
}

export const COMPONENT_FIELD_SPECS: Readonly<Record<string, ComponentFieldSpec>> = {
  'record:highlights': { props: ['fields'] },
  // `sections` (object form) and `hideFields` are what every real page authors,
  // and since #5611 they are what `RecordDetailsProps` declares — this model and
  // the spec agree. (Before that, `sections` was declared as an ID `string[]`
  // and `hideFields` not at all; both survived only because `properties` is
  // unvalidated.)
  'record:details': { props: ['fields', 'hideFields'], nestedSections: ['sections'] },
  'record:path': { props: ['statusField'] },
  'element:number': { props: ['field'] },
  // `labelField` is the one field-bearing prop this element declares. A key the
  // spec retired gets no entry: the #5068 props gate already refuses it by name
  // with its prescription, and a second finding, that a field named by a key
  // that no longer exists does not exist either, is noise on top (#5775, commit
  // cd584d559). `element:filter` (#9220) and `element:form` (#9249) left with it.
  'element:record_picker': { props: ['labelField'] },
};

/**
 * `record:related_list` is special: its `columns`/`sort`/`filter` resolve
 * against the RELATED object (`properties.objectName`), not the page's object,
 * so it cannot ride the generic table.
 */
export const RELATED_LIST_TYPE = 'record:related_list';

/**
 * The field references a component's props bag holds, per
 * {@link COMPONENT_FIELD_SPECS}. `null` for a type with no descriptor —
 * unregistered / non-field components are skipped silently, never flagged.
 *
 * `basePath` is the path of the props bag itself, and `sep` joins a prop name
 * onto it: `.` for a metadata page (`…components[0].properties.fields[2]`),
 * ` › ` for react source, whose props live inside one opaque `source` string
 * and so are addressed the way #4329 established (`pages[0].source › fields[2]`).
 */
export function componentFieldRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): FieldRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: FieldRef[] = [];
  for (const key of spec.props ?? []) {
    refs.push(...fieldRefsFrom(props[key], `${basePath}${sep}${key}`));
  }
  for (const key of spec.nestedSections ?? []) {
    const sections = Array.isArray(props[key]) ? (props[key] as unknown[]) : [];
    for (let si = 0; si < sections.length; si++) {
      const section = sections[si];
      // A non-object entry yields nothing here, which is right: lint runs on
      // unvalidated `properties`, so it must survive off-spec input rather than
      // throw on it. (Until #5611 the ID `string[]` this skips was the shape
      // `RecordDetailsProps` declared; it declares the object form now, so this
      // is a defensive guard rather than a divergence from the spec.)
      if (!isRec(section)) continue;
      refs.push(...fieldRefsFrom(section.fields, `${basePath}${sep}${key}[${si}].fields`));
    }
  }
  return refs;
}

/**
 * [#13855] The `group` references a component's section props hold — the same
 * `nestedSections` list {@link componentFieldRefs} walks, asked the other
 * question. Read from that one descriptor table on purpose: a component that
 * grows sections is covered by both checks in one edit, instead of gaining the
 * field check and silently missing the group one.
 *
 * [#43131] The remainder section `{ group: '*' }` (`SECTION_GROUPS_REMAINDER`)
 * names no group, so it is no reference. Skipped here rather than in the shared
 * `sectionGroupRefs`: a form section does not take `'*'`.
 *
 * `null` for a type with no descriptor, matching {@link componentFieldRefs}.
 */
export function componentSectionGroupRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): SectionGroupRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: SectionGroupRef[] = [];
  for (const key of spec.nestedSections ?? []) {
    refs.push(
      ...sectionGroupRefs(props[key], `${basePath}${sep}${key}`, sep)
        .filter((ref) => ref.key !== SECTION_GROUPS_REMAINDER),
    );
  }
  return refs;
}

/**
 * [#23013] The `count.field` references a component's sections hold — the
 * field each section heading counts. Same `nestedSections` descriptor as
 * {@link componentFieldRefs} and {@link componentSectionGroupRefs}, a third
 * question asked of the same sections, and kept apart from the first because
 * a miss here fails differently: a section's `fields[]` entry that resolves to
 * nothing is skipped by the renderer, while a heading that counts nothing
 * reads 0 on every record (see {@link FieldRefConsequence} `counted`).
 *
 * Off-spec input is survived, not thrown on: a non-object `count` or a
 * non-string `field` yields nothing (the component-props pass reports the
 * shape).
 */
export function componentSectionCountRefs(
  type: string,
  props: AnyRec,
  basePath: string,
  sep = '.',
): FieldRef[] | null {
  const spec = COMPONENT_FIELD_SPECS[type];
  if (!spec) return null;
  const refs: FieldRef[] = [];
  for (const key of spec.nestedSections ?? []) {
    const sections = Array.isArray(props[key]) ? (props[key] as unknown[]) : [];
    for (let si = 0; si < sections.length; si++) {
      const section = sections[si];
      if (!isRec(section) || !isRec(section.count)) continue;
      const name = strName(section.count.field);
      if (name) refs.push({ name, path: `${basePath}${sep}${key}[${si}].count.field` });
    }
  }
  return refs;
}

/**
 * [#23013] The second question a counted field raises once it EXISTS: does it
 * hold several values? Asked only of a leaf the object graph resolves (`ok`) —
 * existence stays {@link checkFieldRefs}'s question, so a name that resolves to
 * nothing is reported once, there, and never twice. A dotted path is skipped
 * for the same reason {@link checkFieldRefs} skips it (the spec refuses one at
 * parse), and so is a leaf whose definition carries no `type` (the driver's
 * `id`: not answerable here, which is not the same as single-valued).
 */
export function checkSectionCountRefs(
  refs: readonly FieldRef[],
  objectName: string | undefined,
  graph: ObjectGraph,
  where: string,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!objectName) return findings;
  for (const ref of refs) {
    if (ref.name.includes('.')) continue;
    const verdict = resolveFieldPath(graph, objectName, ref.name);
    if (!verdict || verdict.kind !== 'ok') continue;
    const type = verdict.meta?.type;
    if (type === undefined) continue;
    if (isMultiValueField({ type, multiple: verdict.meta?.multiple === true })) continue;
    findings.push({
      severity: 'error',
      rule: PAGE_SECTION_COUNT_NOT_MULTI_VALUE,
      where,
      path: ref.path,
      message:
        `field "${ref.name}" on object "${objectName}" is a single-value \`${type}\` field, so the ` +
        'section heading\'s `{{ count }}` can only ever read 0 or 1 — a number that looks like a ' +
        'count and is not one.',
      // [#22161] One remedy line; which field types take `multiple: true` is
      // `os explain page-section-count-not-multi-value`.
      hint:
        'Count a multi-value field (`multiselect`, `checkboxes`, `tags`, or one declared with ' +
        '`multiple: true`), or list this field in the section\'s `fields` to show its value.',
    });
  }
  return findings;
}

/** A `record:related_list` props bag, split by which object each batch resolves against. */
export interface RelatedListFieldRefs {
  /** The related (child) object this list renders — `properties.objectName`. */
  relatedObject: string | undefined;
  /** Refs resolved against {@link relatedObject}. */
  related: FieldRef[];
  /** Refs resolved against the PARENT object (the record the list hangs off). */
  parent: FieldRef[];
  /** The Add picker's own object, and the refs resolved against it. */
  pickerObject: string | undefined;
  picker: FieldRef[];
}

/**
 * Split a `record:related_list` props bag into its three object scopes. Shared
 * so the react `<RecordRelatedList>` block and the metadata component cannot
 * disagree about which object each prop addresses — the exact confusion #4340
 * found published under one prop name.
 */
export function relatedListFieldRefs(
  props: AnyRec,
  basePath: string,
  sep = '.',
): RelatedListFieldRefs {
  const add = isRec(props.add) ? props.add : undefined;
  const picker = add && isRec(add.picker) ? add.picker : undefined;
  const at = (key: string) => `${basePath}${sep}${key}`;
  return {
    relatedObject: strName(props.objectName),
    related: [
      ...fieldRefsFrom(props.columns, at('columns')),
      ...sortFieldRefs(props.sort, at('sort')),
      ...filterFieldRefs(props.filter, at('filter')),
      ...fieldRefsFrom(props.relationshipField, at('relationshipField')),
      ...(add ? fieldRefsFrom(add.linkField, at('add.linkField')) : []),
    ],
    parent: fieldRefsFrom(props.relationshipValueField, at('relationshipValueField')),
    pickerObject: picker ? strName(picker.object) : undefined,
    picker: picker
      ? [
          ...fieldRefsFrom(picker.valueField, at('add.picker.valueField')),
          ...fieldRefsFrom(picker.labelField, at('add.picker.labelField')),
        ]
      : [],
  };
}

/** object name → its declared field names. Both `fields` shapes resolve. */
export function indexObjectFields(stack: AnyRec): Map<string, Set<string>> {
  const objectFields = new Map<string, Set<string>>();
  if (!isRec(stack)) return objectFields;
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (!name) continue;
    const names = new Set<string>();
    for (const f of recordsOf(obj.fields)) {
      const fn = strName(f.name);
      if (fn) names.add(fn);
    }
    objectFields.set(name, names);
  }
  return objectFields;
}

/**
 * How a miss on this batch of refs fails at runtime — the two calls this
 * package makes, named so the message and the severity cannot drift apart.
 *
 * - `skipped` (default): the consumer drops the unknown name and renders the
 *   rest. Advisory, like every other field-existence rule.
 * - `queried`: the name reached a QUERY. An unknown column in a predicate
 *   matches no row (`SqlDriver` swallows the driver's "no such column" and
 *   returns `[]`), so the surface renders an empty list that is
 *   indistinguishable from "there is no data" — the silent-zero failure
 *   `filter-token-unknown` and `validate-flow-template-paths`' filter-position
 *   call both gate on. Gating.
 * - `refused` [#44030]: the block's read names the field, and the server answers
 *   an unknown one `400 INVALID_FIELD`: the block shows an error in place of its
 *   records. Gating.
 * - `refusedFilter` [#44030]: the same, for a name the read filters by. Kept
 *   apart because an UNPROVISIONED name passes the server and matches nothing.
 * - `refusedLines` [#46174]: the same, for the name an edit form reads its stored
 *   lines by. The header still opens and saves; the lines are an error. Gating.
 * - `unused` [#44030]: only the renderer looks the name up. The block draws, and
 *   that place stays empty, ungrouped or at its default. Advisory.
 * - `unsaved` [#44030]: the form opens; the server refuses the write that carries
 *   the name, so a save with lines in it fails. Advisory, with a sentence of its
 *   own for the person ([#44219], `consequence` in `userTextParams`).
 * - `counted` [#23013]: the name is the field a section heading COUNTS
 *   (`sections[].count.field`). Nothing is skipped: the heading still renders,
 *   with a count of 0 on every record — a number indistinguishable from a
 *   record that really holds no values, the same silent-zero shape as
 *   `queried`. Gating, except at a page save ({@link PageFieldBindingsOptions}).
 */
export type FieldRefConsequence =
  'skipped' | 'queried' | 'counted' | 'refused' | 'refusedFilter' | 'refusedLines' | 'unused' | 'unsaved';

/** The consequences that leave the block readable, so the miss is a warning. */
const ADVISORY_CONSEQUENCES: ReadonlySet<FieldRefConsequence> = new Set(['skipped', 'unused', 'unsaved']);

/** What a miss does, per consequence — one table so message and severity cannot drift. */
const FIELD_REF_MISS: Readonly<Record<FieldRefConsequence, { unknown: string; unprovisioned: string }>> = {
  skipped: {
    unknown: 'the component silently skips it, so it never renders.',
    unprovisioned: ' — the component renders it, blank, on every record.',
  },
  queried: {
    unknown:
      'it is used in a QUERY, so the predicate can never match: the surface ' +
      'renders an empty result that looks exactly like "there is no data".',
    unprovisioned:
      ' — it is used in a QUERY, so the predicate can never match a real value: on ' +
      'SQLite it silently degrades to constant-false and the surface renders an empty ' +
      'result that looks exactly like "there is no data".',
  },
  counted: {
    unknown:
      'it is the field a section heading COUNTS, so the heading reads 0 on every record — ' +
      'a count that looks exactly like "this record holds no values".',
    unprovisioned: ' — it is the field a section heading counts, so the heading reads 0 on every record.',
  },
  refused: {
    unknown: 'the server refuses to read it, so the block shows an error in place of its records.',
    unprovisioned: ' — the block reads it, and it is empty on every record.',
  },
  refusedFilter: {
    unknown: 'the server refuses to filter by it, so the block shows an error in place of its records.',
    unprovisioned: ' — the block filters by it, so it can never match a real value.',
  },
  refusedLines: {
    unknown: 'the server refuses to read the lines by it, so the form shows an error in place of its lines.',
    unprovisioned: ' — the form reads its lines by it, so it can never match a real value.',
  },
  unused: {
    unknown: 'the block still draws, but this setting finds nothing to show or use.',
    unprovisioned: ' — the block reads it, and it is empty on every record.',
  },
  unsaved: {
    unknown: 'the block still opens, but the server refuses to save a value under that name, so a save with lines in it fails.',
    unprovisioned: ' — a value saved under it is not kept.',
  },
};

/**
 * Check one batch of refs against `objectName`'s declared fields.
 *
 * Bails out entirely when the object is not defined in this stack — it may come
 * from another installed package, and we cannot judge fields on a schema we
 * cannot see (the same skip the flow/widget rules use).
 */
export function checkFieldRefs(
  refs: readonly FieldRef[],
  objectName: string | undefined,
  objectFields: ReadonlyMap<string, Set<string>>,
  where: string,
  consequence: FieldRefConsequence = 'skipped',
  // [#8340] `objectName -> its unprovisioned injected anchors`
  // ({@link indexUnprovisionedAnchors}). OPTIONAL, and its absence means
  // exactly one thing: this caller did not build the index, so the provenance
  // question goes unasked and only the existence one is answered — the
  // pre-#8340 behaviour, preserved for out-of-repo callers of this exported
  // core (cloud graph-lint, the AI authoring path). Every in-repo caller passes
  // it: `validatePageFieldBindings` below, and `checkBlockFieldProps` in
  // `validate-react-page-props`.
  //
  // [commit 8798cd2a6] What NOTICES if one stops is a behaviour test through the
  // top-level entry point — nothing else can. No CI gate reads call sites:
  // `check-cross-package-test-inputs`, named here until commit 8798cd2a6, is an
  // input-scoping gate (it decides which packages CI runs and how the `test`
  // task cache is keyed, from a declared glob list) and has no view of
  // argument passing. Measured by dropping the argument at each site: both
  // entry seams go red — "warns on a highlights binding over an unprovisioned
  // anchor" in this file's test, and "reaches the FILTER position through the
  // shared core" in validate-react-page-props.test.ts, which also covers the
  // `queried` call inside `checkBlockFieldProps`. The other four calls inside
  // `checkBlockFieldProps` are threaded by convention only — dropping the
  // index there leaves the whole lint suite green (#8943).
  unprovisionedAnchors?: ReadonlyMap<string, ReadonlySet<string>>,
): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!objectName) return findings; // nothing to resolve against
  const known = objectFields.get(objectName);
  if (!known) return findings; // cross-package object — unknowable here
  const anchors = unprovisionedAnchors?.get(objectName);
  for (const ref of refs) {
    // A relationship path (`account.name`) is resolved by the query engine,
    // not a base column, so it cannot be judged here.
    if (ref.name.includes('.')) continue;
    if (known.has(ref.name) || SYSTEM_FIELDS.has(ref.name)) {
      // [#8340] Existence answered "yes"; provenance is a second question, and
      // the membership test above keeps owning the first one. An injected
      // anchor on a federated object is addressable and empty: in a QUERY the
      // predicate degrades to constant-false (an empty result that reads as
      // "there is no data"), in a display binding the column renders blank on
      // every record.
      if (anchors?.has(ref.name)) {
        findings.push({
          severity: 'warning',
          rule: PAGE_FIELD_UNPROVISIONED,
          where,
          path: ref.path,
          message:
            (ref.slot ? `\`${ref.slot}\`: ` : '') +
            `field "${ref.name}" resolves on object "${objectName}", but ` +
            `${unprovisionedAnchorCause(objectName, ref.name)}` +
            FIELD_REF_MISS[consequence].unprovisioned,
          // [#22161] The shared one-line anchor fix; how to vouch for or opt
          // out of the anchor is `os explain page-field-unprovisioned`.
          hint: unprovisionedAnchorFix(objectName, ref.name),
        });
      }
      continue;
    }
    findings.push({
      severity: ADVISORY_CONSEQUENCES.has(consequence) ? 'warning' : 'error',
      rule: PAGE_FIELD_UNKNOWN,
      where,
      path: ref.path,
      message:
        (ref.slot ? `\`${ref.slot}\`: ` : '') +
        `field "${ref.name}" is not a field on object "${objectName}" — ` +
        FIELD_REF_MISS[consequence].unknown,
      // [#22161] One remedy line and the nearest declared field; the object's
      // field list is no longer echoed, and the exact-match rule is
      // `os explain page-field-unknown`.
      hint: `Fix the field name, or add "${ref.name}" to ${objectName}.${suggestName(ref.name, known)}`,
    });
  }
  return findings;
}

/** How a slot's miss is graded: always one way, or by the props around it (`undefined`: not judged). */
type SlotGrade = FieldRefConsequence | ((props: AnyRec, holder: AnyRec) => FieldRefConsequence | undefined);

/** The field positions of one page block, each a path under its `properties`. */
interface PageBlockFieldSlots {
  /**
   * Slot path → grade. `a.b` descends, `a[]` visits each entry, `a{}` reads the
   * record's KEYS. The leaf is a name, a `{ field }` record or a list of either;
   * a leaf called `filter` is a view filter list, any-of groups included, and
   * its `refused` is a `refusedFilter`.
   */
  slots: Readonly<Record<string, SlotGrade>>;
  /** Slots bound to another object, named by `object` inside each record at `at`. */
  nested?: readonly { at: string; object: string; slots: Readonly<Record<string, SlotGrade>> }[];
  /** Does the block's read apply the node's `dataSource.filter`? */
  dataSourceFilter?: true;
}

const when = (test: (props: AnyRec, holder: AnyRec) => boolean): SlotGrade =>
  (props, holder) => (test(props, holder) ? 'refused' : 'unused');
const layoutOf = (props: AnyRec) => strName(props.type) ?? 'grid';
/** A list view reads some settings only in the layout it draws. */
const inLayout = (...types: string[]) => when((props) => types.includes(layoutOf(props)));
/** Several slots of one grade. */
const all = (grade: SlotGrade, slots: string): Record<string, SlotGrade> =>
  Object.fromEntries(slots.split(' ').map((slot) => [slot, grade]));

// The per-layout bindings a block and a list view spell alike.
const CALENDAR = all('unused', 'calendar.startDateField calendar.endDateField calendar.titleField '
  + 'calendar.colorField calendar.allDayField');
const GANTT = all('unused', 'gantt.startDateField gantt.endDateField gantt.titleField gantt.progressField '
  + 'gantt.dependenciesField gantt.colorField gantt.parentField gantt.typeField gantt.baselineStartField '
  + 'gantt.baselineEndField gantt.groupByField gantt.assigneeField gantt.effortField gantt.borderColorField '
  + 'gantt.lockField gantt.objectField gantt.tooltipFields gantt.quickFilters');
const TIMELINE = all('unused', 'timeline.startDateField timeline.endDateField timeline.titleField '
  + 'timeline.groupByField timeline.colorField');
const MAP = all('unused', 'map.latitudeField map.longitudeField map.locationField map.titleField map.descriptionField');
const TREE = all('unused', 'tree.parentField tree.labelField tree.fields');
const FORM = all('unused', 'fields sections[].fields initialValues{} initialData{}');

/**
 * [#46174] The child field a master-detail form links its lines by. In edit mode
 * the form reads the stored lines by it, and the server refuses that read. Any
 * other form creates, and only a save with lines in it carries the name. The
 * form edits when it has both `mode: 'edit'` and a `recordId`, as its renderer asks.
 */
const lineLink: SlotGrade = (props) => (props.mode === 'edit' && props.recordId ? 'refusedLines' : 'unsaved');

/**
 * [#46174] A list view draws its tabs, and reads by a tab's filter, only for
 * `userFilters.element: 'tabs'`. Every layout asks the same: any other control
 * style, or none (a dropdown), leaves the tabs undrawn and their filters unread.
 */
const drawsTabs = (props: AnyRec) => isRec(props.userFilters) && props.userFilters.element === 'tabs';

const SEARCHING_LAYOUTS = ['kanban', 'calendar', 'gantt', 'timeline', 'gallery'];
const TABBED_LAYOUTS = [...SEARCHING_LAYOUTS, 'map', 'timesheet', 'tree'];
const groupsRows = (props: AnyRec) => isRec(props.grouping) && Array.isArray(props.grouping.fields) && props.grouping.fields.length > 0;
/** The tab a list opens on, `undefined` when that is "All records". */
const openingTab = ({ userFilters }: AnyRec): unknown => {
  if (!isRec(userFilters) || !Array.isArray(userFilters.tabs)) return undefined;
  return userFilters.tabs.find((tab) => isRec(tab) && tab.isDefault === true)
    ?? (userFilters.showAllRecords === false ? userFilters.tabs[0] : undefined);
};

/**
 * [#46918] An embedded grid draws its tabs and its search box only when it
 * groups its rows. Ungrouped it draws neither, but it still reads by the tab it
 * opens on, and no other tab can be reached there.
 */
const tabFilter = when((props, tab) => drawsTabs(props) && (layoutOf(props) === 'grid'
  ? groupsRows(props) || openingTab(props) === tab
  : TABBED_LAYOUTS.includes(layoutOf(props))));
/** A grid's `userActions.search: false` takes its search box away. */
const searchField = when((props) => (layoutOf(props) === 'grid'
  ? groupsRows(props) && !(isRec(props.userActions) && props.userActions.search === false)
  : SEARCHING_LAYOUTS.includes(layoutOf(props))));

/** An inline line column: a computed one names no field of the child. */
const lineColumn: SlotGrade = (_props, column) => (column.computed === true || column.expr !== undefined ? undefined : 'unused');

/**
 * [#44030] The page blocks that bind an object and hold field names, and what a
 * name the object lacks does in each property. Measured one property at a time
 * in the running Console, against the read the block sends: `refused` answered
 * `400 INVALID_FIELD`, everything else drew. Types absent here keep the
 * {@link COMPONENT_FIELD_SPECS} walk. `sort` is `validateSortableFields`'.
 * `component-field-specs-liveness.test.ts` holds every property of these blocks
 * to this table or to a stated reason.
 */
export const PAGE_BLOCK_FIELD_SLOTS: Readonly<Record<string, PageBlockFieldSlots>> = {
  'object-grid': {
    slots: {
      ...all('refused', 'columns fields filter searchableFields grouping.fields grouping.fields[].orderBy'),
      // Totals are read per group, and a count reads no field.
      'aggregations[].field': when((props, entry) => isRec(props.grouping) && entry.type !== 'count'),
      'columns[].summary.field': when((_props, summary) => summary.type !== 'count' && summary.type !== 'none'),
      ...all('unused', 'columns[].prefix.field rowColor.field'),
    },
    dataSourceFilter: true,
  },
  'object-metric': {
    slots: {
      'aggregate.field': when((_props, aggregate) => aggregate.function !== 'count'),
      ...all('refused', 'aggregate.groupBy filter drillDown.columns'),
    },
    dataSourceFilter: true,
  },
  'object-kanban': {
    slots: {
      filter: 'refused',
      ...all('unused', 'groupBy cardTitle titleField cardFields swimlaneField coverImageField grouping.fields'),
    },
    dataSourceFilter: true,
  },
  'object-calendar': { slots: { filter: 'refused', ...CALENDAR }, dataSourceFilter: true },
  'object-gantt': { slots: { filter: 'refused', ...GANTT }, dataSourceFilter: true },
  'object-map': { slots: { filter: 'refused', ...MAP }, dataSourceFilter: true },
  'object-tree': { slots: { filter: 'refused', ...TREE } },
  'object-timeline': {
    slots: {
      filter: 'refused', ...TIMELINE,
      ...all('unused', 'descriptionField mapping.title mapping.date mapping.description mapping.variant'),
    },
    dataSourceFilter: true,
  },
  'object-form': { slots: FORM },
  'object-master-detail-form': {
    // `totalField` is the parent's own field, which the summed lines are saved into.
    slots: { ...FORM, 'details[].totalField': 'unsaved' },
    nested: [{
      at: 'details[]',
      object: 'childObject',
      slots: { relationshipField: lineLink, 'columns[].name': lineColumn, formFields: 'unused', amountField: 'unused' },
    }],
  },
  'list-view': {
    slots: {
      ...all('refused', 'columns filter'),
      ...all(inLayout('grid'), 'grouping.fields grouping.fields[].orderBy'),
      searchableFields: searchField,
      'userFilters.tabs[].filter': tabFilter,
      ...all('unused', 'userFilters.fields columns[].summary.field columns[].prefix.field rowColor.field hiddenFields fieldOrder'),
      ...all('unused', 'gallery.coverField gallery.titleField gallery.visibleFields'),
      ...CALENDAR, ...GANTT, ...TIMELINE, ...MAP, ...TREE,
      // These go into the layout's own read: the lane count, the date window.
      'kanban.groupByField': inLayout('kanban'),
      ...all('unused', 'kanban.columns kanban.titleField kanban.summarizeField kanban.summary.field'),
      ...all(inLayout('calendar'), 'calendar.startDateField calendar.endDateField'),
      'timesheet.dateField': inLayout('timesheet'),
      ...all('unused', 'timesheet.valueField timesheet.rowFields'),
    },
    dataSourceFilter: true,
  },
  'element:number': { slots: { field: when((props) => props.aggregate !== 'count') }, dataSourceFilter: true },
  'element:repeater': { slots: all('unused', 'titleField fields'), dataSourceFilter: true },
  'element:record_picker': { slots: all('unused', 'labelField valueField'), dataSourceFilter: true },
  // Its `relationshipValueField` is the PARENT's; the walk below binds it.
  [RELATED_LIST_TYPE]: {
    slots: {
      ...all('refused', 'columns filter'), relationshipField: 'refusedFilter',
      ...all('unused', 'add.linkField redactFields'),
    },
    nested: [
      { at: 'add.picker', object: 'object', slots: { filter: 'refused', valueField: 'unused', labelField: 'unused' } },
      { at: 'parentDataSource', object: 'object', slots: { filter: 'refused' } },
    ],
    dataSourceFilter: true,
  },
  // Its `totalField` is the PARENT's; the walk below binds it.
  'record:line_items': {
    slots: { filter: 'refused', relationshipField: 'refusedFilter', 'columns[].name': lineColumn, amountField: 'unused' },
    dataSourceFilter: true,
  },
  'record:reference_rail': {
    slots: {},
    nested: [{ at: 'entries[]', object: 'objectName', slots: { relationshipField: 'refusedFilter', displayField: 'unused' } }],
  },
};

/** The page's own reads: a list page's `interfaceConfig` and an app page's bound `record`. */
const PAGE_CONFIG_SLOTS = {
  ...all('refused', 'columns filterBy'),
  // [#46972] The page draws its list with the toolbar in every layout, so only the control style decides.
  'userFilters.tabs[].filter': when(drawsTabs),
  ...all('unused', 'userFilters.fields columns[].summary.field columns[].prefix.field'),
};
const PAGE_RECORD_SLOTS = all('refused', 'filter');

/** Every record or value at `slot` under `root`, with the record that holds it. */
export function valuesAtSlot(root: AnyRec, slot: string, basePath: string): { value: unknown; holder: AnyRec; path: string }[] {
  let at = [{ value: root as unknown, holder: root, path: basePath }];
  for (const segment of slot.split('.')) {
    const key = segment.replace(/(\[\]|\{\})$/, '');
    at = at.flatMap(({ value, path }) => {
      if (!isRec(value) || value[key] === undefined) return [];
      const next = { value: value[key], holder: value, path: `${path}.${key}` };
      if (!segment.endsWith('[]')) return [next];
      return Array.isArray(next.value) ? next.value.map((v, i) => ({ value: v as unknown, holder: value, path: `${next.path}[${i}]` })) : [];
    });
  }
  return at;
}

/** The names a stored page filter reads: each rule's field, and the field its value names. A rule needs no operator to name its field. */
function pageFilterRefs(value: unknown, path: string): FieldRef[] {
  const refs: FieldRef[] = [];
  const read = (node: unknown, at: string): void => {
    if (isRec(node) && strName(node.field)) {
      const field = node.field as string;
      refs.push({ name: field, path: `${at}.field` });
      const comparedWith = ruleComparedWith(node, at);
      if (comparedWith) refs.push({ name: comparedWith.field, path: comparedWith.path, comparedBy: field });
    } else walkFilterFieldKeys(node, at, (key) => refs.push({ name: key.field, path: key.path }));
  };
  if (Array.isArray(value) && value.every(isRec)) {
    value.forEach((rule, i) => {
      const group = filterGroupRules(rule);
      if (group) group.forEach((member, j) => read(member, `${path}[${i}].or[${j}]`));
      else read(rule, `${path}[${i}]`);
    });
  } else read(value, path);
  return refs;
}

/** The field references of one slot table over one props bag, each with its grade. */
function gradedSlotRefs(
  slots: Readonly<Record<string, SlotGrade>>, props: AnyRec, basePath: string, blockProps: AnyRec = props,
): { ref: FieldRef; grade: FieldRefConsequence }[] {
  return Object.entries(slots).flatMap(([slot, slotGrade]) =>
    valuesAtSlot(props, slot, basePath).flatMap(({ value, holder, path }) => {
      const filters = /(^|\.)filter(By)?$/.test(slot);
      const judged = typeof slotGrade === 'function' ? slotGrade(blockProps, holder) : slotGrade;
      const grade = filters && judged === 'refused' ? 'refusedFilter' : judged;
      if (!grade) return [];
      let refs: FieldRef[];
      if (slot.endsWith('{}')) refs = isRec(value) ? Object.keys(value).map((name) => ({ name, path: `${path}.${name}` })) : [];
      else if (filters) refs = pageFilterRefs(value, path);
      // A `{ name }` record is a control defined inline, never a field reference.
      else refs = fieldRefsFrom(value, path).filter((ref) => ref.path === path || !ref.path.endsWith('.name'));
      return refs.map((ref) => ({ ref: { ...ref, slot: slot.replace(/\[\]|\{\}/g, '') }, grade }));
    }),
  );
}

/** The blocks whose own `data` names an object and outranks the node's binding. */
const DATA_OBJECT_FIRST: ReadonlySet<string> = new Set(['object-grid', 'object-gantt', 'object-map', 'object-tree']);

/** The object a block names for itself, and the key of the component that names it. */
export interface BlockObjectBinding {
  object: string;
  /** Relative to the component, e.g. `.properties.objectName` or `.dataSource.object`. */
  key: string;
}

/**
 * The object whose fields a block's own slots name, in its renderer's order.
 * The data-source gate writes the node's `dataSource.object` onto the block's
 * object prop, so the binding outranks that prop; a block in
 * {@link DATA_OBJECT_FIRST} reads `data.object` before either. Two differ:
 * `object-tree` is not behind that gate and never reads the node's binding, and
 * a `list-view`'s object prop IS `data.object`, which only fills an empty name.
 * `undefined` for rows written into the page or fetched from an API: their keys
 * are not an object's fields. `staticData` is such rows only where it is read: a
 * block in {@link DATA_OBJECT_FIRST} reads an object under `data` before it, and
 * an `object-timeline`, whose inline rows are `items`, never reads it.
 */
export function blockObjectBinding(
  type: string, props: AnyRec, dataSource: AnyRec | undefined,
): BlockObjectBinding | undefined {
  const { data } = props;
  const readsDataObject = DATA_OBJECT_FIRST.has(type) && isRec(data) && data.provider === 'object';
  if (Array.isArray(data)) return undefined;
  if (Array.isArray(props.staticData) && !readsDataObject && type !== 'object-timeline') return undefined;
  if (type === 'object-timeline' && Array.isArray(props.items)) return undefined;
  if (isRec(data) && data.provider !== undefined && data.provider !== 'object') return undefined;
  const objectProp = PAGE_BLOCK_SORT_OBJECT_PROP[type] ?? (type.startsWith('element:') ? 'object' : 'objectName');
  const at = (value: unknown, key: string) => (strName(value) ? { object: value as string, key } : undefined);
  return (DATA_OBJECT_FIRST.has(type) && isRec(data) ? at(data.object, '.properties.data.object') : undefined)
    ?? (type === 'object-tree' ? undefined : at(dataSource?.object, '.dataSource.object'))
    ?? at(valuesAtSlot(props, objectProp, '')[0]?.value, `.properties.${objectProp}`);
}

/** The names a form's own inline controls define, which select no object field. */
function inlineControlNames(props: AnyRec): ReadonlySet<string> {
  return new Set(['customFields[].name', 'sections[].fields[].name']
    .flatMap((slot) => valuesAtSlot(props, slot, '').flatMap(({ value }) => strName(value) ?? [])));
}

export function validatePageFieldBindings(stack: AnyRec, options?: PageFieldBindingsOptions): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  // [#30383] Over the objects as served, every `objectExtensions` field folded
  // in: a binding naming a field a sibling package adds is served.
  const served = { objects: objectsAsServed(stack).objects };
  const objectFields = indexObjectFields(served);
  // [#8340] Provenance, asked where the existence check stays silent.
  const unprovisionedAnchors = indexUnprovisionedAnchors(stack);
  // [#13855] object name → its declared field-group keys, for `section.group`.
  const objectFieldGroups = indexObjectFieldGroups(stack);
  // [#23013] Field DEFINITIONS: is a counted field multi-valued?
  const objectGraph = indexObjectGraph(served);

  // A user-facing sentence calls a page or an object by its label, else its API name.
  const userTextName = (doc: AnyRec | undefined, name: string) => strName(doc?.label)?.trim() ? (doc!.label as string) : name;
  const objectShown = (name = '') => userTextName(recordsOf(served.objects).find((o) => o.name === name), name);

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!page || typeof page !== 'object') continue;
    const pageName = strName(page.name) ?? `#${pi}`;
    const pageShown = userTextName(page, pageName);
    const checkRefs = (
      refs: readonly FieldRef[], objectName: string | undefined, where: string, block: string,
      consequence: FieldRefConsequence = 'skipped',
    ) => {
      for (const ref of refs) {
        for (const f of checkFieldRefs([ref], objectName, objectFields, where, consequence, unprovisionedAnchors)) {
          findings.push(f.severity === 'error' ? f : {
            ...f,
            userTextParams: {
              page: pageShown, block, object: objectShown(objectName), field: ref.name,
              // [#44219] Selects the sentence; it is no name the reader sees.
              ...(consequence === 'unsaved' && f.rule === PAGE_FIELD_UNKNOWN ? { consequence } : {}),
            },
          });
        }
      }
    };
    const checkSlots = (
      slots: Readonly<Record<string, SlotGrade>>, props: AnyRec, path: string, objectName: string | undefined,
      where: string, block: string, blockProps: AnyRec = props,
    ) => {
      // An object that declares no field map (an introspected schema) is not judgeable.
      if (!objectName || !objectFields.get(objectName)?.size) return;
      const inline = inlineControlNames(props);
      for (const { ref, grade } of gradedSlotRefs(slots, props, path, blockProps)) {
        if (!inline.has(ref.name)) checkRefs([ref], objectName, where, block, grade);
        // [#45477] Both names may exist and still not be comparable. One tier
        // whatever the slot: a pair the engine refuses breaks the block's read,
        // and one in two currencies shows the wrong records.
        const refusal = ref.comparedBy ? fieldComparisonRefusal(objectGraph, objectName, ref.comparedBy, ref.name) : undefined;
        if (refusal) {
          findings.push({
            severity: 'error',
            rule: FILTER_FIELD_COMPARISON_REFUSED,
            where,
            path: ref.path,
            message: (ref.slot ? `\`${ref.slot}\`: ` : '') + refusal.message,
            hint: refusal.hint,
          });
        }
      }
    };

    // [#46178] `recordLink.recordId`: a reference of the child that holds one
    // record. Refused, never graded: a row that leads nowhere it says is a wrong
    // record, not an empty slot.
    const checkRecordLink = (props: AnyRec, objectName: string | undefined, where: string, base: string) => {
      const field = recordLinkFieldOf(props);
      const child = field === undefined ? undefined : recordsOf(served.objects).find((o) => o.name === objectName);
      if (field === undefined || !child || !objectName || !objectFields.get(objectName)?.size) return;
      const def = recordsOf(child.fields).find((f) => f.name === field) ?? injectedSystemColumnDefs(child)[field];
      const message = recordLinkRefusal('`recordLink.recordId`:', objectName, field, def, strName(props.relationshipField));
      if (message === undefined) return;
      findings.push({
        severity: 'error', rule: PAGE_FIELD_UNKNOWN, where, path: `${base}.recordLink.recordId`, message, hint: recordLinkHint(objectName),
      });
    };

    for (const { component, path, objectName, inheritedObject } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = strName(component.type);
      if (!type) continue;
      const props = isRec(component.properties) ? component.properties : undefined;
      const where = `page "${pageName}" · ${type}`;
      const base = `${path}.properties`;

      const bag = props ?? {};
      const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
      const own = blockObjectBinding(type, bag, dataSource)?.object;
      // An `element:*` block that names no object of its own reads nothing, so it
      // keeps the advisory walk below, against the page's object.
      const row = own || !type.startsWith('element:') ? PAGE_BLOCK_FIELD_SLOTS[type] : undefined;
      if (row) {
        checkSlots(row.slots, bag, base, own, where, type);
        if (row.dataSourceFilter && dataSource && own === strName(dataSource.object)) {
          checkSlots({ 'dataSource.filter': 'refused' }, component, path, own, where, type);
        }
        for (const { at, object, slots } of row.nested ?? []) {
          for (const { value, path: entryPath } of valuesAtSlot(bag, at, base)) {
            if (isRec(value)) checkSlots(slots, value, entryPath, strName(value[object]), where, type, bag);
          }
        }
        // The two slots that name a field of the PARENT record: the one the block
        // names itself (ruling B on objectui#12296), else the object it INHERITS.
        if (type === RELATED_LIST_TYPE) {
          const parent = isRec(bag.parentDataSource) ? strName(bag.parentDataSource.object) : undefined;
          checkSlots({ relationshipValueField: 'unused' }, bag, base, parent ?? inheritedObject, where, type);
          checkRecordLink(bag, own, where, base);
        } else if (type === 'record:line_items') {
          checkSlots({ totalField: 'unsaved' }, bag, base, strName(bag.parentObject) ?? inheritedObject, where, type);
        }
        continue;
      }
      if (!props) continue;

      const refs = componentFieldRefs(type, props, base);
      if (!refs) continue; // unregistered / non-field component — skip silently
      checkRefs(refs, objectName, where, type);
      checkSlots({ redactFields: 'unused' }, props, base, objectName, where, type);

      // [#13855] The other question a section can raise: not "is this field
      // real?" but "is this GROUP real?". Same walk, same object binding.
      for (const ref of componentSectionGroupRefs(type, props, base) ?? []) {
        for (const f of checkSectionGroupRefs([ref], objectName, objectFieldGroups, where, PAGE_SECTION_GROUP_UNKNOWN)) {
          findings.push({ ...f, userTextParams: { page: pageShown, object: objectShown(objectName), group: ref.key } });
        }
      }

      // [#23013] The third question, about the field a section heading
      // COUNTS: does it exist (the shared existence core, `counted`), and once
      // it does, is it multi-valued? Both gate, except at a page save.
      const severity = options?.runtimeWriteType === undefined ? undefined : { severity: 'warning' as const };
      for (const ref of componentSectionCountRefs(type, props, base) ?? []) {
        for (const found of [
          ...checkFieldRefs([ref], objectName, objectFields, where, 'counted', unprovisionedAnchors),
          ...checkSectionCountRefs([ref], objectName, objectGraph, where),
        ]) {
          const f: PageFieldFinding = { ...found, ...severity };
          findings.push(f.severity === 'error' ? f : {
            ...f, userTextParams: { page: pageShown, block: type, object: objectShown(objectName), field: ref.name },
          });
        }
      }
    }

    // ── interfaceConfig (list pages) ──
    // Bound by `interfaceConfig.source`, falling back to the page's object.
    const cfg = isRec(page.interfaceConfig) ? page.interfaceConfig : undefined;
    if (cfg) {
      const cfgObject = strName(cfg.source) ?? strName(page.object);
      const base = `pages[${pi}].interfaceConfig`;
      // [#30093] `cfg.sort` is a stored page sort: `validateSortableFields` judges it.
      checkSlots(PAGE_CONFIG_SLOTS, cfg, base, cfgObject, `page "${pageName}" · interfaceConfig`, 'interfaceConfig');
    }
    const record = isRec(page.record) ? page.record : undefined;
    if (record) {
      const at = `pages[${pi}].record`;
      checkSlots(PAGE_RECORD_SLOTS, record, at, strName(record.object), `page "${pageName}" · record`, 'record');
    }
  }

  return findings;
}
