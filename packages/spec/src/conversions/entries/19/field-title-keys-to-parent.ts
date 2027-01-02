// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { type Dict, isDict } from '../shared.js';
import { inPackage, packageBodiesOf, readApp, withPackageBodies } from './app-packages.js';
import { findPlacingGroup, groupAt, groupPath, withGroupAt, type GroupSite } from './field-inline-grid-keys-to-placing-group.js';
import {
  crossingSites, listNameOf, moveToPlacement, nameInApp, namingIndex, tabLessGroupOf, withoutKey,
} from './field-related-list-columns-to-parent.js';

/**
 * A relationship field's two layout titles move to the PARENT (protocol 19.1,
 * #41414, ADR-0049 enforce-or-remove; the layout ruling of #41407,
 * 「子表放在哪里属于布局，不应该定义在字段上」, ruling 7732150933 Q4/Q5 and the
 * seat's calls on PR 2b):
 *
 *  - `relatedListTitle` → the `label` of the parent's `relatedLists` entry
 *    `{ list, label }`. `list` is the child object, or `child.field` when the
 *    child holds more than one relationship to the parent across the stack
 *    (its object's and its extensions' FKs that draw a list; audit FKs draw none). An entry naming the
 *    list (`list` or the bare child; for a bare `list`, also the FK's own
 *    `child.field`) takes the label: a bare-string entry
 *    becomes `{ list, label }` in place, an object entry with no `label` gains
 *    it, and one with its own `label` keeps it (the readers already preferred
 *    it), so the FK's title is deleted. Where the bare child names a child that
 *    holds several relationships to the parent, it is split in place into one
 *    entry per relationship (`child.field`, field order) and only the FK's own
 *    entry takes the title, since a label on the bare child would title them
 *    all (#42373). A parent with no `relatedLists` gets
 *    `[{ list, label }, '*']` (`'*'` keeps every other list), which moves the
 *    titled list's tab FIRST: a label is carried only by an entry that names
 *    the list, and a named list draws before `'*'`, so its automatic position
 *    is not expressible; the notice says so (#42373). A declared list
 *    with `'*'` and no entry for the list gains the entry just before `'*'`,
 *    which draws it ahead of the remaining lists; the notice says so too.
 *    A declared list without `'*'` and no entry for it is left to the author
 *    in sources (a TODO: an entry would add a tab the page does not draw) and
 *    deleted at rest. A title on an audit FK (`created_by`, `updated_by`,
 *    `owner_id`) is deleted with a notice: no list is drawn for it. Where its
 *    parent is not in `objects[]`, the TODO (sources) and the notice (at
 *    rest) say the same and prescribe no `relatedLists` entry, and so does
 *    the TODO on its bundle string (sources), which names no `_relatedLists`
 *    address.
 *  - `inlineTitle` → the `label` of the parent's field group that places the
 *    child (the group 2a's `field-inline-grid-keys-to-placing-group` finds).
 *    Where that group holds only the table (no `fields`, and no field of the
 *    parent names it in `group`), its label is overwritten: today the FK's
 *    title is the heading the table shows, and it stays. Where the group holds
 *    other fields, the group's label heads them too, so it stands and the
 *    FK's title is deleted with a notice naming both. With no placing group
 *    the title headed nothing: deleted.
 *  - The bundle strings follow (`translations[]`, both authored shapes):
 *    `objects.<child>.fields.<field>.relatedListTitle` →
 *    `objects.<parent>._relatedLists.<list>.label`, and `.inlineTitle` →
 *    `objects.<parent>._sections.<group>.label`, exactly where the authored
 *    title moved. A string whose title was deleted is deleted; an existing
 *    string at the new address stands. A child the stack does not carry: a
 *    TODO in sources, deleted at rest.
 *
 * A parent not in `objects[]` (another package's or the platform's object,
 * or a stored row read alone): a TODO in sources, deleted with a notice at
 * rest, as 2a's entry does. The exception is an artifact's `packages[]`,
 * where the parent can be in a sister package of the same app
 * ({@link moveWithinApp}). Stored rows read together convert as one batch
 * (`STORED_BATCH_CONVERSIONS`), so a stored child's titles land on the stored
 * parent row; a stored translation row is converted beside the environment's
 * object rows.
 *
 * Applies after `field-related-list-placement-removed` (order 6.5), which
 * reads `relatedListTitle` to label the group it adds, and after
 * `field-inline-grid-keys-to-placing-group` (7.5). Idempotent by
 * construction: a second pass finds neither key. Retired from the load path;
 * its D3 entry is `field-title-keys-to-parent-retired`.
 */

const RELATIONSHIP_TYPES: ReadonlySet<unknown> = new Set(['lookup', 'master_detail']);
const REMAINDER = '*';
/**
 * The audit FKs no related list is derived for (objectui `deriveRelatedLists`
 * `AUDIT_FK_FIELDS`; `stack.zod.ts` `RELATED_LIST_AUDIT_FKS`; the sibling
 * `field-related-list-columns-to-parent` entry), so no entry may name one.
 * None of those copies is exported, so the set is restated here.
 */
const AUDIT_FK_FIELDS: ReadonlySet<string> = new Set(['created_by', 'updated_by', 'owner_id']);

/**
 * Why a `relatedListTitle` on an audit FK titles nothing: the one reason every
 * branch gives, whether or not the parent is an object of the stack, so no
 * branch prescribes a `relatedLists` entry for it.
 */
const auditTitleReason = (field: string, parent: string) =>
  `'${field}' is an audit relationship, for which no related list is drawn on '${parent}', `
  + `so the title had no list to head`;

type Key = 'relatedListTitle' | 'inlineTitle';

/** Where a title went, for the bundle pass: `undefined` = deleted, `'todo'` = left in place. */
type Outcome =
  | { readonly kind: 'list'; readonly parent: string; readonly list: string }
  /** `relabeled`: the group's label changed to the title, so its old string translated another text. */
  | { readonly kind: 'group'; readonly parent: string; readonly group: string; readonly relabeled: boolean }
  | { readonly kind: 'deleted' }
  /**
   * `auditParent`: the title is an audit FK's `relatedListTitle` left in place
   * (its parent is outside the stack), so its bundle string has no list to
   * move to either; its TODO says to delete it, as the field's own TODO does.
   */
  | { readonly kind: 'todo'; readonly auditParent?: string };

const outcomeKey = (child: string, field: string, key: Key) => `${child}\u0000${field}\u0000${key}`;

/** The relationships `owner` holds to `parent`, in field order. */
function relationshipsTo(owner: Dict, parent: string): string[] {
  if (!isDict(owner.fields)) return [];
  return Object.entries(owner.fields)
    .filter(([, def]) => isDict(def) && RELATIONSHIP_TYPES.has(def.type) && def.reference === parent)
    .map(([name]) => name);
}

/**
 * The relationships `child` holds to `parent` across the stack, in field order:
 * its object's fields, then each extension's. A FK declaring
 * `relatedList: false` derives no list and is left out, unless it is `keep`
 * (the FK whose title is being moved). An audit FK (`AUDIT_FK_FIELDS`) derives
 * no list either and no entry may name it, so it is always left out: the count
 * is the lists the bare entry draws (#42373 L2 S2).
 */
function childListsTo(stack: Dict, child: string, parent: string, keep: string): string[] {
  const names: string[] = [];
  for (const collection of ['objects', 'objectExtensions'] as const) {
    const owners = stack[collection];
    if (!Array.isArray(owners)) continue;
    for (const owner of owners) {
      if (!isDict(owner) || (collection === 'objects' ? owner.name : owner.extend) !== child) continue;
      for (const name of relationshipsTo(owner, parent)) {
        const def = (owner.fields as Dict)[name] as Dict;
        if (AUDIT_FK_FIELDS.has(name)) continue;
        if ((def.relatedList !== false || name === keep) && !names.includes(name)) names.push(name);
      }
    }
  }
  return names;
}

/**
 * The entry of `lists` that names `list` (`child` or `child.field`): its index,
 * or -1. Where `list` is the bare child, the FK's own `child.field` entry names
 * that one list too, so the first entry naming either takes the title, as the
 * reader gives a list to the first entry naming it (#42373 L2 S1).
 */
function entryIndexOf(lists: unknown[], list: string, child: string, field: string): number {
  const names = (e: unknown, n: string) => e === n || (isDict(e) && e.list === n);
  if (list === child) return lists.findIndex((e) => names(e, child) || names(e, `${child}.${field}`));
  const exact = lists.findIndex((e) => names(e, list));
  if (exact !== -1) return exact;
  return lists.findIndex((e) => names(e, child));
}

/** Does the group at `site` hold fields of its own (beside the table)? */
function holdsFields(stack: Dict, site: GroupSite, parentIndex: number): boolean {
  const group = groupAt(stack, site);
  if (Array.isArray(group.fields) && group.fields.length > 0) return true;
  if (!site.key) return false;
  const parent = (stack.objects as unknown[])[parentIndex];
  if (!isDict(parent) || !isDict(parent.fields)) return false;
  return Object.values(parent.fields).some((def) => isDict(def) && def.group === site.key);
}

function withParent(stack: Dict, parentIndex: number, parent: Dict): Dict {
  const objects = [...(stack.objects as unknown[])];
  objects[parentIndex] = parent;
  return { ...stack, objects };
}

/** Move the bundle strings of one translation data map (`objects` at its top level). */
function moveBundle(
  data: Dict,
  path: string,
  outcomes: ReadonlyMap<string, Outcome>,
  emit: (detail: ConversionApplication) => void,
  atRest: boolean,
  context?: ConversionContext,
  /** Move the strings `outcomes` places and leave every other one to a later pass. */
  placedOnly = false,
): Dict {
  if (!isDict(data.objects)) return data;
  let objects: Dict = data.objects;
  const write = (object: string, next: Dict) => {
    objects = objects === data.objects ? { ...objects } : objects;
    // An object entry the move emptied is removed: nothing else stood in it.
    if (Object.keys(next).length === 0) delete objects[object];
    else objects[object] = next;
  };
  for (const [child, childData] of Object.entries(data.objects)) {
    if (!isDict(childData) || !isDict(childData.fields)) continue;
    for (const [field, fieldData] of Object.entries(childData.fields)) {
      if (!isDict(fieldData)) continue;
      for (const key of ['relatedListTitle', 'inlineTitle'] as const) {
        const value = fieldData[key];
        if (value === undefined) continue;
        const at = `${path}.objects.${child}.fields.${field}.${key}`;
        if (placedOnly && !outcomes.has(outcomeKey(child, field, key))) continue;
        const outcome = outcomes.get(outcomeKey(child, field, key))
          ?? (atRest ? { kind: 'deleted' as const } : { kind: 'todo' as const });
        if (outcome.kind === 'todo' && outcome.auditParent !== undefined && key === 'relatedListTitle') {
          // [#42885] The field's own TODO says to delete the title; its string
          // has no `_relatedLists` entry to move to, so this TODO agrees.
          context?.reportTodo?.({
            path: at,
            from: JSON.stringify(value),
            reason:
              `The title it translates ('${child}.${field}.${key}') is left as stored on the relationship; `
              + `delete it: ${auditTitleReason(field, outcome.auditParent)}, and it has no effect.`,
          });
          continue;
        }
        if (outcome.kind === 'todo') {
          context?.reportTodo?.({
            path: at,
            from: JSON.stringify(value),
            reason:
              `The title it translates ('${child}.${field}.${key}') is not moved in this stack, so the address under `
              + `the parent is not known here. Left as stored; move it to `
              + (key === 'relatedListTitle'
                ? `objects.<parent>._relatedLists.<list>.label`
                : `objects.<parent>._sections.<group>.label`)
              + `, where the parent's ${key === 'relatedListTitle' ? 'relatedLists entry' : 'field group'} now carries the title.`,
          });
          continue;
        }
        // Take the string off the child's field (re-read: an earlier key may have rewritten it).
        const currentChild = (isDict(objects[child]) ? objects[child] : {}) as Dict;
        const currentFields: Dict = { ...((isDict(currentChild.fields) ? currentChild.fields : {}) as Dict) };
        const rest: Dict = { ...(currentFields[field] as Dict) };
        delete rest[key];
        if (Object.keys(rest).length === 0) delete currentFields[field];
        else currentFields[field] = rest;
        const nextChild: Dict = { ...currentChild };
        if (Object.keys(currentFields).length === 0) delete nextChild.fields;
        else nextChild.fields = currentFields;
        write(child, nextChild);
        if (outcome.kind === 'deleted') {
          emit({ from: JSON.stringify(value), to: `(removed: the ${key} it translated was deleted)`, path: at });
          continue;
        }
        const group = outcome.kind === 'list' ? '_relatedLists' : '_sections';
        const name = outcome.kind === 'list' ? outcome.list : outcome.group;
        const to = `${path}.objects.${outcome.parent}.${group}.${name}.label`;
        const parentData: Dict = isDict(objects[outcome.parent]) ? { ...(objects[outcome.parent] as Dict) } : {};
        const holder: Dict = isDict(parentData[group]) ? { ...(parentData[group] as Dict) } : {};
        const entry: Dict = isDict(holder[name]) ? { ...(holder[name] as Dict) } : {};
        // [L2 S2] A group whose label the title replaced: the string there
        // translated the OLD label, so the title's string replaces it too.
        const replaces = outcome.kind === 'group' && outcome.relabeled && entry.label !== undefined;
        if (entry.label !== undefined && !replaces) {
          emit({ from: JSON.stringify(value), to: `(removed: ${to} already holds its own string, which stands)`, path: at });
          continue;
        }
        const was = entry.label;
        entry.label = value;
        holder[name] = entry;
        parentData[group] = holder;
        write(outcome.parent, parentData);
        emit({
          from: `${at}: ${JSON.stringify(value)}`,
          to: replaces ? `${to} (replacing ${JSON.stringify(was)}, which translated the group's old label)` : to,
          path: to,
        });
      }
    }
  }
  return objects === data.objects ? data : { ...data, objects };
}

/** Move the titles of one stack, and say in `outcomes` where each went. */
function moveTitles(
  stack: Dict,
  emit: (detail: ConversionApplication) => void,
  context: ConversionContext | undefined,
  outcomes: Map<string, Outcome>,
): Dict {
  const atRest = context?.atRest === true;
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  const parentIndex = new Map<string, number>();
  objects.forEach((o, i) => {
    if (isDict(o) && typeof o.name === 'string' && !parentIndex.has(o.name)) parentIndex.set(o.name, i);
  });
  let next = stack;
  for (const collection of ['objects', 'objectExtensions'] as const) {
    const owners = next[collection];
    if (!Array.isArray(owners)) continue;
    for (let ownerIndex = 0; ownerIndex < owners.length; ownerIndex += 1) {
      const owner = (next[collection] as unknown[])[ownerIndex];
      if (!isDict(owner) || !isDict(owner.fields)) continue;
      const child = collection === 'objects' ? owner.name : owner.extend;
      if (typeof child !== 'string' || child.length === 0) continue;
      const ownerPath = `${collection}[${ownerIndex}]`;
      let fieldsChanged = false;
      const nextFields: Dict = {};
      for (const [name, def] of Object.entries(owner.fields)) {
        const present = isDict(def) ? (['relatedListTitle', 'inlineTitle'] as const).filter((k) => k in def) : [];
        if (!isDict(def) || present.length === 0) {
          nextFields[name] = def;
          continue;
        }
        const path = (key: Key) => `${ownerPath}.fields.${name}.${key}`;
        const parent = typeof def.reference === 'string' ? def.reference : '';
        const pIndex = parentIndex.get(parent);
        if (RELATIONSHIP_TYPES.has(def.type) && pIndex === undefined && !atRest) {
          for (const key of present) {
            const audit = key === 'relatedListTitle' && AUDIT_FK_FIELDS.has(name);
            outcomes.set(outcomeKey(child, name, key), audit ? { kind: 'todo', auditParent: parent } : { kind: 'todo' });
            const declares = `The relationship '${child}.${name}' declares ${key} and its parent '${parent}' is not an `
              + `object of this stack`;
            context?.reportTodo?.({
              path: path(key),
              from: JSON.stringify(def[key]),
              // An audit FK's title has no list to head, wherever its parent
              // is defined: the TODO says to delete it and prescribes no entry.
              reason: audit
                ? `${declares}. Left as stored; delete the key: ${auditTitleReason(name, parent)}, and it has no effect.`
                : `${declares}, so the parent cannot be edited here. Left as stored; delete the key, and write `
                  + (key === 'relatedListTitle'
                    ? `{ list: '${listNameOf(next, collection, child, name, parent)}', label } on the relatedLists of '${parent}'`
                    : `the label of the field group of '${parent}' whose relatedList names '${child}.${name}'`)
                  + `, where '${parent}' is defined.`,
            });
          }
          nextFields[name] = def;
          continue;
        }
        const rest: Dict = { ...def };
        for (const key of present) delete rest[key];
        nextFields[name] = rest;
        fieldsChanged = true;
        const deleted = (key: Key, why: string) => {
          outcomes.set(outcomeKey(child, name, key), { kind: 'deleted' });
          emit({ from: JSON.stringify(def[key]), to: `(removed: ${why})`, path: path(key) });
        };
        if (!RELATIONSHIP_TYPES.has(def.type)) {
          for (const key of present) deleted(key, 'not a relationship, the key titled nothing');
          continue;
        }
        if (pIndex === undefined) {
          for (const key of present) {
            deleted(key, key === 'relatedListTitle'
              ? (AUDIT_FK_FIELDS.has(name)
                ? auditTitleReason(name, parent)
                : `write { list: '${listNameOf(next, collection, child, name, parent)}', label } on the relatedLists of '${parent}'`)
              : `write the label of the field group of '${parent}' whose relatedList names '${child}.${name}'`);
          }
          continue;
        }

        for (const key of present) {
          const value = def[key];
          if (key === 'relatedListTitle') {
            // [#42373 L2 S4] An audit FK draws no list, so its title has no
            // entry to carry it: written anywhere, it would title a sibling's
            // list (a bare entry) or name a list the stack refuses.
            if (AUDIT_FK_FIELDS.has(name)) {
              deleted(key, auditTitleReason(name, parent));
              continue;
            }
            const parentObj = (next.objects as unknown[])[pIndex] as Dict;
            // [#42373 item 1, L1-b] Bare versus `child.field` is decided by
            // the lists the bare entry draws across the stack (the child
            // object and its extensions), the same count the split below
            // makes, so the trigger and the split agree: a child whose
            // object holds one FK to the parent while an extension adds a
            // second still gets one entry per relationship.
            const list: string = childListsTo(next, child, parent, name).length > 1 ? `${child}.${name}` : child;
            const lists = parentObj.relatedLists;
            if (lists !== undefined && !Array.isArray(lists)) {
              deleted(key, `'${parent}'.relatedLists is not a list this pass can edit; write { list: '${list}', label } there`);
              continue;
            }
            const declared = Array.isArray(lists) ? [...lists] : undefined;
            const at = declared ? entryIndexOf(declared, list, child, name) : -1;
            let written: unknown[];
            let writtenList = list;
            // Set where the entry is placed just before a declared '*'.
            let precedes = false;
            if (!declared) {
              written = [{ list, label: value }, REMAINDER];
            } else if (at !== -1) {
              const entry = declared[at];
              if (isDict(entry) && entry.label !== undefined) {
                deleted(key, `the relatedLists entry for '${String(entry.list)}' of '${parent}' declares its own label, which stands`);
                continue;
              }
              const named: string = isDict(entry) ? String(entry.list) : String(entry);
              if (named === child && list !== child) {
                // [#42373 item 1] The bare child names every relationship the
                // child holds to the parent, so a label on it titles them
                // all: split it, in place, into one entry per relationship
                // (field order, the order the bare entry drew them), and
                // title only this one. A relationship named by its own entry
                // elsewhere keeps that entry. A later title of a sibling FK
                // finds its own split entry.
                const own = (n: string) => declared.some((e) => e === n || (isDict(e) && e.list === n));
                const split: unknown[] = childListsTo(next, child, parent, name)
                  .map((field) => `${child}.${field}`)
                  .filter((n) => n === list || !own(n))
                  .map((n) => (n === list
                    ? (isDict(entry) ? { ...entry, list: n, label: value } : { list: n, label: value })
                    : (isDict(entry) ? { ...entry, list: n } : n)));
                declared.splice(at, 1, ...split);
              } else {
                writtenList = named;
                declared[at] = isDict(entry) ? { ...entry, label: value } : { list: entry, label: value };
              }
              written = declared;
            } else if (declared.includes(REMAINDER)) {
              declared.splice(declared.indexOf(REMAINDER), 0, { list, label: value });
              written = declared;
              precedes = true;
            } else if (!atRest) {
              outcomes.set(outcomeKey(child, name, key), { kind: 'todo' });
              context?.reportTodo?.({
                path: path(key),
                from: JSON.stringify(value),
                reason:
                  `'${parent}' declares relatedLists without '${REMAINDER}' and names no entry for '${list}', so the `
                  + `list has no tab there; an entry would add one. Where the list still draws (a table a field group `
                  + `of '${parent}' places, or a list another package brings), it is headed by the child's plural `
                  + `label once the key goes, and this title is lost. Left as stored; delete the key, and write `
                  + `{ list: '${list}', label } on the relatedLists of '${parent}' where its tab should stand, if it `
                  + `should have one.`,
              });
              nextFields[name] = { ...(nextFields[name] as Dict), [key]: value };
              continue;
            } else {
              deleted(key, `'${parent}' declares relatedLists without '${REMAINDER}' and no entry for '${list}', so the list `
                + `has no tab to title; where it still draws (a table a field group places, or a list another package `
                + `brings), it is now headed by the child's plural label`);
              continue;
            }
            next = withParent(next, pIndex, { ...parentObj, relatedLists: written });
            outcomes.set(outcomeKey(child, name, key), { kind: 'list', parent, list: writtenList });
            // [#42373 L2 S3] An entry before '*' draws ahead of every list
            // '*' keeps (named-before, then unnamed): each insert says so.
            const moved = !declared
              ? ` (with '${REMAINDER}' after it: '${parent}' declared no relatedLists, so this list's tab now stands `
                + `first and precedes the remaining lists, which '${REMAINDER}' keeps in their automatic order after it; `
                + `to keep another order, name the lists that should precede it before '${writtenList}')`
              : precedes
                ? ` (inserted just before '${REMAINDER}': this list's tab now precedes the remaining lists, which `
                  + `'${REMAINDER}' keeps in their automatic order after it, rather than drawing in its automatic place `
                  + `among them; to keep another order, name the lists that should precede it before '${writtenList}')`
                : '';
            emit({
              from: `${path(key)}: ${JSON.stringify(value)}`,
              to: `label of the relatedLists entry '${writtenList}' of '${parent}'${moved}`,
              path: `objects[${pIndex}].relatedLists`,
            });
            continue;
          }
          // inlineTitle
          const site = findPlacingGroup(next, parent, pIndex, child, name);
          if (!site) {
            deleted(key, `no field group of '${parent}' places '${child}.${name}', so the title headed nothing`);
            continue;
          }
          const group = groupAt(next, site);
          const groupName = site.key ? `'${site.key}'` : `at ${groupPath(site)}`;
          if (holdsFields(next, site, pIndex)) {
            deleted(key, `the field group ${groupName} holds other fields, so its label ${JSON.stringify(group.label)} heads `
              + `them and the table and stands`);
            continue;
          }
          next = withGroupAt(next, site, { ...group, label: value });
          if (site.key) {
            outcomes.set(outcomeKey(child, name, key), {
              kind: 'group', parent, group: site.key, relabeled: group.label !== value,
            });
          }
          else outcomes.set(outcomeKey(child, name, key), { kind: 'deleted' });
          emit({
            from: `${path(key)}: ${JSON.stringify(value)}`,
            to: `label of the field group ${groupName} (was ${JSON.stringify(group.label)})`,
            path: `${groupPath(site)}.label`,
          });
        }
      }
      if (!fieldsChanged) continue;
      const nextOwners = [...(next[collection] as unknown[])];
      nextOwners[ownerIndex] = { ...((next[collection] as unknown[])[ownerIndex] as Dict), fields: nextFields };
      next = { ...next, [collection]: nextOwners };
    }
  }
  return next;
}

/** Move the bundle strings of one stack after the titles they translate. */
function moveBundles(
  stack: Dict,
  emit: (detail: ConversionApplication) => void,
  context: ConversionContext | undefined,
  outcomes: ReadonlyMap<string, Outcome>,
  placedOnly = false,
): Dict {
  const atRest = context?.atRest === true;
  return mapCollection(stack, 'translations', (entry, path) => {
    // Bare data/item shape: the groups sit at the entry's top level.
    let out = moveBundle(entry, path, outcomes, emit, atRest, context, placedOnly);
    // Bundle shape: locale code → data (a dict whose `objects` is a dict).
    for (const [locale, data] of Object.entries(out)) {
      if (locale === 'objects' || !isDict(data) || !isDict(data.objects)) continue;
      const moved = moveBundle(data, `${path}.${locale}`, outcomes, emit, atRest, context, placedOnly);
      if (moved === data) continue;
      out = out === entry ? { ...entry } : out;
      out[locale] = moved;
    }
    return out;
  });
}

/**
 * An app of several packages at rest: a title whose parent a SISTER package
 * defines, and every string of the app's bundles. Runs on the definition root,
 * after `field-related-list-columns-to-parent` has given a parent that declares
 * no `relatedLists` the names a placement joins; each body's own pass converts
 * the rest.
 *
 *  - `relatedListTitle` → the `label` of a list placement of the child
 *    package's own extension of the parent. A `relatedLists` the parent
 *    declares is never edited: an entry's own label stands. A table a group
 *    places with no tab carries no title: deleted, as in one package.
 *  - `inlineTitle` → the label of the group that places the child, where a
 *    package of the app PLACES that group on the parent. A group the parent's
 *    own package declares keeps the label it declares.
 *  - The bundle strings follow, whichever package of the app holds them, also
 *    for a title that moves inside one package while a sister holds its string.
 */
function moveWithinApp(stack: Dict, emit: (detail: ConversionApplication) => void, context: ConversionContext | undefined): Dict {
  const before = packageBodiesOf(stack);
  if (before.length === 0) return stack;
  const after = [...before];
  const app = readApp(before);
  const outcomes = new Map<string, Outcome>();

  // Placed groups and field keys only, so every index of `app` still holds for the lists below.
  app.stack.objects.concat(app.stack.objectExtensions).forEach((owner, i) => {
    const collection = i < app.stack.objects.length ? 'objects' : 'objectExtensions';
    const ownerAt = collection === 'objects' ? i : i - app.stack.objects.length;
    if (!isDict(owner) || !isDict(owner.fields)) return;
    const child = collection === 'objects' ? owner.name : owner.extend;
    if (typeof child !== 'string' || child.length === 0) return;
    const { body, index } = app.where(collection, ownerAt);
    for (const [field, def] of Object.entries(owner.fields)) {
      if (!isDict(def) || !('inlineTitle' in def) || !RELATIONSHIP_TYPES.has(def.type)) continue;
      if (!app.crosses(collection, ownerAt, def.reference)) continue;
      const parent = def.reference as string;
      const parentAt = app.indexOf(parent);
      const from = `${collection}[${index}].fields.${field}.inlineTitle`;
      const title = def.inlineTitle;
      after[body] = withoutKey(after[body]!, collection, index, field, 'inlineTitle');
      const deleted = (why: string) => {
        outcomes.set(outcomeKey(child, field, 'inlineTitle'), { kind: 'deleted' });
        inPackage(body, emit)({ from: JSON.stringify(title), to: `(removed: ${why})`, path: from });
      };
      const site = findPlacingGroup(app.stack as unknown as Dict, parent, parentAt, child, field);
      if (!site) {
        deleted(`no field group of '${parent}' places '${child}.${field}', so the title headed nothing`);
        continue;
      }
      const home = app.where(site.collection, site.ownerIndex);
      const local = { ...site, ownerIndex: home.index };
      const group = groupAt(after[home.body]!, local);
      const moved: Outcome = { kind: 'group', parent, group: site.key, relabeled: group.label !== title };
      if (group.label === title) {
        outcomes.set(outcomeKey(child, field, 'inlineTitle'), moved);
        inPackage(body, emit)({ from: JSON.stringify(title), to: `(removed: the field group '${site.key}' already carries it as its label)`, path: from });
        continue;
      }
      if (site.collection === 'objects') {
        // The start log finds a title that is not kept by the words "; to keep this title, write " in `to`, here
        // and below (`warnConvertedForward`, `engine-package-registration.ts` in `@objectstack/objectql`).
        deleted(`the field group '${site.key}' declares the label ${JSON.stringify(group.label)} in the package that defines `
          + `'${parent}', and it stands and heads the table; to keep this title, write it as that group's label there`);
        continue;
      }
      if (holdsFields(app.stack as unknown as Dict, site, parentAt)) {
        deleted(`the field group '${site.key}' holds other fields, so its label ${JSON.stringify(group.label)} heads them and the table and stands`);
        continue;
      }
      after[home.body] = withGroupAt(after[home.body]!, local, { ...group, label: title });
      outcomes.set(outcomeKey(child, field, 'inlineTitle'), moved);
      // The start log finds a value left behind by this text: `from` is the site it left, a colon and a space,
      // then the value (`warnLeftBehind`, `engine-package-registration.ts` in `@objectstack/objectql`).
      inPackage(home.body, emit)({
        from: `packages[${body}].manifest.${from}: ${JSON.stringify(title)}`,
        to: `label of the field group '${site.key}' of '${parent}' (was ${JSON.stringify(group.label)})`,
        path: `${groupPath(local)}.label`,
      });
    }
  });

  for (const { parent, site } of crossingSites(app, (l) => l.titled === true)) {
    const { body, index } = app.where(site.collection, site.ownerIndex);
    const owner = app.stack[site.collection][site.ownerIndex] as Dict;
    const title = ((owner.fields as Dict)[site.field] as Dict).relatedListTitle;
    const list = nameInApp(parent, site);
    const key = outcomeKey(site.child, site.field, 'relatedListTitle');
    const from = `${site.collection}[${index}].fields.${site.field}.relatedListTitle`;
    const deleted = (why: string) => {
      after[body] = withoutKey(after[body]!, site.collection, index, site.field, 'relatedListTitle');
      outcomes.set(key, { kind: 'deleted' });
      inPackage(body, emit)({ from: JSON.stringify(title), to: `(removed: ${why})`, path: from });
    };
    const entry = parent.lists[namingIndex(parent.lists, site.child, site.field)];
    if (isDict(entry) && entry.label !== undefined) {
      deleted(`the relatedLists entry for '${String(entry.list)}' of '${parent.name}' declares its own label, which stands`);
      continue;
    }
    if (tabLessGroupOf(app, parent, site)) {
      deleted(`'${parent.name}' declares relatedLists without '${REMAINDER}' and no entry for '${list}', so the table its field `
        + `group places has no tab to title and is headed by the child's plural label; to keep this title, write { list: '${list}', `
        + `label } on the relatedLists of '${parent.name}', which gives it a tab too`);
      continue;
    }
    const notices: ConversionApplication[] = [];
    after[body] = moveToPlacement(
      after[body]!, site.collection, index, site.child, site.field, parent.name, title, (n) => notices.push(n), list, 'relatedListTitle',
    );
    // Reported on the field: a placement's own label stands. On the placement: the title went there.
    const stands = notices.every((n) => n.path === from);
    outcomes.set(key, stands ? { kind: 'deleted' } : { kind: 'list', parent: parent.name, list });
    notices.forEach(inPackage(body, emit));
  }

  // Where each title went that its own body's pass moves, for a string another package holds.
  const own = after.map((body) => {
    const map = new Map<string, Outcome>();
    if (body) moveTitles(body, () => {}, { atRest: true }, map);
    return map;
  });
  const placed = new Map([outcomes, ...own].flatMap((map) => [...map])
    .filter(([, outcome]) => outcome.kind === 'list' || outcome.kind === 'group'));
  after.forEach((body, i) => {
    if (!body || !Array.isArray(body.translations)) return;
    const elsewhere = new Map([...placed].filter(([key]) => !own[i]!.has(key)));
    if (elsewhere.size > 0) after[i] = moveBundles(body, inPackage(i, emit), context, elsewhere, true);
  });
  return withPackageBodies(stack, before, after);
}

const fieldTitleKeysToParent: MetadataConversion = {
  id: 'field-title-keys-to-parent',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface:
    'object.fields.<name>.relatedListTitle / object.fields.<name>.inlineTitle / '
    + 'objectExtensions[].fields.<name>.relatedListTitle / objectExtensions[].fields.<name>.inlineTitle / '
    + 'translation.objects.<object>.fields.<field>.relatedListTitle / .inlineTitle',
  summary:
    "relationship field 'relatedListTitle' and 'inlineTitle' moved to the parent: the related list's title is "
    + "the label of the parent's relatedLists entry { list, label } (written with '*' after it where the parent "
    + "declares no relatedLists, which moves that list's tab first, or just before '*' of a declared list, which "
    + "moves it ahead of the remaining lists; a bare child entry over several relationships is split per relationship), and the placed table's heading is the label of the field group that places "
    + 'the child where that group holds only the table (a group that holds other fields keeps its label); '
    + "the bundle strings move to objects.<parent>._relatedLists.<list>.label and ._sections.<group>.label; "
    + 'a title no parent entry or group can carry is deleted, and a parent outside the stack is a TODO in sources',
  apply(input, emit, context) {
    const outcomes = new Map<string, Outcome>();
    const stack = context?.atRest === true ? moveWithinApp(input, emit, context) : input;
    return moveBundles(moveTitles(stack, emit, context, outcomes), emit, context, outcomes);
  },
  fixture: {
    before: {
      objects: [
        {
          name: 'ftk_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' }, notes: { type: 'text', label: 'Notes', group: 'extra' } },
          fieldGroups: [
            // Holds only the table: the FK's inlineTitle becomes its label.
            { key: 'lines', label: 'Lines', relatedList: 'ftk_order_line' },
            // Holds a field too: its label stands.
            { key: 'extra', label: 'Extra', relatedList: 'ftk_note' },
          ],
        },
        {
          name: 'ftk_order_line',
          label: 'Order Line',
          fields: {
            order: {
              type: 'master_detail', reference: 'ftk_order',
              inlineTitle: 'Line Items', relatedListTitle: 'Order Lines',
            },
            // Not a relationship: deleted.
            note: { type: 'text', label: 'Note', relatedListTitle: 'x' },
          },
        },
        {
          name: 'ftk_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'ftk_order', inlineTitle: 'Notes table' } },
        },
      ],
      translations: [
        {
          'zh-CN': {
            objects: {
              ftk_order_line: { fields: { order: { label: '订单', inlineTitle: '明细', relatedListTitle: '订单明细' } } },
              ftk_note: { fields: { order: { inlineTitle: '备注表' } } },
              // The group label 'Lines' had its own string; the title replaces
              // the label, so the title's string replaces this one (L2 S2).
              ftk_order: { _sections: { lines: { label: '行' } } },
            },
          },
        },
      ],
    },
    after: {
      objects: [
        {
          name: 'ftk_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' }, notes: { type: 'text', label: 'Notes', group: 'extra' } },
          fieldGroups: [
            { key: 'lines', label: 'Line Items', relatedList: 'ftk_order_line' },
            { key: 'extra', label: 'Extra', relatedList: 'ftk_note' },
          ],
          relatedLists: [{ list: 'ftk_order_line', label: 'Order Lines' }, '*'],
        },
        {
          name: 'ftk_order_line',
          label: 'Order Line',
          fields: {
            order: { type: 'master_detail', reference: 'ftk_order' },
            note: { type: 'text', label: 'Note' },
          },
        },
        {
          name: 'ftk_note',
          label: 'Note',
          fields: { order: { type: 'lookup', reference: 'ftk_order' } },
        },
      ],
      translations: [
        {
          'zh-CN': {
            objects: {
              ftk_order_line: { fields: { order: { label: '订单' } } },
              ftk_order: {
                _relatedLists: { ftk_order_line: { label: '订单明细' } },
                _sections: { lines: { label: '明细' } },
              },
            },
          },
        },
      ],
    },
    expectedNotices: 7,
  },
};

export { fieldTitleKeysToParent };
