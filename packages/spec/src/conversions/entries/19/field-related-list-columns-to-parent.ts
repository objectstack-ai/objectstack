// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { type Dict, isDict } from '../shared.js';
import { findPlacingGroup, groupAt, groupPath, namesList, withGroupAt } from './field-inline-grid-keys-to-placing-group.js';

/**
 * A relationship field's `relatedListColumns` moves to the PARENT (protocol
 * 19.1, #41415, ADR-0049 enforce-or-remove; the layout ruling of #41407,
 * 「子表放在哪里属于布局，不应该定义在字段上」, ruling 7732150933 Q4 and the
 * card's correction 7732180845). The columns of a related list are the
 * layout of the page that draws it:
 *
 *  - Columns equal to what the list derives anyway (the child's
 *    `highlightFields`, led by its name field as the list leads them) need no
 *    key: deleted. Equal names in another order, or a set the list would lead
 *    with a name column the key leaves out, are moved as below.
 *  - A parent in `objects[]` whose `relatedLists` has an entry naming the list
 *    (`child`, or `child.field`): the entry takes the columns (a bare entry
 *    becomes `{ list, columns }`); an entry with its own `columns` keeps them
 *    (the readers already preferred them), and the FK's are deleted.
 *  - A parent with no `relatedLists`, or one holding `'*'`, and no entry for
 *    the list: the list is a tab drawn in registration order. The entry
 *    `{ list, columns }` is written with the lists the parent draws before it,
 *    in that order, as bare entries ahead of it and `'*'` after, so no tab
 *    moves (correction 7732180845). Registration order, as the stack can
 *    know it: the lists a lookup this stack's extension adds to another
 *    package's child brings (that child registers first), in extension
 *    order, then the children of `objects[]`, each child's relationship
 *    fields in field order. A child the stack does not carry is not known
 *    here; its list stays at `'*'`.
 *  - A parent whose `relatedLists` is declared without `'*'` and names no
 *    entry for the list: the list has no tab. A table a field group of the
 *    parent places takes the columns on that group's `tableColumns` (naming
 *    it in `relatedLists` would add a tab); a list a lookup of another
 *    package's child brings still shows after the named tabs, so its entry is
 *    appended; any other list is not drawn at all, and the columns showed
 *    nowhere: deleted.
 *  - A parent another package defines (not in `objects[]`): in sources the
 *    columns move onto this stack's object extension of the parent as a list
 *    placement `place: [{ list, columns }]` (the extension is added when the
 *    stack has none), and onto a group this extension places for the list as
 *    its `tableColumns`. A placement's columns apply where the parent
 *    declares `relatedLists`; where it declares none, the tab draws the
 *    child's derived columns, which the notice says (the D3 entry carries
 *    that residue). At rest (a stored row read alone, a built artifact) the
 *    columns are deleted with a notice naming what to write: the one-row seam
 *    cannot add an extension row. Stored object rows read together convert
 *    as one batch (`STORED_BATCH_CONVERSIONS`), so a stored child's columns
 *    land on the stored parent row by the rules above.
 *  - On a field that is not a `lookup` / `master_detail`, an audit
 *    relationship (`created_by`, `updated_by`, `owner_id`) or one that
 *    declares `relatedList: false`, no list is derived: deleted.
 *
 * Applies after `field-related-list-placement-removed` (order 6.5), which may
 * add the group a former `'primary'` list needs, and before the 19.1 moves
 * that write a parent's `relatedLists` (`field-title-keys-to-parent`, 7.6),
 * which then find the entry this pass wrote and label it. Idempotent by
 * construction: a second pass finds no key. Retired from the load path; its
 * D3 entry is `field-related-list-columns-retired`.
 */

const RELATIONSHIP_TYPES: ReadonlySet<unknown> = new Set(['lookup', 'master_detail']);
const AUDIT_FK_FIELDS: ReadonlySet<string> = new Set(['created_by', 'updated_by', 'owner_id']);
const REMAINDER = '*';
const KEY = 'relatedListColumns';

/** One FK list of a parent, as this stack knows it, in registration order. */
interface ListSite {
  readonly collection: 'objects' | 'objectExtensions';
  readonly ownerIndex: number;
  readonly child: string;
  readonly field: string;
  /** The name an entry of the parent's `relatedLists` gives it. */
  readonly list: string;
  /** The FK's columns, when it declares them. */
  readonly columns?: unknown;
}

const describeColumns = (value: unknown): string => (Array.isArray(value) ? JSON.stringify(value) : String(value));

/** The relationship fields of `owner` that point at `parent`, in field order (every one, as the title move counts them). */
function relationshipsTo(owner: Dict, parent: string): string[] {
  if (!isDict(owner.fields)) return [];
  return Object.entries(owner.fields)
    .filter(([, def]) => isDict(def) && RELATIONSHIP_TYPES.has(def.type) && def.reference === parent)
    .map(([name]) => name);
}

/** Does this relationship field derive a related list on its parent's page? */
function derivesList(owner: Dict, name: string, def: Dict): boolean {
  if (!RELATIONSHIP_TYPES.has(def.type) || typeof def.reference !== 'string') return false;
  if (AUDIT_FK_FIELDS.has(name) || def.relatedList === false) return false;
  return !(isDict(owner.enable) && owner.enable.apiEnabled === false);
}

/** The name an entry gives the list `child.field`: the bare child when it is the only relationship of the child to the parent. */
function listNameOf(collection: ListSite['collection'], owner: Dict, child: string, field: string, parent: string): string {
  if (collection === 'objectExtensions') return `${child}.${field}`;
  return relationshipsTo(owner, parent).length > 1 ? `${child}.${field}` : child;
}

/** The name an entry of `relatedLists` writes (bare string or `{ list }`). */
const entryName = (entry: unknown): string | undefined =>
  typeof entry === 'string' ? entry : isDict(entry) && typeof entry.list === 'string' ? entry.list : undefined;

/** The index of the entry of `lists` that names `child.field` (`child.field` exactly, or the bare child), or -1. */
function namingIndex(lists: readonly unknown[], child: string, field: string): number {
  const exact = lists.findIndex((e) => entryName(e) === `${child}.${field}`);
  if (exact !== -1) return exact;
  return lists.findIndex((e) => entryName(e) === child);
}

/** Is the list `child.field` the lead of what the child derives from its `highlightFields`? */
function equalsDerivedColumns(childDef: unknown, columns: unknown): boolean {
  if (!isDict(childDef) || !Array.isArray(columns) || !Array.isArray(childDef.highlightFields)) return false;
  const highlights = childDef.highlightFields;
  if (highlights.length !== columns.length || !highlights.every((c, i) => c === columns[i])) return false;
  // The list leads the derived set with the child's name field (`leadWithNameField`):
  // only a set that already leads with it is drawn unchanged.
  const nameField = typeof childDef.nameField === 'string' ? childDef.nameField : 'name';
  return highlights[0] === nameField;
}

/** Every FK list of `parent` this stack carries, in registration order as the stack knows it. */
function listsOf(stack: Dict, parent: string): ListSite[] {
  const out: ListSite[] = [];
  for (const collection of ['objectExtensions', 'objects'] as const) {
    const owners = stack[collection];
    if (!Array.isArray(owners)) continue;
    owners.forEach((owner, ownerIndex) => {
      if (!isDict(owner) || !isDict(owner.fields)) return;
      const child = collection === 'objects' ? owner.name : owner.extend;
      if (typeof child !== 'string' || child.length === 0) return;
      for (const [field, def] of Object.entries(owner.fields)) {
        if (!isDict(def) || def.reference !== parent || !derivesList(owner, field, def)) continue;
        out.push({
          collection, ownerIndex, child, field,
          list: listNameOf(collection, owner, child, field, parent),
          ...(KEY in def ? { columns: def[KEY] } : {}),
        });
      }
    });
  }
  return out;
}

function withOwner(stack: Dict, collection: ListSite['collection'], index: number, owner: Dict): Dict {
  const owners = [...(stack[collection] as unknown[])];
  owners[index] = owner;
  return { ...stack, [collection]: owners };
}

/** Delete the key from the FK at `site` (copy-on-write). */
function withoutKey(stack: Dict, collection: ListSite['collection'], ownerIndex: number, field: string): Dict {
  const owner = (stack[collection] as unknown[])[ownerIndex] as Dict;
  const fields = { ...(owner.fields as Dict) };
  const rest: Dict = { ...(fields[field] as Dict) };
  delete rest[KEY];
  fields[field] = rest;
  return withOwner(stack, collection, ownerIndex, { ...owner, fields });
}

/** Write the columns into the parent's `relatedLists` (in objects[]): the arms of the module doc. */
function moveToParent(
  stack: Dict,
  parent: string,
  parentIndex: number,
  emit: (detail: ConversionApplication) => void,
  context: ConversionContext | undefined,
): Dict {
  const atRest = context?.atRest === true;
  const sites = listsOf(stack, parent).filter((s) => s.columns !== undefined);
  if (sites.length === 0) return stack;
  let next = stack;
  const pathOf = (s: ListSite) => `${s.collection}[${s.ownerIndex}].fields.${s.field}.${KEY}`;
  const parentObj = (): Dict => (next.objects as unknown[])[parentIndex] as Dict;
  const declaredRaw = parentObj().relatedLists;
  if (declaredRaw !== undefined && !Array.isArray(declaredRaw)) {
    for (const s of sites) {
      if (!atRest) {
        context?.reportTodo?.({
          path: pathOf(s),
          from: describeColumns(s.columns),
          reason: `'${parent}'.relatedLists is not a list this pass can edit. Left as stored; delete the key, and write `
            + `{ list: '${s.list}', columns } on the relatedLists of '${parent}'.`,
        });
        continue;
      }
      next = withoutKey(next, s.collection, s.ownerIndex, s.field);
      emit({ from: describeColumns(s.columns), to: `(removed: '${parent}'.relatedLists is not a list; write { list: '${s.list}', columns } there)`, path: pathOf(s) });
    }
    return next;
  }
  // An empty list reads as none declared (the record page's own reading).
  const declared = Array.isArray(declaredRaw) && declaredRaw.length > 0 ? [...declaredRaw] : undefined;
  const lists: unknown[] = declared ? [...declared] : [REMAINDER];
  const hasRemainder = lists.includes(REMAINDER);
  /** Entry index → the FK whose columns this pass wrote there. */
  const writtenBy = new Map<number, string>();
  /** The lists to name before `'*'`, with their columns. */
  const toInsert = new Map<string, unknown>();
  const appended: unknown[] = [];
  const moved: Array<{ site: ListSite; to: string; at: string }> = [];

  for (const s of sites) {
    const id = `${s.child}.${s.field}`;
    const at = namingIndex(lists, s.child, s.field);
    next = withoutKey(next, s.collection, s.ownerIndex, s.field);
    if (at !== -1) {
      const entry = lists[at];
      const first = writtenBy.get(at);
      if (first !== undefined) {
        emit({
          from: describeColumns(s.columns),
          to: `(removed: the relatedLists entry '${entryName(entry)}' of '${parent}' names both '${first}' and '${id}'; `
            + `one entry carries one set of columns, and the set from '${first}' stands — to keep this one, write `
            + `{ list: '${id}', columns } as its own entry)`,
          path: pathOf(s),
        });
        continue;
      }
      if (isDict(entry) && entry.columns !== undefined) {
        emit({
          from: describeColumns(s.columns),
          to: `(removed: the relatedLists entry '${entryName(entry)}' of '${parent}' declares its own columns, which stand)`,
          path: pathOf(s),
        });
        continue;
      }
      lists[at] = isDict(entry) ? { ...entry, columns: s.columns } : { list: entry, columns: s.columns };
      writtenBy.set(at, id);
      moved.push({ site: s, to: `columns of the relatedLists entry '${entryName(entry)}' of '${parent}'`, at: `objects[${parentIndex}].relatedLists` });
      continue;
    }
    if (hasRemainder) {
      toInsert.set(id, s.columns);
      continue;
    }
    // Declared without '*' and no entry: the list has no tab.
    const site = findPlacingGroup(next, parent, parentIndex, s.child, s.field);
    if (site) {
      const group = groupAt(next, site);
      const groupName = site.key ? `'${site.key}'` : `at ${groupPath(site)}`;
      if (group.tableColumns !== undefined) {
        emit({ from: describeColumns(s.columns), to: `(removed: the field group ${groupName} declares its own tableColumns, which stand)`, path: pathOf(s) });
        continue;
      }
      next = withGroupAt(next, site, { ...group, tableColumns: s.columns });
      emit({ from: `${pathOf(s)}: ${describeColumns(s.columns)}`, to: `tableColumns on the field group ${groupName} (the table it places has no tab)`, path: `${groupPath(site)}.tableColumns` });
      continue;
    }
    if (s.collection === 'objectExtensions') {
      // Another package's child: its list is not hidden by the parent's list, and shows after the named tabs.
      appended.push({ list: s.list, columns: s.columns });
      moved.push({ site: s, to: `the relatedLists entry { list: '${s.list}', columns } appended to '${parent}' (the list shows after the named tabs)`, at: `objects[${parentIndex}].relatedLists` });
      continue;
    }
    emit({
      from: describeColumns(s.columns),
      to: `(removed: '${parent}' declares relatedLists without '${REMAINDER}' and no entry for '${s.list}', and no field group of `
        + `'${parent}' places it, so the list is not drawn and the columns showed nowhere)`,
      path: pathOf(s),
    });
  }

  if (toInsert.size > 0) {
    // Name, before '*', every list '*' would draw ahead of the last one that
    // carries columns, in registration order, so no tab moves.
    const remainder = listsOf(stack, parent).filter((l) => namingIndex(lists, l.child, l.field) === -1);
    let last = -1;
    remainder.forEach((l, i) => { if (toInsert.has(`${l.child}.${l.field}`)) last = i; });
    const written: unknown[] = [];
    const named = new Set<string>();
    for (const l of remainder.slice(0, last + 1)) {
      if (named.has(l.list)) continue;
      named.add(l.list);
      const columns = toInsert.get(`${l.child}.${l.field}`);
      written.push(columns === undefined ? l.list : { list: l.list, columns });
    }
    lists.splice(lists.indexOf(REMAINDER), 0, ...written);
    const before = written.filter((e) => typeof e === 'string');
    for (const s of sites) {
      if (!toInsert.has(`${s.child}.${s.field}`)) continue;
      const how = [declared ? `before '${REMAINDER}'` : `written with '${REMAINDER}' after it`];
      if (before.length > 0) how.push(`with ${before.map((b) => `'${b}'`).join(', ')} named around it so no tab moves`);
      moved.push({
        site: s,
        to: `the relatedLists entry { list: '${s.list}', columns } of '${parent}' (${how.join(', ')})`,
        at: `objects[${parentIndex}].relatedLists`,
      });
    }
  }
  lists.push(...appended);
  if (moved.length === 0) return next;
  next = withOwner(next, 'objects', parentIndex, { ...parentObj(), relatedLists: declared || toInsert.size > 0 || appended.length > 0 ? lists : declaredRaw });
  for (const m of moved) {
    emit({ from: `${pathOf(m.site)}: ${describeColumns(m.site.columns)}`, to: m.to, path: m.at });
  }
  return next;
}

/** Move the columns of FKs to a parent another package defines onto this stack's extension of it (sources only). */
function moveToPlacement(
  stack: Dict,
  collection: ListSite['collection'],
  ownerIndex: number,
  child: string,
  field: string,
  parent: string,
  columns: unknown,
  emit: (detail: ConversionApplication) => void,
): Dict {
  const owner = (stack[collection] as unknown[])[ownerIndex] as Dict;
  const list = listNameOf(collection, owner, child, field, parent);
  const from = `${collection}[${ownerIndex}].fields.${field}.${KEY}`;
  let next = withoutKey(stack, collection, ownerIndex, field);
  const extensions = Array.isArray(next.objectExtensions) ? next.objectExtensions : [];
  let extIndex = extensions.findIndex((e) => isDict(e) && e.extend === parent);
  if (extIndex === -1) {
    next = { ...next, objectExtensions: [...extensions, { extend: parent, place: [] }] };
    extIndex = extensions.length;
  }
  const ext = (next.objectExtensions as unknown[])[extIndex] as Dict;
  const place = Array.isArray(ext.place) ? [...ext.place] : [];
  const extPath = `objectExtensions[${extIndex}]`;
  const caveat = `applied where '${parent}' declares relatedLists; where it declares none, its tab draws the child's derived columns`;
  const at = place.findIndex((p) => isDict(p) && typeof p.list === 'string' && (p.list === list || p.list === `${child}.${field}` || p.list === child));
  let to: string;
  if (at !== -1) {
    const entry = place[at] as Dict;
    if (entry.columns !== undefined) {
      emit({ from: describeColumns(columns), to: `(removed: the list placement '${String(entry.list)}' on the extension of '${parent}' declares its own columns, which stand)`, path: from });
      return next;
    }
    place[at] = { ...entry, columns };
    to = `columns of the list placement '${String(entry.list)}' on ${extPath} (${caveat})`;
  } else {
    place.push({ list, columns });
    to = `the list placement { list: '${list}', columns } on ${extPath}, the extension of '${parent}' (${caveat})`;
  }
  // A table this extension's group places for the list keeps the columns whatever the parent declares.
  const groupAt = place.findIndex((p) => isDict(p) && isDict(p.group) && namesList(p.group, child, field));
  if (groupAt !== -1) {
    const holder = place[groupAt] as Dict;
    const group = holder.group as Dict;
    if (group.tableColumns === undefined) {
      place[groupAt] = { ...holder, group: { ...group, tableColumns: columns } };
      to += `, and tableColumns on the group it places at ${extPath}.place[${groupAt}].group`;
    }
  }
  next = withOwner(next, 'objectExtensions', extIndex, { ...ext, place });
  emit({ from: `${from}: ${describeColumns(columns)}`, to, path: `${extPath}.place` });
  return next;
}

const fieldRelatedListColumnsToParent: MetadataConversion = {
  id: 'field-related-list-columns-to-parent',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'object.fields.<name>.relatedListColumns / objectExtensions[].fields.<name>.relatedListColumns',
  summary:
    "relationship field 'relatedListColumns' moved to the parent: the related list's columns are the columns of "
    + "the parent's relatedLists entry { list, columns } (written with the lists drawn before it as bare entries and "
    + "'*' after it where the parent declares no entry, so no tab moves), the tableColumns of the field group that "
    + 'places a table with no tab, or, for a parent another package defines, a list placement { list, columns } on '
    + "this package's extension of it; columns equal to what the list derives from the child's highlightFields, and "
    + 'columns of a list nothing draws, are deleted; at rest a parent outside the row is deleted with a notice',
  apply(stack, emit, context) {
    const atRest = context?.atRest === true;
    const objects = Array.isArray(stack.objects) ? stack.objects : [];
    const objectIndex = new Map<string, number>();
    objects.forEach((o, i) => {
      if (isDict(o) && typeof o.name === 'string' && !objectIndex.has(o.name)) objectIndex.set(o.name, i);
    });

    let next = stack;
    // 1. Deletions that need no parent, and the cross-package moves.
    const parents: string[] = [];
    for (const collection of ['objects', 'objectExtensions'] as const) {
      const owners = next[collection];
      if (!Array.isArray(owners)) continue;
      for (let ownerIndex = 0; ownerIndex < owners.length; ownerIndex += 1) {
        const owner = (next[collection] as unknown[])[ownerIndex];
        if (!isDict(owner) || !isDict(owner.fields)) continue;
        const child = collection === 'objects' ? owner.name : owner.extend;
        if (typeof child !== 'string' || child.length === 0) continue;
        for (const [field, def] of Object.entries(owner.fields)) {
          if (!isDict(def) || !(KEY in def)) continue;
          const path = `${collection}[${ownerIndex}].fields.${field}.${KEY}`;
          const columns = def[KEY];
          const drop = (why: string) => {
            next = withoutKey(next, collection, ownerIndex, field);
            emit({ from: describeColumns(columns), to: `(removed: ${why})`, path });
          };
          if (!RELATIONSHIP_TYPES.has(def.type) || typeof def.reference !== 'string') {
            drop('not a relationship, the key listed nothing');
            continue;
          }
          if (!derivesList(owner, field, def)) {
            drop(`'${child}.${field}' derives no related list (relatedList: false, an audit relationship, or a child the data API does not expose), so the columns showed nowhere`);
            continue;
          }
          const childDef = collection === 'objects' ? owner : objects[objectIndex.get(child) ?? -1];
          if (equalsDerivedColumns(childDef, columns)) {
            drop(`equal to the highlightFields of '${child}', which the list derives with no key`);
            continue;
          }
          const parent = def.reference;
          if (objectIndex.has(parent)) {
            if (!parents.includes(parent)) parents.push(parent);
            continue;
          }
          if (atRest) {
            drop(`the parent '${parent}' is not in this row; write { list, columns } on its relatedLists, or a list placement `
              + `{ list: '${listNameOf(collection, owner, child, field, parent)}', columns } on the extension of '${parent}' `
              + `of the package that brings '${child}'`);
            continue;
          }
          next = moveToPlacement(next, collection, ownerIndex, child, field, parent, columns, emit);
        }
      }
    }
    // 2. Parents in this stack, one parent at a time, so their entries are written together in order.
    for (const parent of parents) {
      next = moveToParent(next, parent, objectIndex.get(parent)!, emit, context);
    }
    return next;
  },
  fixture: {
    before: {
      objects: [
        {
          name: 'frlc_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
        },
        {
          name: 'frlc_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'frlc_order' } },
        },
        {
          name: 'frlc_line',
          label: 'Order Line',
          highlightFields: ['name', 'qty'],
          fields: {
            name: { type: 'text', label: 'Name' },
            qty: { type: 'number', label: 'Qty' },
            // No relatedLists on the parent: the entry is written with the list drawn before it, and '*'.
            order: { type: 'master_detail', reference: 'frlc_order', relatedListColumns: ['qty', 'name'] },
          },
        },
        {
          name: 'frlc_quote',
          label: 'Quote',
          fields: { name: { type: 'text', label: 'Name' } },
          // Declared without '*': the placed table has no tab.
          relatedLists: ['frlc_quote_doc'],
          fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'frlc_quote_line' }],
        },
        {
          name: 'frlc_quote_doc',
          label: 'Quote Doc',
          fields: {
            name: { type: 'text', label: 'Name' },
            // A bare entry names it: the entry takes the columns.
            quote: { type: 'lookup', reference: 'frlc_quote', relatedListColumns: ['name'] },
          },
        },
        {
          name: 'frlc_quote_line',
          label: 'Quote Line',
          highlightFields: ['name', 'price'],
          fields: {
            name: { type: 'text', label: 'Name' },
            price: { type: 'currency', label: 'Price' },
            // Placed by a group, no tab: the group's tableColumns.
            quote: { type: 'master_detail', reference: 'frlc_quote', relatedListColumns: ['price', 'name'] },
            // Equal to the derived highlightFields: deleted.
            alt_quote: { type: 'lookup', reference: 'frlc_quote', relatedListColumns: ['name', 'price'] },
            // No list derived: deleted.
            hidden_quote: { type: 'lookup', reference: 'frlc_quote', relatedList: false, relatedListColumns: ['name'] },
            // Not a relationship: deleted.
            note: { type: 'text', relatedListColumns: ['name'] },
          },
        },
      ],
    },
    after: {
      objects: [
        {
          name: 'frlc_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
          relatedLists: ['frlc_note', { list: 'frlc_line', columns: ['qty', 'name'] }, '*'],
        },
        {
          name: 'frlc_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'frlc_order' } },
        },
        {
          name: 'frlc_line',
          label: 'Order Line',
          highlightFields: ['name', 'qty'],
          fields: {
            name: { type: 'text', label: 'Name' },
            qty: { type: 'number', label: 'Qty' },
            order: { type: 'master_detail', reference: 'frlc_order' },
          },
        },
        {
          name: 'frlc_quote',
          label: 'Quote',
          fields: { name: { type: 'text', label: 'Name' } },
          relatedLists: [{ list: 'frlc_quote_doc', columns: ['name'] }],
          fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'frlc_quote_line', tableColumns: ['price', 'name'] }],
        },
        {
          name: 'frlc_quote_doc',
          label: 'Quote Doc',
          fields: {
            name: { type: 'text', label: 'Name' },
            quote: { type: 'lookup', reference: 'frlc_quote' },
          },
        },
        {
          name: 'frlc_quote_line',
          label: 'Quote Line',
          highlightFields: ['name', 'price'],
          fields: {
            name: { type: 'text', label: 'Name' },
            price: { type: 'currency', label: 'Price' },
            quote: { type: 'master_detail', reference: 'frlc_quote' },
            alt_quote: { type: 'lookup', reference: 'frlc_quote' },
            hidden_quote: { type: 'lookup', reference: 'frlc_quote', relatedList: false },
            note: { type: 'text' },
          },
        },
      ],
    },
    // Six notices: the entry written with '*', the bare entry, the group's
    // tableColumns, and the three deletions (derived, no list, not a relationship).
    expectedNotices: 6,
  },
};

export { fieldRelatedListColumnsToParent };
