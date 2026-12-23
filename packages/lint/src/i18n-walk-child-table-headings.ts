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
 *    stack opens its form in a `screen` node), unless the group leads a field
 *    tab. The tab needs a record page, so an object whose API answers no `get`
 *    has none; and a group whose child has its API closed
 *    (`enable.apiEnabled: false`) leads none, because the record page derives
 *    no list of such a child (`deriveRelatedLists`).
 *
 * A child with its API closed is still headed on the parent's FORM: the form
 * takes every child a group places (`attachInlineSubforms`), whatever the
 * child's `enable` says.
 *
 * Where the stack cannot answer (the child, or the parent, is another
 * package's object), the heading counts as drawn: the group's label is the
 * stack's own text either way.
 */

import {
  apiExposureDenialReason,
  canServeApiOperation,
  isGroupPlaceableRelationship,
  relatedListEntryName,
  relatedListNameCovers,
  resolveCrudAffordances,
} from '@objectstack/spec/data';
import { objectsAsServed, recordsOf } from './object-graph.js';
import { injectedColumnDefsFor } from './system-fields.js';

type AnyRec = Record<string, any>;

/** The parent object, as far as the stack knows it. */
export interface ChildTableParent {
  name: string;
  /** The field groups it is SERVED with, in order. */
  fieldGroups: readonly unknown[];
  /** The object's own definition; absent for an object the stack does not define. */
  definition?: AnyRec;
  /** The keys of its groups that draw a section of fields: they lead a field tab too. */
  fieldSections: ReadonlySet<string>;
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
      return new Map([...labels].filter((e): e is [string, string] => e[1] !== undefined && drawn.has(e[0])));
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
