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
 * semantic roles, and flow templates. This is the same check for pages, at the
 * same advisory severity: every consumer degrades gracefully (a missing field
 * is skipped, not crashed on), so a warning is the honest level.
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
 * miss on the same key (`page-field-unknown`, `counted`).
 */
export const PAGE_SECTION_COUNT_NOT_MULTI_VALUE = 'page-section-count-not-multi-value';

export type PageFieldSeverity = 'error' | 'warning';

export interface PageFieldFinding {
  /**
   * `warning` on every surface this rule itself walks — page renderers skip an
   * unknown field rather than fail. The shared {@link checkFieldRefs} core also
   * serves the react page surface, where one batch of refs reaches a QUERY
   * rather than a renderer and gates instead; see {@link FieldRefConsequence}.
   */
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
}

import { walkPageComponents, type AnyRec } from './page-walk.js';
import { filterGroupRules } from './filter-walk.js';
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
  // `element:filter` had a `{ props: ['fields'] }` entry until #9220 retired the
  // whole element at element grain (ADR-0049 — no renderer ever shipped for it).
  // Every `ElementFilterProps` key is a `retiredKey()` tombstone now, so no
  // spec-conformant page carries `fields` on it, and the #5068 props gate
  // reports an authored one by name with the element-retirement prescription —
  // the same #5775 residue class (commit cd584d559) as the record-picker entries below.
  // `element:form` had the same `{ props: ['fields'] }` entry until #9249
  // retired that element the same way (ADR-0049, the #9220 shape one element
  // over); its tombstones' prescription names the live replacement, the
  // object-bound `object-form` block.
  // `labelField` is the one field-bearing prop this element declares. Its former
  // companions `displayField` (renamed to `labelField`, ADR-0087 D2) and
  // `searchFields` (deleted, ADR-0049) were retired in #5775 and are
  // `retiredKey()` tombstones on `ElementRecordPickerPropsSchema` — so no
  // spec-conformant page carries either, and this rule's job (resolve a field
  // NAME against the object) is not the question a retired key raises (commit cd584d559).
  //
  // A non-conformant page that writes one anyway is not left unattended: the
  // #5068 props gate refuses the key as an `error` at `os validate` /
  // `os build` / `os lint`, with its rename/delete prescription (every other
  // finding of that gate is an `error` too). That gate is CLI-only and lives in a
  // different registry (`authoring-rules`) from this suite, so it neither
  // precedes nor suppresses this rule — what these two entries actually added
  // was a SECOND finding, saying a field named by a key that no longer exists
  // does not exist either.
  // The prescription is the useful half; this half was noise on top of it.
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
 * - `counted` [#23013]: the name is the field a section heading COUNTS
 *   (`sections[].count.field`). Nothing is skipped: the heading still renders,
 *   with a count of 0 on every record — a number indistinguishable from a
 *   record that really holds no values, the same silent-zero shape as
 *   `queried`. Gating.
 */
export type FieldRefConsequence = 'skipped' | 'queried' | 'counted';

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
      severity: consequence === 'skipped' ? 'warning' : 'error',
      rule: PAGE_FIELD_UNKNOWN,
      where,
      path: ref.path,
      message:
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

/**
 * [#30093] Is `ref` one a related list's `sort` prop yielded? A STORED page
 * sort lowers into the list door's ORDER BY, which answers an unknown name
 * `400 INVALID_SORT` on every load, so it is not the `skipped` miss this pass
 * grades: `validateSortableFields` asks every page sort slot existence,
 * provenance and sortability, under this family's ids, and it is the member the
 * page publish door runs. {@link relatedListFieldRefs} keeps yielding the
 * sort refs for its out-of-repo callers; only this walk sets them aside.
 */
function isPageSortRef(ref: FieldRef, propsPath: string): boolean {
  const sortPath = `${propsPath}.sort`;
  return ref.path === sortPath || ref.path.startsWith(`${sortPath}[`) || ref.path.startsWith(`${sortPath}.`);
}

export function validatePageFieldBindings(stack: AnyRec): PageFieldFinding[] {
  const findings: PageFieldFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  // object name → its field names. Built with `recordsOf` so BOTH `fields`
  // shapes (array of `{name}` and name-keyed map) resolve. [#30383] Over the
  // objects as served, every `objectExtensions` field folded in, as the graph
  // below: a binding naming a field a sibling package adds is served.
  const served = { objects: objectsAsServed(stack).objects };
  const objectFields = indexObjectFields(served);
  // [#8340] The provenance index alongside the existence one — same keying,
  // asked on the path where the existence check stays silent.
  const unprovisionedAnchors = indexUnprovisionedAnchors(stack);
  // [#13855] object name → its declared field-group keys, for `section.group`.
  const objectFieldGroups = indexObjectFieldGroups(stack);
  // [#23013] Field DEFINITIONS (type, `multiple`), for the one question a
  // name index cannot answer: is a counted field multi-valued?
  const objectGraph = indexObjectGraph(served);

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!page || typeof page !== 'object') continue;
    const pageName = strName(page.name) ?? `#${pi}`;

    const checkRefs = (refs: readonly FieldRef[], objectName: string | undefined, where: string) => {
      findings.push(
        ...checkFieldRefs(refs, objectName, objectFields, where, 'skipped', unprovisionedAnchors),
      );
    };

    for (const { component, path, objectName, inheritedObject } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = strName(component.type);
      const props = isRec(component.properties) ? component.properties : undefined;
      if (!type || !props) continue;
      const where = `page "${pageName}" · ${type}`;
      const base = `${path}.properties`;

      if (type === RELATED_LIST_TYPE) {
        // [#23207] A related list carries TWO object bindings, and each batch
        // is judged against its own. The node-level `dataSource` is the CHILD
        // rows (its published meaning: the renderer maps `dataSource.object`
        // onto `objectName`), so it binds the child-side refs and never the
        // parent; without it, `properties.objectName` names the child.
        const split = relatedListFieldRefs(props, base);
        const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
        // [#30093] The list's `sort` is a stored page sort, judged by
        // `validateSortableFields` at the list door's grade (see
        // {@link isPageSortRef}); every other child-side ref stays here.
        checkRefs(
          split.related.filter((ref) => !isPageSortRef(ref, base)),
          strName(dataSource?.object) ?? split.relatedObject,
          where,
        );
        // `relationshipValueField` names a field on the PARENT — the record the
        // list hangs off, never its own child `dataSource`. The parent is the
        // list's own `parentDataSource.object` when it declares one (ruling B on
        // objectui#12296, the parent binding #23134 added), else the object the
        // list INHERITS: its container's binding, else the page object.
        const parentDataSource = isRec(props.parentDataSource) ? props.parentDataSource : undefined;
        checkRefs(split.parent, strName(parentDataSource?.object) ?? inheritedObject, where);
        // The add-picker resolves against its own object.
        checkRefs(split.picker, split.pickerObject, where);
        continue;
      }

      const refs = componentFieldRefs(type, props, base);
      if (!refs) continue; // unregistered / non-field component — skip silently
      checkRefs(refs, objectName, where);

      // [#13855] The other question a section can raise: not "is this field
      // real?" but "is this GROUP real?". Same walk, same object binding.
      findings.push(
        ...checkSectionGroupRefs(
          componentSectionGroupRefs(type, props, base) ?? [],
          objectName,
          objectFieldGroups,
          where,
          PAGE_SECTION_GROUP_UNKNOWN,
        ),
      );

      // [#23013] The third question, about the field a section heading
      // COUNTS: does it exist (the shared existence core, `counted`, which
      // gates), and once it does, is it multi-valued?
      const countRefs = componentSectionCountRefs(type, props, base) ?? [];
      if (countRefs.length > 0) {
        findings.push(
          ...checkFieldRefs(countRefs, objectName, objectFields, where, 'counted', unprovisionedAnchors),
          ...checkSectionCountRefs(countRefs, objectName, objectGraph, where),
        );
      }
    }

    // ── interfaceConfig (list pages) ──
    // Bound by `interfaceConfig.source`, falling back to the page's object.
    const cfg = isRec(page.interfaceConfig) ? page.interfaceConfig : undefined;
    if (cfg) {
      const cfgObject = strName(cfg.source) ?? strName(page.object);
      const base = `pages[${pi}].interfaceConfig`;
      // [#30093] `cfg.sort` is a stored page sort: `validateSortableFields`
      // judges it, at the list door's grade.
      const refs: FieldRef[] = [
        ...fieldRefsFrom(cfg.columns, `${base}.columns`),
        ...filterFieldRefs(cfg.filterBy, `${base}.filterBy`),
      ];
      const userFilters = isRec(cfg.userFilters) ? cfg.userFilters : undefined;
      if (userFilters) {
        refs.push(...fieldRefsFrom(userFilters.fields, `${base}.userFilters.fields`));
      }
      checkRefs(refs, cfgObject, `page "${pageName}" · interfaceConfig`);
    }
  }

  return findings;
}
