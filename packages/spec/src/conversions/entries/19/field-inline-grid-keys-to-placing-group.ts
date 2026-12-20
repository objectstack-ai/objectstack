// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { type Dict, isDict } from '../shared.js';

/**
 * A relationship field's three form-grid keys move to the field group of the
 * parent that places the child (protocol 19.1, #41414, ADR-0049
 * enforce-or-remove; the layout ruling of #41407, 「子表放在哪里属于布局，不应该定义在字段上」,
 * Q4/Q5 of ruling 7732150933):
 *
 *  - `inlineEdit`        → the group's `inlineEdit`;
 *  - `inlineColumns`     → the group's `formColumns`;
 *  - `inlineAmountField` → the group's `amountField`.
 *
 * Each value moves unchanged. The edits, per field of `objects[]` and
 * `objectExtensions[]` (the two places a field definition is authored):
 *
 *  - On a field that is not a `lookup` / `master_detail` the keys never acted:
 *    deleted.
 *  - On a relationship whose parent (`reference`) is in `objects[]`, the group
 *    that places the child is the one the served parent draws: a group of a
 *    `.custom` extension's `fieldGroups` naming the list where one writes
 *    them (they replace the parent's whole), else the parent's own group
 *    naming it, else a group an extension of the parent places
 *    (`place[].group`) naming it. A group names the list as the readers judge
 *    it: `child` names every FK of that child, `child.field` one. The value
 *    moves onto that group, unless the group already declares the key, which
 *    the readers already preferred: then it is deleted, and the notice says
 *    the group's value stands.
 *  - With no group naming the list, the parent's form never inlined the child
 *    (a placed child needs a field group of the parent since protocol 19), so
 *    the keys acted on nothing: deleted, and the notice says how to place the
 *    child to get the grid back.
 *  - A parent not in `objects[]` (another package's or the platform's object,
 *    or a stored row read alone): in sources the keys are left as stored and
 *    reported as a TODO, since the group lives on a parent this pass cannot
 *    edit; at rest (`context.atRest`) they are deleted, because a row the parse
 *    refuses would break with no author in the loop, and the notice names the
 *    group key to write on the parent.
 *
 * Applies after `field-related-list-placement-removed`, which may add the
 * group a former `'primary'` list needs, so its keys move onto it; and after
 * `master-detail-amount-field-defaulted`, which reads a child's
 * `inlineAmountField` to write a page block's `amountField`, so that read
 * still sees the FK value.
 *
 * Idempotent by construction: a second pass finds none of the three keys.
 * Retired from the load path: a live author is refused at the parse with the
 * prescription, while stored rows, built artifacts and `os migrate meta
 * --from 18` replay the edits. Its D3 entry is
 * `field-inline-grid-keys-to-placing-group-retired`.
 */

const RELATIONSHIP_TYPES: ReadonlySet<unknown> = new Set(['lookup', 'master_detail']);

/** The FK key → the placing group's key. */
const MOVES = [
  ['inlineEdit', 'inlineEdit'],
  ['inlineColumns', 'formColumns'],
  ['inlineAmountField', 'amountField'],
] as const;

type FkKey = (typeof MOVES)[number][0];

/** Does this group name the list `child.field` (a bare child name names every FK)? */
export function namesList(group: unknown, child: string, field: string): boolean {
  const entry = isDict(group) ? group.relatedList : undefined;
  if (typeof entry !== 'string' || entry.length === 0) return false;
  const dot = entry.indexOf('.');
  return dot === -1 ? entry === child : entry.slice(0, dot) === child && entry.slice(dot + 1) === field;
}

/** Where the placing group lives: its owner's collection and index, the group's index there, and how it is held. */
export interface GroupSite {
  readonly collection: 'objects' | 'objectExtensions';
  readonly ownerIndex: number;
  /** `fieldGroups` (the owner's own) or `place` (an extension's placed group). */
  readonly holder: 'fieldGroups' | 'place';
  readonly index: number;
  readonly key: string;
}

/** The group the served parent draws for `child.field`, or `undefined` (see the module doc). */
export function findPlacingGroup(stack: Dict, parent: string, parentIndex: number, child: string, field: string): GroupSite | undefined {
  const objects = stack.objects as unknown[];
  const extensions = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  const keyOf = (group: unknown): string => (isDict(group) && typeof group.key === 'string' ? group.key : '');
  // A `.custom` extension's `fieldGroups` replace the parent's whole.
  for (let i = 0; i < extensions.length; i += 1) {
    const ext = extensions[i];
    if (!isDict(ext) || ext.extend !== parent || !Array.isArray(ext.fieldGroups)) continue;
    const at = ext.fieldGroups.findIndex((g) => namesList(g, child, field));
    if (at !== -1) return { collection: 'objectExtensions', ownerIndex: i, holder: 'fieldGroups', index: at, key: keyOf(ext.fieldGroups[at]) };
  }
  const own = (objects[parentIndex] as Dict).fieldGroups;
  if (Array.isArray(own)) {
    const at = own.findIndex((g) => namesList(g, child, field));
    if (at !== -1) return { collection: 'objects', ownerIndex: parentIndex, holder: 'fieldGroups', index: at, key: keyOf(own[at]) };
  }
  for (let i = 0; i < extensions.length; i += 1) {
    const ext = extensions[i];
    if (!isDict(ext) || ext.extend !== parent || !Array.isArray(ext.place)) continue;
    const at = ext.place.findIndex((entry) => isDict(entry) && namesList(entry.group, child, field));
    if (at !== -1) return { collection: 'objectExtensions', ownerIndex: i, holder: 'place', index: at, key: keyOf((ext.place[at] as Dict).group) };
  }
  return undefined;
}

/** The path of a group site, for notices. */
export function groupPath(site: GroupSite): string {
  const base = `${site.collection}[${site.ownerIndex}]`;
  return site.holder === 'place' ? `${base}.place[${site.index}].group` : `${base}.fieldGroups[${site.index}]`;
}

/** Read a group at its site in `stack`. */
export function groupAt(stack: Dict, site: GroupSite): Dict {
  const owner = (stack[site.collection] as unknown[])[site.ownerIndex] as Dict;
  if (site.holder === 'place') return ((owner.place as unknown[])[site.index] as Dict).group as Dict;
  return (owner.fieldGroups as unknown[])[site.index] as Dict;
}

/** Write a group back at its site in `stack` (copy-on-write). */
export function withGroupAt(stack: Dict, site: GroupSite, group: Dict): Dict {
  const owners = [...(stack[site.collection] as unknown[])];
  const owner = owners[site.ownerIndex] as Dict;
  if (site.holder === 'place') {
    const place = [...(owner.place as unknown[])];
    place[site.index] = { ...(place[site.index] as Dict), group };
    owners[site.ownerIndex] = { ...owner, place };
  } else {
    const groups = [...(owner.fieldGroups as unknown[])];
    groups[site.index] = group;
    owners[site.ownerIndex] = { ...owner, fieldGroups: groups };
  }
  return { ...stack, [site.collection]: owners };
}

const describeValue = (value: unknown): string => (typeof value === 'string' ? `'${value}'` : Array.isArray(value) ? `[${value.length} column(s)]` : String(value));

const fieldInlineGridKeysToPlacingGroup: MetadataConversion = {
  id: 'field-inline-grid-keys-to-placing-group',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface:
    'object.fields.<name>.inlineEdit / object.fields.<name>.inlineColumns / object.fields.<name>.inlineAmountField / '
    + 'objectExtensions[].fields.<name>.inlineEdit / objectExtensions[].fields.<name>.inlineColumns / '
    + 'objectExtensions[].fields.<name>.inlineAmountField',
  summary:
    "relationship field 'inlineEdit', 'inlineColumns' and 'inlineAmountField' moved to the parent's placing field "
    + "group as 'inlineEdit', 'formColumns' and 'amountField' (how the parent's form edits a placed child is the "
    + "parent's layout); each value moves unchanged onto the group that places the child, is deleted where that "
    + 'group already declares the key or no group places the child (the form never inlined it), and is left as a '
    + 'TODO where the parent is not in the stack',
  apply(stack, emit, context) {
    const atRest = context?.atRest === true;
    const objects = Array.isArray(stack.objects) ? stack.objects : [];
    const parentIndex = new Map<string, number>();
    objects.forEach((o, i) => {
      if (isDict(o) && typeof o.name === 'string' && !parentIndex.has(o.name)) parentIndex.set(o.name, i);
    });

    let next = stack;
    /** `<group path>|<key>` → the relationship whose value this pass wrote there. */
    const movedBy = new Map<string, string>();
    for (const collection of ['objects', 'objectExtensions'] as const) {
      const owners = next[collection];
      if (!Array.isArray(owners)) continue;
      for (let ownerIndex = 0; ownerIndex < owners.length; ownerIndex += 1) {
        // Re-read each owner: a move may have rewritten an earlier owner (a parent's group).
        const owner = (next[collection] as unknown[])[ownerIndex];
        if (!isDict(owner) || !isDict(owner.fields)) continue;
        const child = collection === 'objects' ? owner.name : owner.extend;
        if (typeof child !== 'string' || child.length === 0) continue;
        const ownerPath = `${collection}[${ownerIndex}]`;
        let fieldsChanged = false;
        const nextFields: Dict = {};
        for (const [name, def] of Object.entries(owner.fields)) {
          const present = isDict(def) ? MOVES.filter(([key]) => key in def) : [];
          if (!isDict(def) || present.length === 0) {
            nextFields[name] = def;
            continue;
          }
          const path = (key: FkKey) => `${ownerPath}.fields.${name}.${key}`;
          const parent = typeof def.reference === 'string' ? def.reference : '';
          const pIndex = parentIndex.get(parent);
          if (RELATIONSHIP_TYPES.has(def.type) && pIndex === undefined && !atRest) {
            for (const [key, to] of present) {
              context?.reportTodo?.({
                path: path(key),
                from: describeValue(def[key]),
                reason:
                  `The relationship '${child}.${name}' declares ${key} and its parent '${parent}' is not an object of `
                  + `this stack, so the field group of '${parent}' that places the child cannot be edited here. Left `
                  + `as stored; delete the key, and write ${to} on the field group of '${parent}' whose relatedList `
                  + `names '${child}' (or '${child}.${name}'), where '${parent}' is defined.`,
              });
            }
            nextFields[name] = def;
            continue;
          }
          const rest: Dict = { ...def };
          for (const [key] of present) delete rest[key];
          nextFields[name] = rest;
          fieldsChanged = true;
          if (!RELATIONSHIP_TYPES.has(def.type)) {
            for (const [key] of present) emit({ from: describeValue(def[key]), to: '(removed)', path: path(key) });
            continue;
          }
          if (pIndex === undefined) {
            for (const [key, to] of present) {
              emit({
                from: describeValue(def[key]),
                to: `(removed: write ${to} on the field group of '${parent}' whose relatedList names '${child}.${name}')`,
                path: path(key),
              });
            }
            continue;
          }
          const site = findPlacingGroup(next, parent, pIndex, child, name);
          if (!site) {
            for (const [key, to] of present) {
              emit({
                from: describeValue(def[key]),
                to: `(removed: no field group of '${parent}' places '${child}.${name}', so its form never inlined the `
                  + `child; to inline it, add { key, label, relatedList: '${child}.${name}', ${to} } to `
                  + `'${parent}'.fieldGroups)`,
                path: path(key),
              });
            }
            continue;
          }
          let group = groupAt(next, site);
          const groupName = site.key ? `'${site.key}'` : `at ${groupPath(site)}`;
          for (const [key, to] of present) {
            const value = def[key];
            const slot = `${groupPath(site)}|${to}`;
            const first = movedBy.get(slot);
            if (first !== undefined) {
              // A bare `relatedList: '<child>'` names every relationship of the child to the parent; one group carries one set.
              emit({
                from: describeValue(value),
                to: `(removed: the field group ${groupName}'s bare relatedList '${child}' names both '${first}' and `
                  + `'${child}.${name}'; one group carries one ${to}, and the value from '${first}' stands — to keep `
                  + `this one, give '${child}.${name}' its own group with relatedList '${child}.${name}')`,
                path: path(key),
              });
              continue;
            }
            if (group[to] !== undefined) {
              emit({ from: describeValue(value), to: `(removed: the field group ${groupName} declares its own ${to}, which stands)`, path: path(key) });
              continue;
            }
            movedBy.set(slot, `${child}.${name}`);
            group = { ...group, [to]: value };
            emit({ from: `${path(key)}: ${describeValue(value)}`, to: `${to} on the field group ${groupName}`, path: `${groupPath(site)}.${to}` });
          }
          if (group !== groupAt(next, site)) next = withGroupAt(next, site, group);
        }
        if (!fieldsChanged) continue;
        const nextOwners = [...(next[collection] as unknown[])];
        nextOwners[ownerIndex] = { ...((next[collection] as unknown[])[ownerIndex] as Dict), fields: nextFields };
        next = { ...next, [collection]: nextOwners };
      }
    }
    return next;
  },
  fixture: {
    before: {
      objects: [
        {
          name: 'figk_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
          fieldGroups: [
            { key: 'lines', label: 'Lines', relatedList: 'figk_order_line' },
            // Declares its own amountField: the FK's is deleted, the group's stands.
            { key: 'notes', label: 'Notes', relatedList: 'figk_note.order', amountField: 'weight' },
          ],
        },
        {
          name: 'figk_order_line',
          label: 'Order Line',
          fields: {
            // Moves onto the group 'lines'.
            order: {
              type: 'master_detail', reference: 'figk_order',
              inlineEdit: 'form', inlineColumns: [{ name: 'product' }, { name: 'qty' }], inlineAmountField: 'amount',
            },
            // No group of the parent places it: deleted.
            quote: { type: 'lookup', reference: 'figk_quote', inlineEdit: 'grid' },
            // Not a relationship: deleted.
            note: { type: 'text', label: 'Note', inlineAmountField: 'amount' },
          },
        },
        {
          name: 'figk_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'figk_order', inlineAmountField: 'size' } },
        },
        { name: 'figk_quote', label: 'Quote', fields: { name: { type: 'text', label: 'Name' } } },
      ],
    },
    after: {
      objects: [
        {
          name: 'figk_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
          fieldGroups: [
            {
              key: 'lines', label: 'Lines', relatedList: 'figk_order_line',
              inlineEdit: 'form', formColumns: [{ name: 'product' }, { name: 'qty' }], amountField: 'amount',
            },
            { key: 'notes', label: 'Notes', relatedList: 'figk_note.order', amountField: 'weight' },
          ],
        },
        {
          name: 'figk_order_line',
          label: 'Order Line',
          fields: {
            order: { type: 'master_detail', reference: 'figk_order' },
            quote: { type: 'lookup', reference: 'figk_quote' },
            note: { type: 'text', label: 'Note' },
          },
        },
        {
          name: 'figk_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'figk_order' } },
        },
        { name: 'figk_quote', label: 'Quote', fields: { name: { type: 'text', label: 'Name' } } },
      ],
    },
    // Six notices: three moves onto 'lines', the unplaced `quote`, the text
    // field's key, and the FK amountField the 'notes' group overrides.
    expectedNotices: 6,
  },
};

export { fieldInlineGridKeysToPlacingGroup };
