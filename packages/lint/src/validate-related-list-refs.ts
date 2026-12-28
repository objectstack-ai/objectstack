// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27069 — related-list name integrity] Every name an object gives one of its
 * related lists — each `relatedLists[i]` (the business order of its record
 * page's related lists) and each `fieldGroups[i].relatedList` (a group that
 * stands for one body table) — must match an INBOUND relationship: a `lookup`
 * / `master_detail` field of a child object whose `reference` is this object.
 * An entry is a child object name (every relationship of that child) or
 * `object.field` (that one FK).
 *
 * ## Why a lint rule as well as `defineStack`
 *
 * `defineStack` already refuses such an entry (`STACK_CROSS_REFERENCE_INVALID`,
 * `collectRelatedListNameErrors` in `@objectstack/spec`), so `os validate` and
 * `os build` refuse it. The runtime publish door does not run `defineStack`:
 * an object written through `PUT /api/v1/meta/object` — Studio's object form,
 * a REST `/meta` author, an MCP/AI author — is judged by the authoring rules
 * alone, and the object parse cannot judge a cross-object name. Without this
 * member the door stored a misspelt entry, and the record page placed nothing
 * for it, silently. This rule gives the door the same verdict: `error`, and the
 * same sentence `defineStack` writes (held equal by this rule's test).
 *
 * ## Which children are judged — the universe the caller hands over
 *
 * The children are the stack's `objects` (map or array form) as the registry
 * serves them, since an extension can be the one that adds the FK: every
 * `objectExtensions` field folded in through the package's one fold
 * (`objectsAsServed`, #30383). A field record is read by name in either
 * `fields` shape. An object the stack does not declare is not a child here
 * even when an extension targets it: its own declaration, and so the FKs it
 * declares, may live in a package this stack does not carry (the per-package
 * leg of `os build` holds one body's objects), so its extensions alone are not
 * its field set, and it falls to the rule for an unknown child below.
 *
 *  - A named child that IS in the stack but carries no such FK is refused on
 *    every surface: that child's fields are known.
 *  - A named child that is NOT in the stack is refused only when the stack is
 *    the whole collection the host serves — the runtime gate on a write with
 *    no package closure in force (`wholeCollection`, the #24668 reading:
 *    registry plus stored rows, unnarrowed), where a child missing from it
 *    exists nowhere. Under a package closure a child outside it may be a
 *    downstream package's object that points in, which the closure does not
 *    carry by construction; on the CLI it may be a sibling package's or a
 *    platform object, and `defineStack` judges it there with the artifact's
 *    scope. Both stay unjudged here.
 *
 * ## A record pointer is an inbound relationship of every object (#40888)
 *
 * A child's `text` field declaring `referenceVia` (`isRecordPointerRelationship`,
 * `@objectstack/spec/data`) points at a record of whatever object its sibling
 * column names, so it is counted as an inbound relationship of every object:
 * `relatedLists: ['sys_task', 'sys_note']` passes wherever those children are
 * in view, and the record page draws their rows whose pair names the record.
 * A bare name of a child that also has an FK to this object keeps naming its
 * FKs alone (the pointer is `child.field`), and a pointer whose `referenceVia`
 * names no other field of the child is none. Never a body table, so a field
 * group naming only pointers is `related-list-group-not-body`, with
 * `fieldGroupPointerListRefusal`'s sentence.
 * The built-in tab names and the activity-stream parts keep their branches,
 * which run first, and a child carrying one of those names gives no pointer
 * list (`isPointerRelatedListChild`). The sentence is `defineStack`'s.
 *
 * The audit / ownership FKs (`created_by`, `updated_by`, `owner_id`) never
 * become a related list (objectui `deriveRelatedLists`), so they are not
 * inbound relationships an entry may name — the set `defineStack` excludes.
 *
 * ## A field group names body tables only (#27478)
 *
 * A field group's `relatedList` places a BODY TABLE: it makes the list of any
 * `lookup` / `master_detail` FK one at the group (#35889, #41413: where a
 * child's table sits is the parent's declaration, `isGroupPlaceableRelationship`
 * in `@objectstack/spec/data`). So a group whose entry names a relationship
 * that derives no list — one suppressed by `relatedList: false` — is
 * `related-list-group-not-body` at `error`: the
 * record page would draw nothing at the group. Judged on the same children as
 * the name check above (a child the stack holds, whose FK keys are known), and
 * the sentence is `fieldGroupBodyTableRefusal`'s, the one `defineStack` writes.
 * `relatedLists` entries are not judged this way: they order body tables and
 * side cards alike.
 *
 * ## A placing group's own child field names
 *
 * A group that places a child (`fieldGroups[i].relatedList`, `child` or
 * `child.fk`) names that child's fields in `tableColumns`, `formColumns[].name`
 * and `amountField`. Each is judged as an entry's `columns` are (same rule,
 * `related-list-column-unknown`, same path resolution for a dotted name, the
 * same unjudged-child rule); the message names the parent, the group's key and
 * the name.
 *
 *  - `formColumns[].name` and `amountField` must be a PLAIN field of the child
 *    (or an injected column), never a dotted path, even one that resolves: an
 *    entry cell writes the child row's own field, and the total sums
 *    `row[amountField]`, so a value over a relationship hop is a cell nobody
 *    saves and a total nobody computes. `tableColumns` are read columns, and a
 *    dotted one keeps the path resolution above (ruling 7732150933, Q4/Q5).
 *  - An object extension's groups are judged the same way, with the extended
 *    object as the parent: its `fieldGroups` and each `place[].group`, at the
 *    top level or, with `packages[]`, in each package body (each group once).
 *    The group's `relatedList` name is judged too (`related-list-ref-unknown`,
 *    the object's verdict, on the same children), and so is what it names
 *    (#42462): a group naming record pointers only, or an FK whose list is
 *    suppressed, is `related-list-group-not-body`, with the object's sentence
 *    opened by the extension's position (`extensionGroupNotBodyRefusal`,
 *    `@objectstack/spec/data`).
 *
 * ## The built-in tabs and an entry's own columns (#35897, #35899)
 *
 * A `relatedLists` entry is a bare name or `{ list, label?, columns?, recordLink? }`; the
 * name is read through `relatedListEntryName` (`@objectstack/spec/data`).
 *
 *  - The three built-in tab names (`RECORD_PAGE_BUILTIN_TABS`:
 *    `sys_attachment`, `sys_approval_request`, `sys_activity`) name the record
 *    page's own tabs, never a child, so they are not judged as one.
 *    `sys_attachment` on an object that does not enable files draws nothing:
 *    `related-list-attachments-off` at `warning`, since turning files on
 *    later makes the entry live, and the entry is not wrong in itself.
 *  - `sys_comment` and `sys_audit_log` are parts of the activity stream
 *    (`RELATED_LIST_BUILTIN_PART_OF`), not tabs: `related-list-stream-part`
 *    at `warning`, prescribing `sys_activity`, in place of the unknown-name
 *    verdict such a name would otherwise earn where the platform object is
 *    in view.
 *  - An object entry's `columns` are fields of the child it names: each is
 *    judged against every child that entry names whose fields are known (the
 *    authored fields and the registry-injected columns), and a miss is
 *    `related-list-column-unknown` at `error`: the list would draw an empty
 *    column. A child left unjudged above is left unjudged here. A dotted
 *    column (`account.industry`) keeps the field-path family's resolution
 *    (`resolveFieldPath`, relationship hops from the child, as
 *    `validate-object-field-refs` walks `lookupFilters[].field`); a path the
 *    graph cannot answer is left unjudged, as there.
 *  - [#35901] An object extension's list placement (`place: [{ list,
 *    columns }]`, at the top level or, with `packages[]`, in each package
 *    body) carries its columns as an entry does; they are judged the same
 *    way, against the child the placement names.
 *  - [#46178] An entry's `recordLink.recordId`, on an object, a placement or a
 *    paired `.custom` arrangement, is a reference of the child that holds one
 *    record (`related-list-record-link.ts`): anything else is
 *    `related-list-column-unknown` at `error`, since no row could lead there.
 *
 * ## The `object_extension` save door (#42394)
 *
 * The door judges the written extension's groups and placements, and charges
 * it with no finding an object already earned as stored: the sentence of a
 * stored dangling name spells the parent's inbound relationships, which the
 * written entry's fields can change (`RelatedListRefOptions.extensionWrite`).
 */

import {
  extensionGroupNotBodyRefusal,
  fieldGroupBodyTableRefusal,
  fieldGroupPointerListRefusal,
  injectedSystemColumnDefs,
  isPointerRelatedListChild,
  isRecordPageBuiltinTab,
  isRecordPointerRelationship,
  relatedListEntryName,
  RELATED_LIST_BUILTIN_PART_OF,
  type NamedInboundRelationship,
} from '@objectstack/spec/data';
import {
  describeFieldPathVerdict,
  indexServedObjectGraph,
  isUnjudgeable,
  objectsAsServed,
  recordsOf,
  resolveFieldPath,
  type ObjectGraph,
} from './object-graph.js';
import { recordLinkFieldOf, recordLinkHint, recordLinkRefusal } from './related-list-record-link.js';
import { injectedColumnsFor } from './system-fields.js';

/** A related-list entry that matches no inbound relationship of its object. */
export const RELATED_LIST_REF_UNKNOWN = 'related-list-ref-unknown';

/** A field group's `relatedList` naming a relationship that is not a body table. */
export const RELATED_LIST_GROUP_NOT_BODY = 'related-list-group-not-body';

/** A `relatedLists` object entry's `columns` naming no field of the child it names, or its `recordLink` no lookup of it. */
export const RELATED_LIST_COLUMN_UNKNOWN = 'related-list-column-unknown';

/** `relatedLists` names `sys_attachment` on an object that does not enable files. */
export const RELATED_LIST_ATTACHMENTS_OFF = 'related-list-attachments-off';

/** `relatedLists` names a part of the activity stream (`sys_comment`, `sys_audit_log`) as a tab. */
export const RELATED_LIST_STREAM_PART = 'related-list-stream-part';

export interface RelatedListRefFinding {
  /**
   * `error` for a name or column that places nothing (the verdict `defineStack`
   * gives for a name); `warning` for a built-in tab entry that draws nothing
   * on this object today (`related-list-attachments-off`,
   * `related-list-stream-part`).
   */
  severity: 'error' | 'warning';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `object "crm_lead" › relatedLists`. */
  where: string;
  /** Machine path, e.g. `objects[0].relatedLists[1]`. */
  path: string;
  message: string;
  hint: string;
}

export interface RelatedListRefOptions {
  /**
   * The stack's `objects` is the whole collection the host serves, so a child
   * missing from it exists nowhere and is refused. Set by the runtime gate on
   * a write with no package closure in force; absent on the CLI.
   */
  wholeCollection?: boolean;
  /**
   * The stack is the `object_extension` save door's snapshot: the written
   * entry is its only `objectExtensions` member, folded onto `objects` as
   * served. A finding on one of the objects' own entries (its `relatedLists`,
   * its `fieldGroups`) that the same entry already earns with the written
   * entry left out is that object's stored condition, never this write's, and
   * is not reported. The gate's differential compares whole sentences, and
   * the `related-list-ref-unknown` sentence spells the parent's inbound
   * relationships, which a lookup or record pointer the entry adds changes:
   * without this, every save of such an extension, a label-only edit
   * included, read a stored dangling name as new and was refused. A finding
   * the entry creates on an object (an entry that resolved without it) is
   * still reported, and so is every finding on the entry itself. Set by the
   * runtime gate on an `object_extension` write only; absent on the CLI.
   */
  extensionWrite?: boolean;
}

type AnyRec = Record<string, unknown>;

/** A finding located on an entry of the stack's `objects` (map or array form), not on an extension. */
const OBJECT_ENTRY_PATH = /^objects[.[]/;

const isRec = (v: unknown): v is AnyRec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Never a related list, so never an inbound relationship (objectui `AUDIT_FK_FIELDS`). */
const AUDIT_FKS: ReadonlySet<string> = new Set(['created_by', 'updated_by', 'owner_id']);

const HINT =
  'Name a child object that has a lookup / master_detail field pointing at this object (or a record pointer, ' +
  'a text field declaring referenceVia), ' +
  'or object.field to pick one FK of a child with several; remove the entry otherwise.';

const NOT_BODY_HINT =
  "Remove relatedList: false from the child's FK, name only a list it may place as object.field, or remove " +
  "the group's relatedList.";

const POINTER_NOT_BODY_HINT =
  "Remove the group's relatedList: a record pointer list (a text field declaring referenceVia) is never a body " +
  'table. Name it in relatedLists to show it as a tab.';

/**
 * The clause of a `related-list-ref-unknown` sentence that spells the parent's
 * inbound relationships ({@link spell}), up to the sentence's fixed close.
 */
const INBOUND_CLAUSE = /; (?:it has none|the inbound relationships are '[^']*'(?:, '[^']*')*)(?=\. Name the child object)/;

/**
 * [#42467] A `related-list-ref-unknown` sentence with its inbound-relationship
 * clause taken out: the finding's identity across the runtime gate's passes.
 *
 * The sentence spells every inbound relationship of the parent, so a write
 * that adds or removes one (an object save adding a lookup to the parent, or a
 * record pointer, an inbound relationship of every object) respells a stored
 * dangling name's finding without changing whether the entry dangles. The
 * gate's differential compares whole sentences, so it read the stored
 * condition as this write's and refused the save. Whether an entry dangles is
 * the rule, the parent and the position (its `where` and `path`) and the
 * entry's own words, all kept here; only the spelled list is dropped. Any
 * other sentence is returned unchanged.
 */
export function relatedListRefStableMessage(message: string): string {
  return message.replace(INBOUND_CLAUSE, '; (inbound relationships)');
}

/**
 * What a `related-list-group-not-body` sentence says after the group's entry:
 * the relationships the entry names (hidden FKs, the placeable ones it offers
 * instead, or record pointers) and the prescription built from them.
 */
const NOT_BODY_ACCOUNT = /(\.relatedList '[^']*') names (?:a related list that does not exist|a record pointer list)\b[\s\S]*$/;

/**
 * [#42969] A `related-list-group-not-body` sentence cut after the group's
 * entry: the finding's identity across the runtime gate's passes.
 *
 * The rest of the sentence spells every relationship the entry names, so an
 * object save that adds, hides or shows one FK of the named child respells a
 * stored group's finding: a second lookup adds the placeable-list clause, and
 * a second hidden FK (or one of two shown again) changes the list of hidden
 * ones. The group was already refused before such a save, and the gate read
 * its finding as this write's. The rule, the parent and the position (its
 * `where` and `path`) and the group's own entry are kept; a group that could
 * be placed before the save has no finding to cancel, so making it
 * unplaceable is still refused. Any other sentence is returned unchanged.
 *
 * The `object_extension` door already judges a stored object's group this way
 * (`RelatedListRefOptions.extensionWrite`: rule and path).
 */
export function relatedListGroupNotBodyStableMessage(message: string): string {
  return message.replace(NOT_BODY_ACCOUNT, '$1 names (no body table)');
}

/** The inbound relationships, spelled the way an entry may name them. */
function spell(relationships: ReadonlyArray<{ child: string; field: string }>): string {
  if (relationships.length === 0) return 'it has none';
  const perChild = new Map<string, number>();
  for (const r of relationships) perChild.set(r.child, (perChild.get(r.child) ?? 0) + 1);
  const names = relationships.map((r) => (perChild.get(r.child) === 1 ? r.child : `${r.child}.${r.field}`));
  return `the inbound relationships are ${[...new Set(names)].map((n) => `'${n}'`).join(', ')}`;
}

/**
 * Validate every object's `relatedLists` entries and field-group `relatedList`
 * names against the inbound relationships the stack's objects declare. Pure
 * `(stack) => Finding[]`; no I/O, safe on the parsed stack and the raw config.
 */
export function validateRelatedListRefs(stack: AnyRec, options?: RelatedListRefOptions): RelatedListRefFinding[] {
  if (options?.extensionWrite && isRec(stack)) {
    // The objects' own entries judged with the written entry left out: what
    // each already earns as stored (see `extensionWrite`).
    const { objectExtensions: _written, ...withoutWritten } = stack;
    const stored = new Set(
      validateRelatedListRefs(withoutWritten, { ...options, extensionWrite: false })
        .filter((f) => OBJECT_ENTRY_PATH.test(f.path))
        .map((f) => `${f.rule}\u0000${f.path}`),
    );
    return validateRelatedListRefs(stack, { ...options, extensionWrite: false })
      .filter((f) => !OBJECT_ENTRY_PATH.test(f.path) || !stored.has(`${f.rule}\u0000${f.path}`));
  }
  const findings: RelatedListRefFinding[] = [];
  if (!isRec(stack)) return findings;
  const objects = recordsOf(stack.objects);
  if (objects.length === 0) return findings;

  // Child object name → its fields by name, as served (see the header).
  const fieldsByObject = new Map<string, Map<string, AnyRec>>();
  // Child object name → the registry-injected columns it carries (#35899: an entry's `columns`).
  const injectedByObject = new Map<string, ReadonlySet<string>>();
  const injectedDefsByObject = new Map<string, ReturnType<typeof injectedSystemColumnDefs>>();
  const merge = (child: string, fields: AnyRec[]): void => {
    const byName = fieldsByObject.get(child) ?? new Map<string, AnyRec>();
    for (const f of fields) if (typeof f.name === 'string') byName.set(f.name, f);
    fieldsByObject.set(child, byName);
  };
  // The graph a dotted column's relationship hops are walked on (built on first need).
  let graph: ObjectGraph | undefined;
  for (const obj of objectsAsServed(stack).objects) {
    if (typeof obj.name !== 'string') continue;
    merge(obj.name, recordsOf(obj.fields));
    injectedByObject.set(obj.name, injectedColumnsFor(obj));
    injectedDefsByObject.set(obj.name, injectedSystemColumnDefs(obj));
  }

  /**
   * The sentence for a name that is no field of `child` (an authored field, an
   * injected column, or a relationship path from it that resolves), or
   * `undefined` when it is one or the child's fields are not known.
   */
  const unknownNameMessage = (child: string, column: unknown, at: string, shows: string): string | undefined => {
    const fields = fieldsByObject.get(child);
    if (!fields || typeof column !== 'string' || fields.has(column)) return undefined;
    if ((injectedByObject.get(child) ?? new Set<string>()).has(column)) return undefined;
    if (!column.includes('.')) {
      return `${at} '${column}' is not a field of '${child}', the child whose rows ${shows}, so the column would draw empty.`;
    }
    // A relationship path from the child, judged as the field-path family judges one.
    graph ??= indexServedObjectGraph(stack);
    const verdict = resolveFieldPath(graph, child, column);
    if (!verdict || isUnjudgeable(verdict)) return undefined;
    const account = describeFieldPathVerdict(verdict, column, at);
    if (!account) return undefined; // the path resolves
    return `${account.message} The path is walked from '${child}', the child whose rows ${shows}, so the column would draw empty.`;
  };

  /**
   * [#35899] A list entry's own `columns`, judged against the child whose rows
   * the list shows (a `relatedLists` object entry, and since #35901 an object
   * extension's list placement): each must be a field of the child, an
   * injected column, or a relationship path from it that resolves.
   */
  const judgeColumns = (child: string, columns: readonly unknown[], name: string, subject: string, where: string, path: string): void => {
    columns.forEach((column, c) => {
      const message = unknownNameMessage(child, column, `${subject}.columns[${c}]`, `the list '${name}' shows`);
      if (message === undefined) return;
      findings.push({
        severity: 'error',
        rule: RELATED_LIST_COLUMN_UNKNOWN,
        where,
        path: `${path}.columns[${c}]`,
        message,
        hint:
          `Name a field of '${child}' (a related-list column is a field of the child object), ` +
          'or drop the entry\'s columns and let them derive.',
      });
    });
  };

  /**
   * [#46178] A list entry's `recordLink`: the lookup of the child whose record
   * a row leads to (`recordLinkRefusal`). `hangsOn` is `hangsOnOf`'s answer.
   */
  const judgeRecordLink = (child: string, entry: AnyRec, subject: string, where: string, path: string, hangsOn?: string): void => {
    const field = recordLinkFieldOf(entry);
    const fields = fieldsByObject.get(child);
    if (field === undefined || !fields) return;
    const message = recordLinkRefusal(
      `${subject}.recordLink.recordId`, child, field, fields.get(field) ?? injectedDefsByObject.get(child)?.[field], hangsOn,
    );
    if (message === undefined) return;
    findings.push({
      severity: 'error',
      rule: RELATED_LIST_COLUMN_UNKNOWN,
      where,
      path: `${path}.recordLink.recordId`,
      message,
      hint: recordLinkHint(child),
    });
  };

  /** A group's owner and position in a message: `Object 'x' fieldGroups[0] 'lines'`. */
  const groupSubject = (owner: string, at: string, group: AnyRec): string =>
    typeof group.key === 'string' ? `${owner} ${at} '${group.key}'` : `${owner} ${at}`;

  /**
   * The child field names a placing field group writes (`tableColumns`,
   * `formColumns[].name`, `amountField`) are judged against the child(ren) the
   * group's `relatedList` names, as a `relatedLists` entry's columns are; the
   * message names the parent, the group's key and the name. `owner` and
   * `position` place the group (`Object 'x'`, `fieldGroups[0]`); a keyless
   * group is named by its position (`the group at fieldGroups[0]`).
   */
  const judgeGroupNames = (
    group: AnyRec, owner: string, position: string, named: readonly NamedInboundRelationship[], where: string, path: string,
  ): void => {
    const subject = groupSubject(owner, position, group);
    // [key, name, plain]: `plain` = the name must be a field of the child itself (no path).
    const names: Array<[string, unknown, boolean]> = [];
    if (Array.isArray(group.tableColumns)) group.tableColumns.forEach((n, c) => names.push([`tableColumns[${c}]`, n, false]));
    if (Array.isArray(group.formColumns)) {
      group.formColumns.forEach((col, c) => names.push([`formColumns[${c}].name`, isRec(col) ? col.name : undefined, true]));
    }
    if (group.amountField !== undefined) names.push(['amountField', group.amountField, true]);
    if (names.length === 0) return;
    const shows = typeof group.key === 'string' ? `the group '${group.key}' places` : `the group at ${position} places`;
    for (const child of new Set(named.map((r) => r.child))) {
      for (const [key, name, plain] of names) {
        const at = `${subject}.${key}`;
        const message = plain && typeof name === 'string' && name.includes('.') && fieldsByObject.has(child)
          ? `${at} '${name}' is a dotted path, not a field of '${child}', the child whose rows ${shows}: ` +
            (key === 'amountField'
              ? 'the total sums a field of the child row itself, so there would be no total.'
              : 'an entry cell writes a field of the child row itself, so the cell would never be saved.')
          : unknownNameMessage(child, name, at, shows);
        if (message === undefined) continue;
        findings.push({
          severity: 'error',
          rule: RELATED_LIST_COLUMN_UNKNOWN,
          where,
          path: `${path}.${key}`,
          message,
          hint:
            `Name a field of '${child}' (a placing group's table, form and total columns are fields of the child object` +
            `${plain ? '; form and total columns are its own fields, never a dotted path' : ''}), ` +
            `or remove ${key.replace(/\[.*$/, '')} from the group and let it derive.`,
        });
      }
    }
  };

  // Parent name → its inbound relationships, in child then field order.
  const inbound = new Map<string, NamedInboundRelationship[]>();
  // [#40888] The record pointers: inbound relationships of every parent.
  const pointers: NamedInboundRelationship[] = [];
  for (const [child, fields] of fieldsByObject) {
    for (const [field, def] of fields) {
      if (isRecordPointerRelationship(def)) {
        // Its object half must be another field of the child (ADR-0052 §5).
        const via = def.referenceVia as string;
        if (isPointerRelatedListChild(child) && via !== field && fields.has(via)) pointers.push({ child, field, def });
        continue;
      }
      if (def.type !== 'lookup' && def.type !== 'master_detail') continue;
      if (typeof def.reference !== 'string' || AUDIT_FKS.has(field)) continue;
      const list = inbound.get(def.reference) ?? [];
      list.push({ child, field, def });
      inbound.set(def.reference, list);
    }
  }

  /** Every inbound relationship of `parentName`: its FKs, then the record pointers. */
  const relationshipsOf = (parentName: string): NamedInboundRelationship[] => [...(inbound.get(parentName) ?? []), ...pointers];

  /**
   * The inbound relationships of `parentName` an entry names: the one
   * `object.field`, or every FK of a bare child. [#40888] A bare child with no
   * FK to this object names its pointers; one with an FK keeps naming its FKs alone.
   */
  const namedByFor = (parentName: string, entry: string): NamedInboundRelationship[] => {
    const dot = entry.indexOf('.');
    if (dot !== -1) {
      const child = entry.slice(0, dot);
      const field = entry.slice(dot + 1);
      return relationshipsOf(parentName).filter((r) => r.child === child && r.field === field);
    }
    const own = (inbound.get(parentName) ?? []).filter((r) => r.child === entry);
    return own.length > 0 ? own : pointers.filter((r) => r.child === entry);
  };
  /**
   * [#46178] The relationship the list of an entry hangs on: the one its
   * `object.field` names, or the only one its bare child has to `parentName`.
   * `undefined` where the child has several, one list each.
   */
  const hangsOnOf = (parentName: string, entry: string): string | undefined => {
    if (entry.includes('.')) return entry.slice(entry.indexOf('.') + 1);
    const named = namedByFor(parentName, entry);
    return named.length === 1 ? named[0]!.field : undefined;
  };


  /**
   * An entry naming no inbound relationship of `parentName`: refused when its
   * child's fields are known, or the stack is the whole collection (see the
   * header). `owner` opens the sentence (`Object 'x'`, the one `defineStack`
   * writes, or `Object extension of 'x'`).
   */
  const judgeName = (
    parentName: string, owner: string, entry: unknown, subject: string, where: string, path: string,
  ): void => {
    if (typeof entry !== 'string' || entry.length === 0) return;
    const child = entry.includes('.') ? entry.slice(0, entry.indexOf('.')) : entry;
    if (namedByFor(parentName, entry).length > 0) return;
    if (!fieldsByObject.has(child) && !options?.wholeCollection) return;
    findings.push({
      severity: 'error',
      rule: RELATED_LIST_REF_UNKNOWN,
      where,
      path,
      // For an object, the sentence `defineStack` writes for the same entry, word for word.
      message:
        `${owner} ${subject} '${entry}' matches no inbound relationship of '${parentName}' ` +
        `(a lookup / master_detail field of a child object whose reference is '${parentName}', ` +
        `or a child's record pointer, a text field declaring referenceVia); ` +
        `${spell(relationshipsOf(parentName))}. Name the child object, or object.field when that child has more than one.`,
      hint: HINT,
    });
  };

  // Walk the raw collection so reported positions count what the author wrote.
  const raw = stack.objects;
  const entries: Array<[string, unknown]> = Array.isArray(raw)
    ? raw.map((obj, i) => [`objects[${i}]`, obj])
    : isRec(raw)
      ? Object.entries(raw).map(([name, def]) => [`objects.${name}`, isRec(def) ? { name, ...def } : def])
      : [];

  for (const [objPath, obj] of entries) {
    if (!isRec(obj) || typeof obj.name !== 'string' || obj.name.length === 0) continue;
    const parentName = obj.name;
    const namedBy = (entry: string): NamedInboundRelationship[] => namedByFor(parentName, entry);
    const judge = (entry: unknown, subject: string, key: string, path: string): void =>
      judgeName(parentName, `Object '${parentName}'`, entry, subject, `object "${parentName}" › ${key}`, path);

    if (Array.isArray(obj.relatedLists)) {
      obj.relatedLists.forEach((entry, i) => {
        const path = `${objPath}.relatedLists[${i}]`;
        const name = relatedListEntryName(entry);
        if (name === undefined) return;
        if (isRecordPageBuiltinTab(name)) {
          const enable = isRec(obj.enable) ? obj.enable : undefined;
          if (name === 'sys_attachment' && enable?.files !== true) {
            findings.push({
              severity: 'warning',
              rule: RELATED_LIST_ATTACHMENTS_OFF,
              where: `object "${parentName}" › relatedLists`,
              path,
              message:
                `Object '${parentName}' relatedLists[${i}] 'sys_attachment' places the attachments tab, but ` +
                `'${parentName}' does not enable files (enable.files), so the record page draws no attachments tab.`,
              hint: "Set enable: { files: true } on the object to show attachments, or remove 'sys_attachment'.",
            });
          }
          return;
        }
        const partOf = RELATED_LIST_BUILTIN_PART_OF[name];
        if (partOf !== undefined) {
          findings.push({
            severity: 'warning',
            rule: RELATED_LIST_STREAM_PART,
            where: `object "${parentName}" › relatedLists`,
            path,
            message:
              `Object '${parentName}' relatedLists[${i}] '${name}' is part of the record page's activity stream, ` +
              `not a tab of its own, so it places nothing; the stream's tab is '${partOf}'.`,
            hint: `Write '${partOf}' to place the activity stream tab (activities, discussion and field changes in one stream).`,
          });
          return;
        }
        judge(name, `relatedLists[${i}]`, 'relatedLists', path);
        if (!isRec(entry)) return;
        // [#35899] The entry's own columns: fields of every child it names whose fields are known.
        for (const child of new Set(namedBy(name).map((r) => r.child))) {
          const subject = `Object '${parentName}' relatedLists[${i}]`;
          const where = `object "${parentName}" › relatedLists`;
          if (Array.isArray(entry.columns)) judgeColumns(child, entry.columns, name, subject, where, path);
          judgeRecordLink(child, entry, subject, where, path, hangsOnOf(parentName, name));
        }
      });
    }
    if (Array.isArray(obj.fieldGroups)) {
      obj.fieldGroups.forEach((group, i) => {
        if (!isRec(group) || group.relatedList === undefined) return;
        const path = `${objPath}.fieldGroups[${i}].relatedList`;
        judge(group.relatedList, `fieldGroups[${i}].relatedList`, 'fieldGroups', path);
        if (typeof group.relatedList !== 'string' || group.relatedList.length === 0) return;
        const named = namedBy(group.relatedList);
        judgeGroupNames(group, `Object '${parentName}'`, `fieldGroups[${i}]`, named, `object "${parentName}" › fieldGroups`, `${objPath}.fieldGroups[${i}]`);
        // [#40888] A group naming only record pointers: never a body table.
        const pointerMessage = fieldGroupPointerListRefusal(parentName, i, group.relatedList, named);
        const message = pointerMessage ?? fieldGroupBodyTableRefusal(parentName, i, group.relatedList, named);
        if (message === undefined) return;
        findings.push({
          severity: 'error',
          rule: RELATED_LIST_GROUP_NOT_BODY,
          where: `object "${parentName}" › fieldGroups`,
          path,
          // The sentence `defineStack` writes for the same group, word for word.
          message,
          hint: pointerMessage === undefined ? NOT_BODY_HINT : POINTER_NOT_BODY_HINT,
        });
      });
    }
  }

  // [#35901] An object extension's list placement carries `columns` as a
  // `relatedLists` entry does, and they are judged the same way, against the
  // child the placement names (its package's own, so in view where the
  // extension is authored). Its placing groups (`fieldGroups`, `place[].group`)
  // are judged as an object's are, the extended object as the parent: the
  // group's `relatedList` name (`related-list-ref-unknown`), the child field
  // names it writes (`related-list-column-unknown`), and (#42462) whether it
  // may place what it names (`related-list-group-not-body`).
  //
  // Read as `objectExtensionsByTarget` reads them: with `packages[]`, each
  // package body; without it, the top level. An artifact's top level repeats
  // its bodies' collections (the union stack `os build` judges folds them
  // back), so reading both reported each extension finding twice.
  const extensionBodies: Array<[string, unknown]> = Array.isArray(stack.packages)
    ? stack.packages.map((entry, i): [string, unknown] => [
      `packages[${i}].manifest.`,
      isRec(entry) && isRec(entry.manifest) ? entry.manifest.objectExtensions : undefined,
    ])
    : [['', stack.objectExtensions]];
  for (const [at, extensions] of extensionBodies) {
    if (!Array.isArray(extensions)) continue;
    extensions.forEach((ext, j) => {
      if (!isRec(ext) || typeof ext.extend !== 'string') return;
      const target = ext.extend;
      const owner = `Object extension of '${target}'`;
      // A placing group the extension adds, judged with the extended object as its parent.
      const judgeExtensionGroup = (group: unknown, position: string, key: string): void => {
        if (!isRec(group) || typeof group.relatedList !== 'string' || group.relatedList.length === 0) return;
        const where = `object extension of "${target}" › ${key}`;
        const path = `${at}objectExtensions[${j}].${position}`;
        judgeName(target, owner, group.relatedList, `${position}.relatedList`, where, `${path}.relatedList`);
        const named = namedByFor(target, group.relatedList);
        judgeGroupNames(group, owner, position, named, where, path);
        // [#42462] A group naming what it cannot place: record pointers only, or an FK whose list is suppressed.
        const refusal = extensionGroupNotBodyRefusal(target, position, group.relatedList, named);
        if (refusal === undefined) return;
        findings.push({
          severity: 'error',
          rule: RELATED_LIST_GROUP_NOT_BODY,
          where,
          path: `${path}.relatedList`,
          message: refusal.message,
          hint: refusal.pointer ? POINTER_NOT_BODY_HINT : NOT_BODY_HINT,
        });
      };
      if (Array.isArray(ext.fieldGroups)) {
        ext.fieldGroups.forEach((group, i) => judgeExtensionGroup(group, `fieldGroups[${i}]`, 'fieldGroups'));
      }
      // [#46178] The paired `.custom` arrangement's own entries carry `recordLink` too.
      if (Array.isArray(ext.relatedLists)) {
        ext.relatedLists.forEach((entry, i) => {
          const name = relatedListEntryName(entry);
          if (!isRec(entry) || name === undefined) return;
          judgeRecordLink(
            name.split('.', 1)[0]!, entry, `${owner} relatedLists[${i}]`, `object extension of "${target}" › relatedLists`,
            `${at}objectExtensions[${j}].relatedLists[${i}]`, hangsOnOf(target, name),
          );
        });
      }
      if (!Array.isArray(ext.place)) return;
      ext.place.forEach((entry, k) => {
        if (!isRec(entry)) return;
        if (isRec(entry.group)) judgeExtensionGroup(entry.group, `place[${k}].group`, 'place');
        if (typeof entry.list !== 'string') return;
        const list = entry.list;
        const child = list.includes('.') ? list.slice(0, list.indexOf('.')) : list;
        const path = `${at}objectExtensions[${j}].place[${k}]`;
        const where = `object extension of "${target}" › place`;
        if (Array.isArray(entry.columns)) judgeColumns(child, entry.columns, list, `${owner} place[${k}]`, where, path);
        judgeRecordLink(child, entry, `${owner} place[${k}]`, where, path, hangsOnOf(target, list));
      });
    });
  }
  return findings;
}
