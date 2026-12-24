// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43379] The headings of the child tables an object's field groups place
 * (`fieldGroups[].relatedList`), for the section walk in `i18n-walk.ts`: which
 * placing groups a page heads with their own label, and so need a translation
 * at `objects.<parent>._sections.<group>.label`. `deriveFieldGroupLayout`
 * drops these groups (they hold no fields), so the walk asks here.
 *
 * ## Where the label is drawn
 *
 *  - The parent's create and edit form heads the child's grid with it
 *    (`collectionHeading.ts` in `@object-ui/plugin-form`) and names its stop in
 *    the section navigation, or its tab, with it.
 *  - The record page heads the table with the LIST's title
 *    (`_relatedLists.<list>.label`, else the child's plural label), not with
 *    the group's. The one exception is a field tab (`fieldTabs`) the group
 *    leads: the tab takes the group's label, read at the tab's OWN lead group
 *    ({@link fieldTabHeadings}) — NOT the group the form heads the table with
 *    where two groups place it (`fieldTabTitleGroup` in `@object-ui/plugin-detail`).
 *  - [#43696] An `object-master-detail-form` block on a page is the same form,
 *    drawn whatever the object offers. It draws the children its own `details`
 *    list ({@link groupsAMasterDetailBlockNames}), heading each with the group
 *    that places it FIRST in the page order, as `MasterDetailForm` does
 *    (`collectionHeading.ts`), so only those count.
 *
 * ## So a group gets no key when
 *
 *  - its label is blank: the form heads the grid with the child's plural label
 *    (and names its stop or tab by the group's key; the spec requires a label);
 *  - it places no table: the child is in the stack and has no `lookup` /
 *    `master_detail` to this object, or that field says `relatedList: false`
 *    (`isGroupPlaceableRelationship`), the test the form itself uses;
 *  - an earlier group places every table it names: the first group heads it;
 *  - no form of the object is offered (`resolveCrudAffordances` and
 *    `canServeApiOperation` admit neither create nor edit, and no flow of the
 *    stack opens its form in a `screen` node), unless a master-detail block
 *    of a page draws the group's label, or the group leads a field tab. The
 *    tab needs a record page, so an object whose API answers no `get` has
 *    none; and a group whose child has its API closed
 *    (`enable.apiEnabled: false`) leads none, because the record page derives
 *    no list of such a child (`deriveRelatedLists`).
 *
 * A child with its API closed is still headed on the parent's FORM: the form
 * takes every child a group places (`attachInlineSubforms`), whatever the
 * child's `enable` says.
 *
 * [#43696] Which of two groups placing one child table comes first is the
 * group the FORM — and a master-detail block, the same form — heads the table
 * with, so it is the key to ask for there. The served order lists the owner's
 * groups first and an extension's placed groups after, whatever their
 * `after` / `before` anchors say; {@link fieldGroupPlacement} re-derives the
 * page order with the pure splice the registry itself uses (`inPlacementOrder`
 * / `placeInRounds` / `placementAnchorOf`, moved to `@objectstack/metadata-core`
 * by #44306 so lint reuses the rule instead of a runtime). A field tab does NOT
 * follow this collision: it is titled by the group its OWN `groups` list leads
 * with ({@link fieldTabHeadings}), even where the form heads the table with
 * another. The one position lint does not model is the registry's package-id
 * tie-break between two equal-priority extensions: it keeps the fold's
 * registration order, as every other placement read here does.
 *
 * The owner baseline comes from `config.objects` (`objectsAsServed` reads the
 * stack's own `objects`), so an object a `packages[]` stack declares at
 * top-level `objects` has one and is re-derived like any other. Where the stack
 * ONLY EXTENDS an object — it is never declared in `config.objects`, so there
 * are no owner `fieldGroups` to seed from — the splice seeds the anchor names no
 * placed group of the object brings (the unseen owner groups its extensions
 * anchor on), runs the same splice, and leaves those seeded names out of the
 * result ({@link fieldGroupPlacement}).
 *
 * A page authored as source (`kind: 'html' | 'react'`) is not read for blocks,
 * as in every walk over {@link walkPageComponents}.
 *
 * Where the stack cannot answer (the child, or the parent, is another
 * package's object), the heading counts as drawn: the group's label is the
 * stack's own text either way.
 */

import {
  apiExposureDenialReason,
  canServeApiOperation,
  fieldGroupsPlaceRelationship,
  isGroupPlaceableRelationship,
  readFieldGroupMembership,
  relatedListEntryName,
  relatedListNameCovers,
  resolveCrudAffordances,
} from '@objectstack/spec/data';
import {
  inPlacementOrder,
  placeInRounds,
  placementAnchorOf,
  type PlacementJob,
  type PlacementSlot,
} from '@objectstack/metadata-core';
import { objectExtensionsByTarget, objectsAsServed, recordsOf } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import { injectedColumnDefsFor } from './system-fields.js';

type AnyRec = Record<string, any>;

/** The parent object, as far as the stack knows it. */
export interface ChildTableParent {
  name: string;
  /** The field groups it is SERVED with, in order. */
  fieldGroups: readonly unknown[];
  /** The fields it is served with, by name. */
  fields: unknown;
  /** The object's own definition; absent for an object the stack does not define. */
  definition?: AnyRec;
  /** Its groups that draw a section of fields, each with those fields: they lead a field tab too. */
  fieldSections: ReadonlyMap<string, readonly string[]>;
}

export interface ChildTableHeadings {
  /** The placing groups whose label a page draws over a child table: group key to label. */
  drawnOn(parent: ChildTableParent): Map<string, string>;
  /**
   * Does the registry leave out this group of a `place` entry because its table
   * lists a child object ANOTHER package of the stack declares
   * (`applyExtensionPlacements`)? `carrier` is the placing package's position.
   */
  placesForeignChild(group: AnyRec, carrier: number): boolean;
}

/** A field group's `relatedList` name, or `undefined` for a group that places no table. */
function placedList(group: unknown): string | undefined {
  const list = relatedListEntryName((group as AnyRec | null | undefined)?.relatedList);
  return list === undefined || list === '' ? undefined : list;
}

/** The child object a list name (`child` or `child.field`) names. */
const childOf = (list: string): string => list.split('.', 1)[0]!;

/** Read a stack once, then answer per parent object. */
export function childTableHeadings(config: any): ChildTableHeadings {
  // Child object → its fields as served: its own, an extension's, and the
  // columns the registry injects. An object that declares none is unknown.
  const fieldsOf = new Map<string, Map<string, AnyRec>>();
  // The objects whose API is closed. Not `canServeApiOperation(…, 'list')`: the
  // record page still draws the list of a child that only leaves `list` out.
  const apiClosed = new Set<string>();
  for (const child of objectsAsServed(config).objects as AnyRec[]) {
    if (apiExposureDenialReason(child.enable, 'list') === 'api-disabled') apiClosed.add(child.name);
    const declared = recordsOf(child.fields) as AnyRec[];
    if (typeof child.name !== 'string' || declared.length === 0) continue;
    const fields = new Map<string, AnyRec>(injectedColumnDefsFor(child) as ReadonlyMap<string, AnyRec>);
    for (const field of declared) if (typeof field.name === 'string') fields.set(field.name, field);
    fieldsOf.set(child.name, fields);
  }
  const declaredBy = new Map<string, number>();
  (Array.isArray(config?.packages) ? config.packages : []).forEach((entry: any, carrier: number) => {
    for (const obj of recordsOf(entry?.manifest?.objects)) {
      if (typeof obj.name === 'string' && !declaredBy.has(obj.name)) declaredBy.set(obj.name, carrier);
    }
  });
  const screenForms = objectsOpenedByAScreen(config?.flows);
  const blocksOf = masterDetailBlocks(config?.pages);
  // [#43696] The page order of each object's served field groups, so the group
  // a page heads a child table with is the one the walk asks a heading for.
  const placement = fieldGroupPlacement(config);

  /** The tables `list` names on `parent`, each `child.field`; `undefined` when the stack does not know the child. */
  const tablesOf = (parent: string, list: string): string[] | undefined => {
    const child = childOf(list);
    const fields = fieldsOf.get(child);
    if (!fields) return undefined;
    return [...fields]
      .filter(([, def]) => def.reference === parent && isGroupPlaceableRelationship(def))
      .map(([field]) => `${child}.${field}`)
      .filter((table) => relatedListNameCovers(list, table));
  };

  const offersForm = (parent: ChildTableParent): boolean => {
    const def = parent.definition;
    if (!def || screenForms.has(parent.name)) return true;
    const crud = resolveCrudAffordances(def);
    return (crud.create && canServeApiOperation(def.enable, 'create')) || (crud.edit && canServeApiOperation(def.enable, 'update'));
  };

  // The lead child table (`child.field`) a placing group draws on the record
  // page, or `undefined`: the first table its `relatedList` names whose child
  // the record page still lists (its API is not closed, `deriveRelatedLists`).
  const leadTableOnRecordPage = (parentName: string, group: AnyRec | undefined): string | undefined => {
    const list = placedList(group);
    if (list === undefined) return undefined;
    return (tablesOf(parentName, list) ?? [list]).find((table) => !apiClosed.has(childOf(table)));
  };

  /**
   * [#43696] The child-table heading each field tab draws on the record page,
   * as `fieldTabPlacement` / `fieldTabTitleGroup` read it
   * (`buildDefaultPageSchema.ts`, `recordPageColumns.ts` in
   * `@object-ui/plugin-detail`): a tab is titled by the FIRST group its own
   * `groups` list leads with (tab order) that draws — a group that draws a
   * section of fields, or a group placing a table the record page has — read at
   * that leading group's `_sections` key. A tab a field group leads is titled
   * by a section heading the field-group walk already asks for, not a
   * child-table heading, so it yields none here. The FORM's first-placed
   * collision ({@link drawnOn}) plays NO part: a tab asks for whichever group it
   * lists, even where the form heads the table with another.
   */
  const fieldTabHeadings = (parent: ChildTableParent, servedGroups: AnyRec[]): Map<string, string> => {
    const byKey = new Map<string, AnyRec>();
    for (const group of servedGroups) if (typeof group?.key === 'string' && !byKey.has(group.key)) byKey.set(group.key, group);
    const headings = new Map<string, string>();
    const taken = new Set<string>();
    for (const tab of Array.isArray(parent.definition?.fieldTabs) ? parent.definition!.fieldTabs : []) {
      const keys: string[] = (Array.isArray(tab?.groups) ? tab.groups : []).filter((k: unknown): k is string => typeof k === 'string');
      let lead: string | undefined;
      let leadTable: string | undefined;
      for (const key of keys) {
        if (taken.has(key)) continue;
        const table = parent.fieldSections.has(key) ? undefined : leadTableOnRecordPage(parent.name, byKey.get(key));
        if (!parent.fieldSections.has(key) && table === undefined) continue;
        taken.add(key);
        if (lead === undefined) [lead, leadTable] = [key, table];
      }
      // A tab led by a table reads the key of the first group naming that table;
      // a tab led by a section yields no child-table heading.
      if (leadTable === undefined) continue;
      const titleKey = keys.find((key) => {
        const list = placedList(byKey.get(key));
        return list !== undefined && relatedListNameCovers(list, leadTable!);
      }) ?? lead!;
      const label = byKey.get(titleKey)?.label;
      if (typeof label === 'string' && label.trim() !== '') headings.set(titleKey, label);
    }
    return headings;
  };

  return {
    drawnOn(parent) {
      // The page's placement order of the served groups: of two groups placing
      // one child table, the one placed first heads it on the FORM and in a
      // master-detail block ([#43696]).
      const ordered = placement.order(parent.name, parent.fieldGroups as AnyRec[]);
      const labels = new Map<string, string>();
      const headed: string[] = [];
      for (const group of ordered) {
        const list = placedList(group);
        if (list === undefined || typeof group.key !== 'string' || labels.has(group.key)) continue;
        const free = (tablesOf(parent.name, list) ?? [list])
          .filter((table) => !headed.some((earlier) => relatedListNameCovers(earlier, table)));
        if (free.length === 0) continue;
        headed.push(...free);
        const label = typeof group.label === 'string' && group.label.trim() !== '' ? group.label : undefined;
        if (label !== undefined) labels.set(group.key, label);
      }
      const headings = new Map<string, string>();
      // The create / edit form heads each placed child table with its label.
      if (offersForm(parent)) for (const [key, label] of labels) headings.set(key, label);
      // The record page draws the group's label only inside a field tab it
      // leads, by the tab's OWN rule ([#43696] M1) — not the form's collision.
      if (canServeApiOperation(parent.definition?.enable, 'get')) {
        for (const [key, label] of fieldTabHeadings(parent, ordered)) headings.set(key, label);
      }
      for (const block of blocksOf.get(parent.name) ?? []) {
        for (const group of groupsAMasterDetailBlockNames(block, parent, ordered, (child) => fieldsOf.get(child))) {
          if (typeof group.key !== 'string' || headings.has(group.key)) continue;
          if (typeof group.label === 'string' && group.label.trim() !== '') headings.set(group.key, group.label);
        }
      }
      return headings;
    },
    placesForeignChild(group, carrier) {
      const list = placedList(group);
      const owner = list === undefined ? undefined : declaredBy.get(childOf(list));
      return owner !== undefined && owner !== carrier;
    },
  };
}

/** Reorders an object's served field groups into the page's placement order. */
interface FieldGroupPlacement {
  /**
   * The served groups of `objectName` in the order the page places them. An
   * object whose groups a `.custom` arrangement states whole is returned as
   * given (the arrangement fixes the order itself).
   */
  order(objectName: string, servedGroups: readonly AnyRec[]): AnyRec[];
}

/**
 * [#43696] The page's placement order of each object's served field groups —
 * the position `servedFieldGroupsByObject` leaves uncomputed (it lists the
 * owner's groups first and the placed ones after). Replays the registry's own
 * pure splice (`applyExtensionPlacements` in `@objectstack/objectql`, whose
 * ordering moved to `@objectstack/metadata-core` for lint to reuse, #44306):
 * seed the owner's declared groups, then splice each extension's placed group
 * at its `after` / `before` anchor, the extensions in placement order. For an
 * object the stack only extends (no owner groups, `config.objects` never
 * declares it), the splice seeds the anchor names no placed group brings and
 * strips them from the result (#43696 S3). Only the ORDER is taken from here;
 * which groups are served is `servedFieldGroupsByObject`'s answer, intersected
 * in by key.
 */
function fieldGroupPlacement(config: any): FieldGroupPlacement {
  // The owner's own `fieldGroups` keys per object, first declaration, in order.
  const ownKeys = new Map<string, string[]>();
  const readOwnGroups = (objects: unknown): void => {
    for (const obj of recordsOf(objects)) {
      const name = typeof obj.name === 'string' ? obj.name : undefined;
      if (name === undefined || ownKeys.has(name)) continue;
      ownKeys.set(name, (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : [])
        .map((group: any) => (group && typeof group === 'object' && typeof group.key === 'string' ? group.key : undefined))
        .filter((key: unknown): key is string => key !== undefined));
    }
  };
  // [#43696] S2(b): read the owner's declared groups from the SAME source the
  // served groups come from — `stack.objects` (`objectsAsServed`, which never
  // reads `packages[].manifest.objects`). A `packages[]` stack declares an
  // object at top-level `objects` too, and reading the manifest alone left that
  // object with no owner baseline.
  readOwnGroups(config?.objects);

  // Per target: the groups its extensions place, in placement order with their
  // anchors; and whether a `.custom` arrangement replaces the groups whole.
  const placedByTarget = new Map<string, Array<{ key: string; after?: string; before?: string }>>();
  const arranged = new Set<string>();
  for (const [target, exts] of objectExtensionsByTarget(config)) {
    if (exts.some((ext) => ext.fieldGroupArrangement !== undefined)) arranged.add(target);
    // `objectExtensionsByTarget` hands them in fold order (priority, then
    // registration); `inPlacementOrder` is the registry's own sort, a stable
    // no-op over that order once package-id is left unmodelled, as here.
    const placing = inPlacementOrder(exts.map((ext) => ({ priority: ext.priority, packageId: undefined as string | undefined, ext })));
    const placed: Array<{ key: string; after?: string; before?: string }> = [];
    for (const { ext } of placing) {
      // A `place` entry that adds a group, as it sits in `relatedListEntries`
      // (`[...relatedLists, ...place]`): it carries `group.key` and the entry's
      // `after` / `before`; a list or `{ field, group }` placement has no `group`.
      for (const entry of ext.relatedListEntries) {
        const group = (entry as AnyRec).group;
        if (!group || typeof group !== 'object' || typeof group.key !== 'string') continue;
        placed.push({ key: group.key, ...placementAnchorOf(entry as AnyRec) });
      }
    }
    if (placed.length > 0) placedByTarget.set(target, placed);
  }

  return {
    order(objectName, servedGroups) {
      const placed = placedByTarget.get(objectName);
      if (placed === undefined || arranged.has(objectName)) return [...servedGroups];
      const servedKeys = new Set(
        servedGroups.map((group) => (typeof group?.key === 'string' ? group.key : undefined)).filter((key): key is string => key !== undefined),
      );
      // [#43696] Seed the splice. With the owner's groups in hand, seed them in
      // declared order and splice each served placed group at its anchor. For an
      // object the stack ONLY extends (no owner groups), seed the anchor names no
      // served placed group brings — the unseen owner groups its extensions
      // anchor on — in the order they are named, then run the SAME splice (S3). A
      // group anchored on an unseen owner group then stands where the registry
      // stands it (before a no-anchor group, even when the no-anchor group is
      // placed first), and an anchor on another placed group resolves. Those
      // seeded names are not among the served groups, so the sort below strips
      // them.
      const owner = (ownKeys.get(objectName) ?? []).filter((key) => servedKeys.has(key));
      const servedPlaced = placed.filter(({ key }) => servedKeys.has(key));
      let seed: string[];
      if (owner.length > 0) {
        seed = owner;
      } else {
        const placedKeys = new Set(servedPlaced.map(({ key }) => key));
        const names: string[] = [];
        const seen = new Set<string>();
        for (const { after, before } of servedPlaced) {
          const anchor = after ?? before;
          if (anchor !== undefined && !placedKeys.has(anchor) && !seen.has(anchor)) {
            seen.add(anchor);
            names.push(anchor);
          }
        }
        seed = names;
      }
      const slots: PlacementSlot<true>[] = seed.map((name) => ({ name, value: true }));
      const queued = new Set<string>(seed);
      const jobs: PlacementJob<true>[] = [];
      for (const { key, after, before } of servedPlaced) {
        if (queued.has(key)) continue;
        queued.add(key);
        jobs.push({ slots, name: key, value: true, after, before, endIndex: () => slots.length, placed: () => {} });
      }
      placeInRounds(jobs);
      const rank = new Map(slots.map((slot, index) => [slot.name, index] as const));
      // A group with no computed rank (none should remain) keeps its position.
      return servedGroups
        .map((group, index) => ({ group, index }))
        .sort((a, b) => {
          const ra = rank.get(typeof a.group?.key === 'string' ? a.group.key : '');
          const rb = rank.get(typeof b.group?.key === 'string' ? b.group.key : '');
          if (ra !== undefined && rb !== undefined) return ra - rb;
          if (ra !== undefined) return -1;
          if (rb !== undefined) return 1;
          return a.index - b.index;
        })
        .map(({ group }) => group);
    },
  };
}

/** The objects whose create or edit form a flow's `screen` node opens (`config.objectName`), at any depth of the flow. */
function objectsOpenedByAScreen(flows: unknown): Set<string> {
  const opened = new Set<string>();
  const seen = new Set<unknown>();
  const visit = (value: any): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (value.type === 'screen' && typeof value.config?.objectName === 'string') opened.add(value.config.objectName);
    for (const inner of Object.values(value)) visit(inner);
  };
  visit(flows);
  return opened;
}

/** The properties of every `object-master-detail-form` block on a page, by the parent object it opens. */
function masterDetailBlocks(pages: unknown): Map<string, AnyRec[]> {
  const blocks = new Map<string, AnyRec[]>();
  for (const page of Array.isArray(pages) ? pages : []) {
    for (const { component } of walkPageComponents(page, 'page')) {
      if (component.type !== 'object-master-detail-form') continue;
      const props = component.properties as AnyRec | undefined;
      // The block's own binding order; a page's `object` does not reach it.
      const object = [(component.dataSource as AnyRec | undefined)?.object, props?.objectName]
        .find((name) => typeof name === 'string' && name !== '');
      if (object === undefined || !props) continue;
      const list = blocks.get(object);
      if (list) list.push(props);
      else blocks.set(object, [props]);
    }
  }
  return blocks;
}

/**
 * [#43696] The groups whose label one master-detail block draws, read as
 * `MasterDetailForm` in `@object-ui/plugin-form` reads them. Per `details`
 * entry:
 *
 *  - the heading over its grid, unless the entry has a `title` of its own: the
 *    first group placing the entry's child by its relationship, authored or
 *    derived (`collectionHeading`). `relatedList: false` is not asked about:
 *    the entry, not the group, brings the table;
 *  - the tab, or the stop in the section navigation, the collection takes
 *    where the form draws a section of a declared group (`placeFormSlots`,
 *    {@link sectionsAMasterDetailBlockDraws}).
 *    It is found by the AUTHORED relationship alone, so an entry without one
 *    is placed only by a group that names the bare child.
 *
 * A child the stack does not define has a relationship nobody can tell, so its
 * first placing group counts as the one that heads it.
 */
function groupsAMasterDetailBlockNames(
  block: AnyRec,
  parent: ChildTableParent,
  // [#43696] S1: the served groups IN PAGE PLACEMENT ORDER — the block is the
  // same `MasterDetailForm`, which heads a collection with the group that places
  // it FIRST in that order (`collectionHeading.ts` → `formSlotGroup`), not the
  // group served first.
  groups: AnyRec[],
  fieldsOf: (child: string) => ReadonlyMap<string, AnyRec> | undefined,
): AnyRec[] {
  const firstPlacing = (child: string, field: string): AnyRec | undefined =>
    groups.find((group) => fieldGroupsPlaceRelationship([group], child, field));

  const drawnSections = sectionsAMasterDetailBlockDraws(block, parent);
  const places = groups.some((group) => typeof group?.key === 'string' && drawnSections.includes(group.key));

  const named: Array<AnyRec | undefined> = [];
  for (const entry of Array.isArray(block.details) ? block.details : []) {
    const child: unknown = entry?.childObject;
    if (typeof child !== 'string' || child === '') continue;
    const authored: string = typeof entry.relationshipField === 'string' ? entry.relationshipField : '';
    if (typeof entry.title !== 'string' || entry.title.trim() === '') {
      const fields = fieldsOf(child);
      named.push(
        authored === '' && !fields
          ? groups.find((group) => childOf(placedList(group) ?? '') === child)
          : firstPlacing(child, authored || relationshipTo(parent.name, fields)),
      );
    }
    if (places) named.push(firstPlacing(child, authored));
  }
  return named.filter((group): group is AnyRec => group !== undefined);
}

/**
 * The name of each section a master-detail block's form draws and can place a
 * collection among; none where its `formType` lays out no sections:
 *
 *  - unset or `simple`: the block's `sections`, else one per field group;
 *  - `tabbed`: the block's `sections`, one tab each. With none it draws no
 *    tabs, and every collection stays below the form;
 *  - any other word (the spec refuses it on this block): none, as rendered.
 *
 * A section written `{ group }` is named by that group and by nothing else it
 * carries, and only where the group holds a field, a hidden one included
 * (`resolveSectionGroupReferences`).
 */
function sectionsAMasterDetailBlockDraws(block: AnyRec, parent: ChildTableParent): unknown[] {
  const formType: unknown = block.formType || 'simple';
  const authored: AnyRec[] = Array.isArray(block.sections) ? block.sections : [];
  if (formType !== 'simple' && (formType !== 'tabbed' || authored.length === 0)) return [];
  if (authored.length > 0) {
    const { members } = readFieldGroupMembership({ fieldGroups: parent.fieldGroups, fields: parent.fields });
    return authored.map((section: AnyRec | null) =>
      typeof section?.group !== 'string' ? section?.name : members.get(section.group)?.length ? section.group : undefined);
  }
  return [...parent.fieldSections]
    .filter(([, fields]) => !Array.isArray(block.fields) || block.fields.length === 0 || fields.some((name) => block.fields.includes(name)))
    .map(([key]) => key);
}

/** The child's field a master-detail form takes for its link to `parent` (`findRelationshipField`): its first `master_detail`, else its first `lookup`; `''` for none. */
function relationshipTo(parent: string, fields: ReadonlyMap<string, AnyRec> | undefined): string {
  const links = [...(fields ?? [])].filter(([, def]) => def.reference === parent);
  return (links.find(([, def]) => def.type === 'master_detail') ?? links.find(([, def]) => def.type === 'lookup'))?.[0] ?? '';
}
