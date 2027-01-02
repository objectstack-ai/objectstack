// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { type Dict, isDict } from '../shared.js';
import { type AppView, inPackage, listIn, packageBodiesOf, readApp, withPackageBodies } from './app-packages.js';
import { findPlacingGroup, groupAt, groupPath, type GroupSite, namesList, withGroupAt } from './field-inline-grid-keys-to-placing-group.js';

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
 *    (`child`, or `child.field`; the first entry naming it, as the reader
 *    takes it): the entry takes the columns (a bare entry becomes
 *    `{ list, columns }`); an entry with its own `columns` keeps them (the
 *    readers already preferred them), and the FK's are deleted. A bare child
 *    entry naming several lists of the child, one of which carries columns,
 *    is split into one `child.field` entry per list, in field order, at its
 *    position, so each list keeps its own columns (the reader applies one
 *    entry's columns to every list it names).
 *  - A parent with no `relatedLists`, or one holding `'*'`, and no entry for
 *    the list: the list is a tab, and the page draws those tabs with the
 *    lists a field group of the parent places first, then the others, each
 *    half in registration order (the record page's `orderedRelations`,
 *    #43059). The entry `{ list, columns }` is written with the lists the
 *    parent draws before it, in that order, as bare entries ahead of it and
 *    `'*'` after, so none of the lists this stack carries moves (correction
 *    7732180845). Registration order, as the stack can know it: the lists a lookup this
 *    stack's extension adds to another package's child brings (that child registers first),
 *    in extension order, then the children of `objects[]`, each child's relationship fields
 *    in its merged field order (as `defineStack` and the registry merge them): its own
 *    fields where it declares them, a field its own extension redeclares included, then
 *    those its extensions add. A child the stack does not carry is not known here; its list
 *    stays at `'*'`, after the lists named ahead, even where its package registers first,
 *    and the children the stack's extensions reach are taken in extension order, which need
 *    not be the order their packages register in. Other packages' tabs CAN move, and the
 *    notice names each: a list placement another package writes on the parent with no
 *    anchor stands right before `'*'`, so after the lists named here; and a parent this
 *    pass turns from undeclared to declared starts applying the list placements other
 *    packages write on it.
 *  - A parent whose `relatedLists` is declared without `'*'` and names no
 *    entry for the list: the list has no tab. A table a field group of the
 *    parent places takes the columns on that group's `tableColumns` (naming
 *    it in `relatedLists` would add a tab); a list a lookup of another
 *    package's child brings still shows after the named tabs, before a trailing
 *    run of `sys_approval_request` / `sys_activity` entries, so its entry is
 *    written there, with the other such lists drawn ahead of it named bare in
 *    registration order; any other list is not drawn: deleted.
 *  - A parent another package defines (not in `objects[]`): in sources the
 *    columns move onto this stack's object extension of the parent as a list placement
 *    `place: [{ list, columns }]` (on the first extension of the parent naming the list,
 *    else its first extension, which is added when the stack has none; a bare placement
 *    naming several lists of a child this stack defines is split as above, and one naming
 *    another package's child, which `defineStack` refuses and the registry never applies,
 *    is left as it is, its own columns included: the columns go on a `child.field`
 *    placement of their own, written before it), and onto a group any extension of the
 *    parent places for the list as its `tableColumns`. A new placement has no anchor: it
 *    stands at the end of the parent's named tabs, ahead of other packages' unnamed lists.
 *    A placement's columns apply where the parent declares `relatedLists` and no entry
 *    there only covers the list (the bare child for `child.field`, or a relationship of the
 *    child for the bare child: that entry keeps its own display); where it declares none,
 *    the tab draws the child's derived columns. The notice says both (the D3 entry carries
 *    that residue). At rest (a stored row read alone, a built artifact) the columns are
 *    deleted with a notice naming what to write: the one-row seam cannot add an extension
 *    row. In an artifact's `packages[]` the parent can be in a sister package of the same
 *    app, and the columns are kept (`moveWithinApp`). Stored object rows read together
 *    convert as one batch (`STORED_BATCH_CONVERSIONS`), so a stored child's columns land on
 *    the stored parent row by the rules above.
 *  - On a field that is not a `lookup` / `master_detail`, an audit
 *    relationship (`created_by`, `updated_by`, `owner_id`), one that declares
 *    `relatedList: false`, or one of a child that declares
 *    `enable.apiEnabled: false` (the data API does not expose it), no list is
 *    derived: deleted.
 *  - On a field of an object this stack defines that the stack's own
 *    extension of it redeclares: the registry serves the extension's whole
 *    definition, so these columns never showed: deleted. The extension's
 *    field is the one site of that relationship.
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
/** The built-in tabs a trailing run of which closes the strip, after a list no entry names. */
const TRAILING_TABS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_activity']);
const KEY = 'relatedListColumns';

/** One FK list of a parent, as this stack knows it, in registration order. */
export interface ListSite {
  readonly collection: 'objects' | 'objectExtensions';
  readonly ownerIndex: number;
  readonly child: string;
  readonly field: string;
  /** The name an entry of the parent's `relatedLists` gives it. */
  readonly list: string;
  /** The FK's columns, when it declares them. */
  readonly columns?: unknown;
  /** Does the FK title the list (`relatedListTitle`)? Read where the names of an app's lists are written. */
  readonly titled?: true;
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

/**
 * The object `objects[]` defines as `name`, with the fields this stack's own
 * extensions of it add folded in after its own and a field one redeclares
 * replaced where the object declares it (as `defineStack` merges a stack's
 * extension of its own object), or `undefined` for an object the stack does
 * not define. Where several entries share the name (the stored door hands
 * every object row of a state as one `objects[]`), every entry's fields are
 * folded, in entry order, and an entry with no field map adds none (L2 S7);
 * the other keys are the first entry's.
 */
function mergedObject(stack: Dict, name: string): Dict | undefined {
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  const own = objects.find((o) => isDict(o) && o.name === name);
  if (!isDict(own)) return undefined;
  let fields: Dict = {};
  for (const o of objects) {
    if (isDict(o) && o.name === name && isDict(o.fields)) fields = { ...fields, ...o.fields };
  }
  for (const ext of Array.isArray(stack.objectExtensions) ? stack.objectExtensions : []) {
    if (isDict(ext) && ext.extend === name && isDict(ext.fields)) fields = { ...fields, ...ext.fields };
  }
  return { ...own, fields };
}

/**
 * The name an entry gives the list `child.field`: the bare child when it is
 * the only relationship of the child to the parent, counting the fields this
 * stack's own extensions of the child add; `child.field` for a field an
 * extension adds. The title move (`field-title-keys-to-parent`) names a list
 * by it too where the parent is out of its reach, so the two notices of one
 * relationship agree (#42852).
 */
export function listNameOf(stack: Dict, collection: ListSite['collection'], child: string, field: string, parent: string): string {
  if (collection === 'objectExtensions') return `${child}.${field}`;
  const merged = mergedObject(stack, child);
  return merged && relationshipsTo(merged, parent).length > 1 ? `${child}.${field}` : child;
}

/** The name an entry of `relatedLists` writes (bare string or `{ list }`). */
const entryName = (entry: unknown): string | undefined =>
  typeof entry === 'string' ? entry : isDict(entry) && typeof entry.list === 'string' ? entry.list : undefined;

/**
 * The index of the FIRST entry of `lists` that names `child.field` (`child.field`
 * exactly, or the bare child), or -1: the reader takes the first naming entry,
 * whichever form it has, and ignores every later one.
 */
export function namingIndex(lists: readonly unknown[], child: string, field: string): number {
  return lists.findIndex((e) => {
    const name = entryName(e);
    return name === `${child}.${field}` || name === child;
  });
}

/** `entry` renamed to `list`, in its own form (a bare name stays bare). */
const renamedEntry = (entry: unknown, list: string): unknown => (isDict(entry) ? { ...entry, list } : list);

/**
 * Split each bare child entry of `lists` that is the first to name several of
 * `known`'s lists, one of which carries columns, into one `child.field` entry
 * per list, in field order, at its position: the reader applies one entry's
 * columns to every list it names, so a set written on the shared entry would
 * reach a sibling list that drew derived columns. The entry's own keys (a
 * label) go on each part; an entry that declares its own columns already
 * applies them to every list it names, and is left whole. Returns the lists
 * and, per split list id, the entry it came from with its parts.
 */
function splitSharedEntries(
  lists: readonly unknown[],
  known: readonly ListSite[],
): { lists: unknown[]; splitFrom: Map<string, { entry: string; parts: string[] }> } {
  const splitFrom = new Map<string, { entry: string; parts: string[] }>();
  const out: unknown[] = [];
  lists.forEach((entry, index) => {
    const name = entryName(entry);
    const covered = name === undefined || name.includes('.') || (isDict(entry) && entry.columns !== undefined)
      ? []
      : known.filter((l) => l.child === name && namingIndex(lists, l.child, l.field) === index);
    if (covered.length < 2 || !covered.some((l) => l.columns !== undefined)) {
      out.push(entry);
      return;
    }
    const parts = covered.map((l) => `${l.child}.${l.field}`);
    for (const part of parts) {
      splitFrom.set(part, { entry: name!, parts });
      out.push(renamedEntry(entry, part));
    }
  });
  return { lists: out, splitFrom };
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

/**
 * The extension index of this stack that last redeclares `field` of its own
 * object `name` after position `after` (-1: the object's own declaration),
 * else `undefined`. The registry replaces the whole field by the later
 * writer, so an earlier definition of it, its key included, is never served.
 *
 * "Last" is array order, with no reading of `priority` (L2 N13): `defineStack`
 * refuses a second `objectExtensions` entry with the same `extend` in one
 * stack (`collectDuplicateEntryErrors`, "Object extension of '...' is declared
 * twice"), and the registry keeps one extension of a target per package, the
 * last entry, so a stack's own extensions of one own object never meet in the
 * priority fold. Only a stack `defineStack` refuses carries two, and of those
 * this takes the last entry that declares the field (`mergedObject` folds
 * every entry, so the two differ only where the last entry does not carry
 * the field).
 */
function redeclaredBy(stack: Dict, name: string, after: number, field: string): number | undefined {
  const extensions = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  let last: number | undefined;
  extensions.forEach((ext, i) => {
    if (i > after && isDict(ext) && ext.extend === name && isDict(ext.fields) && Object.prototype.hasOwnProperty.call(ext.fields, field)) last = i;
  });
  return last;
}

/**
 * The index of the last `objects[]` entry named `name` whose field map
 * declares `field` after position `after`, else `undefined`: the entry whose
 * definition of it this pass reads where several entries share the name.
 */
function lastEntryDeclaring(stack: Dict, name: string, field: string, after = -1): number | undefined {
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  let last: number | undefined;
  objects.forEach((o, i) => {
    if (i > after && isDict(o) && o.name === name && isDict(o.fields) && Object.prototype.hasOwnProperty.call(o.fields, field)) last = i;
  });
  return last;
}

/**
 * Every FK list of `parent` this stack carries, in registration order as the
 * stack knows it: the lists a lookup this stack's extension adds to another
 * package's child brings, in extension order, then each object of
 * `objects[]`'s lists in its merged field order (`mergedObject`, as
 * `defineStack` and the registry fold merge a stack's extension of its own
 * object): the object's own fields where it declares them, then those its
 * extensions add. Each field is taken at that merged position and attributed
 * to its last writer: a field an extension redeclares keeps the place the
 * object gave it, and is that extension's site, never the object's own as
 * well (L2 N11, S6). Where several `objects[]` entries share a name, the
 * name is taken once, at its first entry, and a field's definition is read off
 * the last entry that declares it, so a field only a later entry declares is
 * a site too and an entry with no field map throws nothing (L2 S7).
 */
function listsOf(stack: Dict, parent: string): ListSite[] {
  const out: ListSite[] = [];
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  const extensions = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  const defined = new Set(objects.flatMap((o) => (isDict(o) && typeof o.name === 'string' ? [o.name] : [])));
  const push = (collection: ListSite['collection'], ownerIndex: number, child: string, holder: Dict, field: string, def: unknown) => {
    if (!isDict(def) || def.reference !== parent || !derivesList(holder, field, def)) return;
    out.push({
      collection, ownerIndex, child, field,
      list: listNameOf(stack, collection, child, field, parent),
      ...(KEY in def ? { columns: def[KEY] } : {}),
      ...('relatedListTitle' in def ? { titled: true as const } : {}),
    });
  };
  extensions.forEach((ext, ownerIndex) => {
    if (!isDict(ext) || !isDict(ext.fields) || typeof ext.extend !== 'string' || ext.extend.length === 0) return;
    if (defined.has(ext.extend)) return;
    for (const [field, def] of Object.entries(ext.fields)) push('objectExtensions', ownerIndex, ext.extend, ext, field, def);
  });
  const taken = new Set<string>();
  objects.forEach((owner) => {
    if (!isDict(owner) || typeof owner.name !== 'string' || owner.name.length === 0) return;
    const name = owner.name;
    if (taken.has(name)) return;
    taken.add(name);
    const merged = mergedObject(stack, name);
    for (const field of Object.keys(isDict(merged?.fields) ? merged.fields : {})) {
      const writer = redeclaredBy(stack, name, -1, field);
      if (writer !== undefined) {
        // Judged on the object (its first entry's `enable`), as the first phase judges it.
        push('objectExtensions', writer, name, owner, field, ((extensions[writer] as Dict).fields as Dict)[field]);
        continue;
      }
      // Read off the entry that wrote it, judged on that entry, as the first phase judges it.
      const entry = lastEntryDeclaring(stack, name, field);
      if (entry === undefined) continue;
      const holder = objects[entry] as Dict;
      push('objects', entry, name, holder, field, (holder.fields as Dict)[field]);
    }
  });
  return out;
}

function withOwner(stack: Dict, collection: ListSite['collection'], index: number, owner: Dict): Dict {
  const owners = [...(stack[collection] as unknown[])];
  owners[index] = owner;
  return { ...stack, [collection]: owners };
}

/** Delete the key from the FK at `site` (copy-on-write). */
export function withoutKey(stack: Dict, collection: ListSite['collection'], ownerIndex: number, field: string, key: string = KEY): Dict {
  const owner = (stack[collection] as unknown[])[ownerIndex] as Dict;
  const fields = { ...(owner.fields as Dict) };
  const rest: Dict = { ...(fields[field] as Dict) };
  delete rest[key];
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
  const known = listsOf(stack, parent);
  // One bare entry naming several lists of a child is split, so each list keeps its own columns.
  const { lists, splitFrom } = splitSharedEntries(declared ? declared : [REMAINDER], known);
  const hasRemainder = lists.includes(REMAINDER);
  /** The lists to name before `'*'`, with their columns. */
  const toInsert = new Map<string, unknown>();
  /** The drawn lists no entry names, under a list declared without `'*'`, with their columns. */
  const toAppend = new Map<string, unknown>();
  const moved: Array<{ site: ListSite; to: string; at: string }> = [];

  for (const s of sites) {
    const id = `${s.child}.${s.field}`;
    const at = namingIndex(lists, s.child, s.field);
    next = withoutKey(next, s.collection, s.ownerIndex, s.field);
    if (at !== -1) {
      const entry = lists[at];
      if (isDict(entry) && entry.columns !== undefined) {
        emit({
          from: describeColumns(s.columns),
          to: `(removed: the relatedLists entry '${entryName(entry)}' of '${parent}' declares its own columns, which stand)`,
          path: pathOf(s),
        });
        continue;
      }
      lists[at] = isDict(entry) ? { ...entry, columns: s.columns } : { list: entry, columns: s.columns };
      const split = splitFrom.get(id);
      moved.push({
        site: s,
        to: `columns of the relatedLists entry '${entryName(entry)}' of '${parent}'`
          + (split
            ? ` (the entry '${split.entry}' named ${split.parts.map((p) => `'${p}'`).join(', ')}, and one entry's columns `
              + `apply to every list it names: it is split into one entry per relationship, in field order, at its `
              + `position, so the lists keep their places and each keeps its own columns)`
            : ''),
        at: `objects[${parentIndex}].relatedLists`,
      });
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
      // Another package's child: its list is not hidden by the parent's list; it shows after the named tabs.
      toAppend.set(id, s.columns);
      continue;
    }
    emit({
      from: describeColumns(s.columns),
      to: `(removed: '${parent}' declares relatedLists without '${REMAINDER}' and no entry for '${s.list}', and no field group of `
        + `'${parent}' places it, so the list is not drawn and the columns showed nowhere)`,
      path: pathOf(s),
    });
  }

  // Where '*' or the end of the tabs draws a list no entry names, the lists
  // drawn there ahead of the last one that carries columns are named too, in
  // the order the page draws them there (the order `drawn` comes in), so none
  // of the lists this stack carries moves.
  const nameRun = (drawn: readonly ListSite[], columnsOf: ReadonlyMap<string, unknown>): unknown[] => {
    let last = -1;
    drawn.forEach((l, i) => { if (columnsOf.has(`${l.child}.${l.field}`)) last = i; });
    const written: unknown[] = [];
    const named = new Set<string>();
    for (const l of drawn.slice(0, last + 1)) {
      if (named.has(l.list)) continue;
      named.add(l.list);
      const columns = columnsOf.get(`${l.child}.${l.field}`);
      written.push(columns === undefined ? l.list : { list: l.list, columns });
    }
    return written;
  };
  const reportRun = (columnsOf: ReadonlyMap<string, unknown>, written: readonly unknown[], where: string, caveat: string) => {
    const around = written.filter((e) => typeof e === 'string');
    for (const s of sites) {
      if (!columnsOf.has(`${s.child}.${s.field}`)) continue;
      const how = [where];
      if (around.length > 0) how.push(`with ${around.map((b) => `'${b}'`).join(', ')} named around it so none of the lists this stack carries moves`);
      moved.push({
        site: s,
        to: `the relatedLists entry { list: '${s.list}', columns } of '${parent}' (${how.join(', ')}; ${caveat})`,
        at: `objects[${parentIndex}].relatedLists`,
      });
    }
  };

  if (toInsert.size > 0) {
    // The page draws the lists `'*'` holds as it draws an undeclared page's:
    // the ones a field group of the parent places first, then the rest, each
    // half in registration order (`orderedRelations`, #43059).
    const unnamed = known.filter((l) => namingIndex(lists, l.child, l.field) === -1);
    const placed = (l: ListSite): boolean => findPlacingGroup(stack, parent, parentIndex, l.child, l.field) !== undefined;
    const written = nameRun([...unnamed.filter(placed), ...unnamed.filter((l) => !placed(l))], toInsert);
    lists.splice(lists.indexOf(REMAINDER), 0, ...written);
    reportRun(
      toInsert,
      written,
      declared ? `before '${REMAINDER}'` : `written with '${REMAINDER}' after it`,
      declared
        ? `a list placement another package writes on '${parent}' with no anchor stands right before '${REMAINDER}', `
          + 'so it now stands after the lists named here'
        : `'${parent}' now declares relatedLists, so the list placements other packages write on it start to apply, `
          + `each at its anchor or, with none, right before '${REMAINDER}'`,
    );
  }
  if (toAppend.size > 0) {
    // The reader draws a list no entry names (another package's child) after
    // the named tabs, before a trailing run of approvals / stream entries, in
    // registration order: the entries go there, in that order.
    const drawn = known.filter((l) => l.collection === 'objectExtensions'
      && namingIndex(lists, l.child, l.field) === -1
      && !findPlacingGroup(next, parent, parentIndex, l.child, l.field));
    const written = nameRun(drawn, toAppend);
    let tail = lists.length;
    while (tail > 0 && TRAILING_TABS.has(entryName(lists[tail - 1]) ?? '')) tail -= 1;
    lists.splice(tail, 0, ...written);
    reportRun(
      toAppend,
      written,
      tail < lists.length - written.length
        ? `after the named tabs, before the trailing ${lists.slice(tail + written.length).map((e) => `'${entryName(e)}'`).join(', ')}, where the list shows`
        : 'after the named tabs, where the list shows',
      'a list another package\'s child brings that this stack does not carry is drawn after these',
    );
  }
  if (moved.length === 0) return next;
  next = withOwner(next, 'objects', parentIndex, { ...parentObj(), relatedLists: declared || toInsert.size > 0 || toAppend.size > 0 ? lists : declaredRaw });
  for (const m of moved) {
    emit({ from: `${pathOf(m.site)}: ${describeColumns(m.site.columns)}`, to: m.to, path: m.at });
  }
  return next;
}

/**
 * Move the columns of FKs to a parent another package defines onto this stack's extension of it (sources, and an
 * app's packages); with `fkKey` `relatedListTitle`, the list's title instead (`field-title-keys-to-parent`, an
 * app's packages).
 */
export function moveToPlacement(
  stack: Dict,
  collection: ListSite['collection'],
  ownerIndex: number,
  child: string,
  field: string,
  parent: string,
  value: unknown,
  emit: (detail: ConversionApplication) => void,
  list: string = listNameOf(stack, collection, child, field, parent),
  fkKey: typeof KEY | 'relatedListTitle' = KEY,
): Dict {
  const title = fkKey !== KEY;
  const key = title ? 'label' : 'columns';
  const display = { [key]: value };
  const said = title ? JSON.stringify(value) : describeColumns(value);
  /** The key in prose, as the subject of a sentence. */
  const it = title ? { its: 'its label is', these: 'this label', one: "one placement's label titles every list it names" }
    : { its: 'its columns are', these: 'these columns', one: "one placement's columns apply to every list it names" };
  const id = `${child}.${field}`;
  const from = `${collection}[${ownerIndex}].fields.${field}.${fkKey}`;
  let next = withoutKey(stack, collection, ownerIndex, field, fkKey);
  const extensionsOf = (): number[] => {
    const all = Array.isArray(next.objectExtensions) ? next.objectExtensions : [];
    return all.flatMap((e, i) => (isDict(e) && e.extend === parent ? [i] : []));
  };
  const placeOf = (extIndex: number): unknown[] => {
    const ext = (next.objectExtensions as unknown[])[extIndex] as Dict;
    return Array.isArray(ext.place) ? [...ext.place] : [];
  };
  const withPlace = (extIndex: number, place: unknown[]) => {
    const ext = (next.objectExtensions as unknown[])[extIndex] as Dict;
    next = withOwner(next, 'objectExtensions', extIndex, { ...ext, place });
  };
  const caveat = `with no anchor it stands at the end of the named tabs of '${parent}', ahead of other packages' lists no `
    + `entry names; ${it.its} applied where '${parent}' declares relatedLists, unless an entry there only covers the list `
    + `(the bare child for '${id}', or a relationship of the child for the bare child), which keeps its own display `
    + `and leaves ${it.these} unapplied; where '${parent}' declares none, ${title ? "the child's plural label heads the list" : "its tab draws the child's derived columns"}`;
  // The first list placement naming the list, across every extension of the parent this stack carries.
  let found: { extIndex: number; at: number } | undefined;
  for (const extIndex of extensionsOf()) {
    const at = placeOf(extIndex).findIndex((p) => isDict(p) && typeof p.list === 'string' && (p.list === list || p.list === id || p.list === child));
    if (at !== -1) { found = { extIndex, at }; break; }
  }
  let extIndex: number;
  let to: string;
  if (found) {
    extIndex = found.extIndex;
    const place = placeOf(extIndex);
    const entry = place[found.at] as Dict;
    // A bare placement of another package's child is refused at `defineStack` and skipped by the registry
    // fold, so it applies nothing, its own columns included: judged before them (L2 N10 on PR #42445).
    const merged = entry.list === child ? mergedObject(next, child) : undefined;
    const unplacedBare = entry.list === child && !merged;
    if (entry[key] !== undefined && !unplacedBare) {
      emit({ from: said, to: `(removed: the list placement '${String(entry.list)}' on objectExtensions[${extIndex}], the extension of '${parent}', declares its own ${key}, which stand${title ? 's' : ''})`, path: from });
      return next;
    }
    // A bare placement naming several lists of the child is split (one entry's columns reach every list it names).
    const parts = merged
      ? relationshipsTo(merged, parent).filter((f) => derivesList(merged, f, (merged.fields as Dict)[f] as Dict))
      : [];
    if (unplacedBare) {
      // Another package's child: `defineStack` refuses the bare placement and the registry fold skips it, so it
      // is left as it is and this list's columns go on the `child.field` placement the package may write.
      place.splice(found.at, 0, { list: id, ...display });
      to = `the list placement { list: '${id}', ${key} } on objectExtensions[${extIndex}], written before the placement `
        + `'${child}', which is left as it is (a bare placement of another package's child is refused at defineStack and `
        + `not applied; ${caveat})`;
    } else if (parts.length > 1) {
      const split = parts.map((f) => (f === field ? { ...entry, list: `${child}.${f}`, ...display } : { ...entry, list: `${child}.${f}` }));
      place.splice(found.at, 1, ...split);
      to = `${key} of the list placement '${id}' on objectExtensions[${extIndex}] (the placement '${child}' named `
        + `${parts.map((f) => `'${child}.${f}'`).join(', ')}, and ${it.one}: it is `
        + `split into one placement per relationship, in field order, at its position; ${caveat})`;
    } else {
      place[found.at] = { ...entry, ...display };
      to = `${key} of the list placement '${String(entry.list)}' on objectExtensions[${extIndex}] (${caveat})`;
    }
    withPlace(extIndex, place);
  } else {
    const existing = extensionsOf();
    if (existing.length > 0) {
      extIndex = existing[0]!;
    } else {
      const all = Array.isArray(next.objectExtensions) ? next.objectExtensions : [];
      next = { ...next, objectExtensions: [...all, { extend: parent, place: [] }] };
      extIndex = all.length;
    }
    withPlace(extIndex, [...placeOf(extIndex), { list, ...display }]);
    to = `the list placement { list: '${list}', ${key} } on objectExtensions[${extIndex}], the extension of '${parent}' (${caveat})`;
  }
  // A table a group of this stack's extensions places for the list keeps the columns whatever the parent declares.
  for (const groupExt of title ? [] : extensionsOf()) {
    const place = placeOf(groupExt);
    const groupIndex = place.findIndex((p) => isDict(p) && isDict(p.group) && namesList(p.group, child, field));
    if (groupIndex === -1) continue;
    const holder = place[groupIndex] as Dict;
    const group = holder.group as Dict;
    if (group.tableColumns === undefined) {
      place[groupIndex] = { ...holder, group: { ...group, tableColumns: value } };
      withPlace(groupExt, place);
      to += `, and tableColumns on the group it places at objectExtensions[${groupExt}].place[${groupIndex}].group`;
    }
    break;
  }
  emit({ from: `${from}: ${said}`, to, path: `objectExtensions[${extIndex}].place` });
  return next;
}

/** A parent of the app as its own package and every list placement on it read it. */
export interface AppParent {
  readonly name: string;
  /** Its index in the app's `objects`, and the object there. */
  readonly at: number;
  readonly object: Dict;
  /** Its declared `relatedLists`; an empty list reads as none declared. */
  readonly lists: readonly unknown[];
  readonly undeclared: boolean;
  /** Every list placement a package of the app writes on it. */
  readonly placed: readonly unknown[];
  /** Every FK list of it the app carries, in registration order. */
  readonly known: readonly ListSite[];
}

/** Read the object `name` of the app; `undefined` where no package of the app defines it. */
export function readAppParent(app: AppView, name: string): AppParent | undefined {
  const at = app.indexOf(name);
  if (at === -1) return undefined;
  const object = app.stack.objects[at] as Dict;
  const placed = app.stack.objectExtensions
    .flatMap((ext) => (isDict(ext) && ext.extend === name && Array.isArray(ext.place) ? ext.place : []))
    .filter((p) => isDict(p) && typeof p.list === 'string');
  return {
    name, at, object, placed,
    lists: Array.isArray(object.relatedLists) ? object.relatedLists : [],
    undeclared: object.relatedLists === undefined || (Array.isArray(object.relatedLists) && object.relatedLists.length === 0),
    known: listsOf(app.stack as unknown as Dict, name),
  };
}

/** The name the parent's list, or a placement on it, gives this list: only the same name joins the two. */
export function nameInApp(parent: AppParent, site: ListSite): string {
  const id = `${site.child}.${site.field}`;
  return [...parent.lists, ...parent.placed].some((entry) => entryName(entry) === id)
    ? id : parent.known.find((l) => l.child === site.child && l.field === site.field)?.list ?? site.list;
}

/** The group that places this list as a table with NO tab: the parent declares a list without `'*'` that leaves it out. */
export function tabLessGroupOf(app: AppView, parent: AppParent, site: ListSite): GroupSite | undefined {
  if (parent.undeclared || parent.lists.includes(REMAINDER)) return undefined;
  if (namingIndex([...parent.lists, ...parent.placed], site.child, site.field) !== -1) return undefined;
  return findPlacingGroup(app.stack as unknown as Dict, parent.name, parent.at, site.child, site.field);
}

/** The lists `admits` takes whose parent a SISTER package defines, parent by parent, each parent's in registration order. */
export function crossingSites(app: AppView, admits: (site: ListSite) => boolean): Array<{ parent: AppParent; site: ListSite }> {
  const parents = new Set([...app.stack.objects, ...app.stack.objectExtensions]
    .flatMap((owner) => (isDict(owner) && isDict(owner.fields) ? Object.values(owner.fields) : []))
    .map((def) => (isDict(def) ? def.reference : undefined)));
  return [...parents].flatMap((name) => {
    const parent = typeof name === 'string' ? readAppParent(app, name) : undefined;
    return (parent?.known ?? [])
      .filter((site) => admits(site) && app.crosses(site.collection, site.ownerIndex, name))
      .map((site) => ({ parent: parent!, site }));
  });
}

/**
 * An app of several packages at rest (`packages[]`, ADR-0130 D4) keeps the
 * columns of an FK whose parent a SISTER package defines. Runs on the definition
 * root, which has the whole app; each body's own pass converts the rest.
 *
 *  - The list has a tab: the columns go on a list placement of the child
 *    package's own extension of the parent, as in sources. A `relatedLists`
 *    the parent declares is never edited; the placement joins it by the
 *    registry's rules (an entry's own columns stand).
 *  - The parent declares none, where no placement applies: its own package
 *    gets the names its page draws up to the last list with columns or a
 *    title, then `'*'`, so no list the app carries moves. `field-title-keys-to-parent`
 *    writes its placement after this entry and needs the same names.
 *  - The parent declares a list without `'*'` that leaves this one out, and a
 *    field group places it: a table with no tab. The columns go on that
 *    group's `tableColumns`; a placement would add a tab.
 *  - A caller converting one package at a time, each in its window, keeps only
 *    that body. A value another body should have taken is then named by it.
 */
function moveWithinApp(stack: Dict, emit: (detail: ConversionApplication) => void): Dict {
  const before = packageBodiesOf(stack);
  if (before.length === 0) return stack;
  const after = [...before];
  const app = readApp(before);
  const derived = (site: ListSite): boolean => equalsDerivedColumns(app.stack.objects[app.indexOf(site.child)], site.columns);
  const keeps = (site: ListSite): boolean => site.titled === true || (site.columns !== undefined && !derived(site));
  const whereOf = (site: ListSite) => app.where(site.collection, site.ownerIndex);
  const without = (site: ListSite) => {
    const { body, index } = whereOf(site);
    after[body] = withoutKey(after[body]!, site.collection, index, site.field);
  };
  const removed = (site: ListSite, why: string) => emit(app.located({
    from: describeColumns(site.columns), to: `(removed: ${why})`, path: `${site.collection}[${site.ownerIndex}].fields.${site.field}.${KEY}`,
  }));

  // Package by package as listed, each package's lists parent by parent.
  const moves = [...crossingSites(app, (site) => site.columns !== undefined || site.titled === true)]
    .sort((a, b) => whereOf(a.site).body - whereOf(b.site).body);
  // The tables with no tab first: a group is written in place, while a placement can shift a `place` list.
  const placements = moves.filter(({ parent, site }) => {
    if (site.columns === undefined) return false;
    if (derived(site)) {
      without(site);
      removed(site, `equal to the highlightFields of '${site.child}', which the list derives with no key`);
      return false;
    }
    const found = tabLessGroupOf(app, parent, site);
    if (!found) return true;
    without(site);
    const home = app.where(found.collection, found.ownerIndex);
    const local = { ...found, ownerIndex: home.index };
    const group = groupAt(after[home.body]!, local);
    if (group.tableColumns !== undefined) {
      removed(site, `the field group '${found.key}' of '${parent.name}' declares its own tableColumns, which stand`);
      return false;
    }
    after[home.body] = withGroupAt(after[home.body]!, local, { ...group, tableColumns: site.columns });
    inPackage(home.body, emit)({
      from: app.located({ from: `${site.collection}[${site.ownerIndex}].fields.${site.field}.${KEY}: ${describeColumns(site.columns)}`, to: '', path: '' }).from,
      to: `tableColumns on the field group '${found.key}' of '${parent.name}' (the table it places has no tab)`,
      path: `${groupPath(local)}.tableColumns`,
    });
    return false;
  });

  for (const { parent, site } of placements) {
    const { body, index } = whereOf(site);
    after[body] = moveToPlacement(
      after[body]!, site.collection, index, site.child, site.field, parent.name, site.columns, inPackage(body, emit), nameInApp(parent, site),
    );
  }
  for (const parent of new Set([...placements, ...moves.filter(({ site }) => site.titled)].map((move) => move.parent))) {
    if (!parent.undeclared) continue;
    const isPlaced = (l: ListSite): boolean =>
      findPlacingGroup(app.stack as unknown as Dict, parent.name, parent.at, l.child, l.field) !== undefined;
    const drawn = [...parent.known.filter(isPlaced), ...parent.known.filter((l) => !isPlaced(l))];
    const relatedLists = [...new Set(drawn.slice(0, drawn.map(keeps).lastIndexOf(true) + 1).map((l) => nameInApp(parent, l))), REMAINDER];
    const { body, index } = app.where('objects', parent.at);
    after[body] = withOwner(after[body]!, 'objects', index, { ...(listIn(after[body], 'objects')[index] as Dict), relatedLists });
    inPackage(body, emit)({
      from: `'${parent.name}' declares no relatedLists`,
      to: `relatedLists ${JSON.stringify(relatedLists)}, the order the page draws, so the columns and titles other packages of the app place on '${parent.name}' apply`,
      path: `objects[${index}].relatedLists`,
    });
  }
  return withPackageBodies(stack, before, after);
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
    + "'*' after it where the parent declares no entry, so none of the lists the stack carries moves, though another "
    + "package's list placement can: an unanchored one stands right before '*', and a parent turned declared starts "
    + "to apply them), the tableColumns of the field group that "
    + 'places a table with no tab, or, for a parent another package defines, a list placement { list, columns } on '
    + "this package's extension of it; columns equal to what the list derives from the child's highlightFields, and "
    + 'columns of a list nothing draws, are deleted; at rest a parent outside the row, and outside the app\'s own packages, is deleted with a notice',
  apply(input, emit, context) {
    const atRest = context?.atRest === true;
    const stack = atRest ? moveWithinApp(input, emit) : input;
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
          // A definition a later extension of this stack's own object replaces is never served (L2 N11).
          const ownObject = collection === 'objects' ? child : objectIndex.has(child) ? child : undefined;
          const replacedBy = ownObject === undefined ? undefined
            : redeclaredBy(next, ownObject, collection === 'objects' ? -1 : ownerIndex, field);
          if (replacedBy !== undefined) {
            drop(`objectExtensions[${replacedBy}] redeclares '${child}.${field}', and its definition is the one served, so these columns showed nowhere`);
            continue;
          }
          // Two objects[] entries of one name (the stored door): the later definition is the one read (L2 S7).
          const laterEntry = collection === 'objects' ? lastEntryDeclaring(next, child, field, ownerIndex) : undefined;
          if (laterEntry !== undefined) {
            drop(`objects[${laterEntry}] is '${child}' too and declares '${child}.${field}' again; its definition is the one this pass reads, so these columns are not moved`);
            continue;
          }
          if (!RELATIONSHIP_TYPES.has(def.type) || typeof def.reference !== 'string') {
            drop('not a relationship, the key listed nothing');
            continue;
          }
          // A field the stack's extension adds to its own object is judged on that object (its `enable`).
          const holder = collection === 'objectExtensions' && objectIndex.has(child) ? objects[objectIndex.get(child)!] as Dict : owner;
          if (!derivesList(holder, field, def)) {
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
              + `{ list: '${listNameOf(next, collection, child, field, parent)}', columns } on the extension of '${parent}' `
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
