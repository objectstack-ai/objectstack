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
 *    leads: the tab takes the group's label.
 *  - [#43696] An `object-master-detail-form` block on a page is the same form,
 *    drawn whatever the object offers. It draws the children its own `details`
 *    list ({@link groupsAMasterDetailBlockNames}), so only those count.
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
 * Known gaps. Which of two groups comes first is read from the groups in the
 * order given: an extension's group comes after the object's own, wherever its
 * `after` / `before` anchor puts it. The registry computes those positions
 * (`applyExtensionPlacements` in `@objectstack/objectql`), and this package
 * cannot import a runtime. A page authored as source (`kind: 'html' | 'react'`)
 * is not read for blocks, as in every walk over {@link walkPageComponents}.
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
import { objectsAsServed, recordsOf } from './object-graph.js';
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

  return {
    drawnOn(parent) {
      const labels = new Map<string, string | undefined>();
      const headed: string[] = [];
      // The groups whose table the record page draws too.
      const onRecordPage = new Set<string>();
      for (const group of parent.fieldGroups as AnyRec[]) {
        const list = placedList(group);
        if (list === undefined || typeof group.key !== 'string' || labels.has(group.key)) continue;
        const free = (tablesOf(parent.name, list) ?? [list])
          .filter((table) => !headed.some((earlier) => relatedListNameCovers(earlier, table)));
        if (free.length === 0) continue;
        headed.push(...free);
        if (!apiClosed.has(childOf(list))) onRecordPage.add(group.key);
        labels.set(group.key, typeof group.label === 'string' && group.label.trim() !== '' ? group.label : undefined);
      }
      const drawn = offersForm(parent)
        ? new Set(labels.keys())
        : canServeApiOperation(parent.definition?.enable, 'get')
          ? groupsLeadingAFieldTab(parent.definition?.fieldTabs, (key) => parent.fieldSections.has(key) || onRecordPage.has(key))
          : new Set<string>();
      const headings = new Map([...labels].filter((e): e is [string, string] => e[1] !== undefined && drawn.has(e[0])));
      for (const block of blocksOf.get(parent.name) ?? []) {
        for (const group of groupsAMasterDetailBlockNames(block, parent, (child) => fieldsOf.get(child))) {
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

/**
 * The group each field tab is titled by (`fieldTabPlacement` in
 * `@object-ui/plugin-detail`): the first of its `groups` that draws anything
 * and that no earlier tab took.
 */
function groupsLeadingAFieldTab(fieldTabs: unknown, draws: (group: string) => boolean): Set<string> {
  const leading = new Set<string>();
  const taken = new Set<string>();
  for (const tab of Array.isArray(fieldTabs) ? fieldTabs : []) {
    const groups: string[] = (Array.isArray(tab?.groups) ? tab.groups : [])
      .filter((key: unknown) => typeof key === 'string' && !taken.has(key) && draws(key));
    for (const key of groups) taken.add(key);
    if (groups[0] !== undefined) leading.add(groups[0]);
  }
  return leading;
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
  fieldsOf: (child: string) => ReadonlyMap<string, AnyRec> | undefined,
): AnyRec[] {
  const groups = parent.fieldGroups as AnyRec[];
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
