// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, MetadataConversion } from '../../types.js';
import { type Dict, isDict } from '../shared.js';
import { inPackage, listIn, packageBodiesOf, readApp, withElement, withPackageBodies } from './app-packages.js';

/**
 * A relationship field's layout values of `relatedList` leave the contract
 * (protocol 19, #41413, ADR-0049 enforce-or-remove; the layout ruling of
 * #41407, 「子表放在哪里属于布局，不应该定义在字段上」).
 *
 * Where a child's table sits is the PARENT's declaration: a field group of the
 * parent that names the child (`fieldGroups[].relatedList`) draws it as a body
 * table, whatever the FK's type, and every list no group names is a tab. So
 * the FK's `'primary'` (a body table with no group) and `true` (a tab no group
 * could place) are retired; `false` stays ("this relationship derives no
 * related list", ruling Q1).
 *
 * The edits, per field of `objects[]` and `objectExtensions[]` (the two
 * places a field definition is authored). The parse refuses both values on
 * every field type, so on a field that is not a `lookup` / `master_detail`
 * either value is deleted too (it never drew anything there). On a
 * relationship field:
 *
 *  - `true` — deleted. It drew a tab, which is what an absent key draws on a
 *    parent no group places it in. A group naming it was refused, so none
 *    exists to change meaning.
 *  - `'primary'` whose parent (in `objects[]`) already has a field group naming
 *    the list — deleted: the group already places the table. [#41714] So is
 *    one an extension of the parent in the stack places in a group (a
 *    `place[].group.relatedList`, or the `fieldGroups` a `.custom` extension
 *    writes): that group places it, and a second one would draw it twice.
 *    A `place` group applies only on a parent that declares a non-empty
 *    `fieldGroups` (`PLACEMENT_ARRANGES_DECLARED_ONLY`): on one that declares
 *    none, and gains none from this pass, the list is a tab of the parent, which
 *    the notice says, naming the extension's group, until the parent declares
 *    a field group. No group is added for it, since the extension's group would
 *    then apply too and the table be drawn twice.
 *  - `'primary'` whose parent is in `objects[]` with no group naming it —
 *    deleted, and a group `{ key, label, relatedList: '<child>.<field>' }` is
 *    inserted into the parent's `fieldGroups`, before its trailing run of
 *    `collapse: 'collapsed'` groups, so the table stays in the record's body.
 *    One notice for each; the group's notice names what else changes at that
 *    site: the table keeps a tab, the child is inlined in the parent's New /
 *    Edit form, and on a parent with fields no group holds (its own, and
 *    [#41714] the fields an extension of it in the stack adds), the table
 *    draws above them (they draw after every group), where the `'primary'`
 *    table drew after them. [#41714] On a parent that declared no groups, the
 *    added group declares it, so what its extensions place in groups applies
 *    from then on, which the notice says too. The group's key is none a field
 *    or an extension's placed group of the parent names.
 *  - `'primary'` whose parent is not in `objects[]` (another package's or the
 *    platform's object, or a stored row read alone): in sources it is left as
 *    stored and reported as a TODO, since the group belongs on a parent the
 *    pass cannot edit; at rest (`context.atRest`) it is deleted, because a row
 *    the parse refuses would break with no author in the loop. The stored-row
 *    door converts each row alone, so a runtime-authored child's `'primary'`
 *    is deleted with no group even when its parent lives in the same
 *    environment: the list then shows as a tab until someone adds a field
 *    group naming it to the parent, which the notice says. The exception is an
 *    artifact's `packages[]`, where the parent can be in a sister package of
 *    the same app: the table keeps its place ({@link moveWithinApp}).
 *
 * Idempotent by construction: a second pass finds no `true` or `'primary'`,
 * and the added group names the list, so the second pass would delete
 * rather than add. Retired from the load path: a live author is refused at
 * the parse with the prescription, while stored rows, built artifacts and
 * `os migrate meta --from 19.0` replay the edits.
 */

const RELATIONSHIP_TYPES: ReadonlySet<unknown> = new Set(['lookup', 'master_detail']);

/** Does a field group of the parent name the list `child.field` (a bare child name names every FK)? */
function groupNames(fieldGroups: unknown, child: string, field: string): boolean {
  if (!Array.isArray(fieldGroups)) return false;
  return fieldGroups.some((group) => {
    const entry = isDict(group) ? group.relatedList : undefined;
    if (typeof entry !== 'string' || entry.length === 0) return false;
    const dot = entry.indexOf('.');
    return dot === -1 ? entry === child : entry.slice(0, dot) === child && entry.slice(dot + 1) === field;
  });
}

/** [#41714] The `objectExtensions` entries of the stack that extend `parent`. */
function extensionsOf(stack: Dict, parent: string): Dict[] {
  const extensions = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  return extensions.filter((ext): ext is Dict => isDict(ext) && ext.extend === parent);
}

/**
 * [#41714] Does the parent apply what its extensions place in groups (a
 * group `{ group }`, a field `{ field, group }`)? Only where its own
 * `fieldGroups` is non-empty, as the registry fold applies them
 * (`PLACEMENT_ARRANGES_DECLARED_ONLY`, `arrangementDeclared` in
 * `@objectstack/objectql`); on any other parent the boot names each as not
 * applied. The one reading of that rule here.
 */
function placedGroupsApply(fieldGroups: unknown): boolean {
  return Array.isArray(fieldGroups) && fieldGroups.length > 0;
}

/**
 * [#41714] Does a `.custom` extension of the parent write `fieldGroups`
 * naming the list `child.field`? That arrangement replaces the parent's whole,
 * whether or not the parent declares groups.
 */
function customGroupNames(extensions: readonly Dict[], child: string, field: string): boolean {
  return extensions.some((ext) => groupNames(ext.fieldGroups, child, field));
}

/**
 * [#41714] The key of a group an extension of the parent adds by `place`
 * (`{ group: { key, relatedList } }`) naming the list `child.field` (`''` when
 * it carries none), or `undefined`. It draws the table only where
 * {@link placedGroupsApply}.
 */
function placedGroupNaming(
  extensions: readonly Dict[], child: string, field: string, ownGroups?: unknown,
): string | undefined {
  // The fold skips a placed group whose key the parent's own groups hold, so
  // such a group names nothing: the conversion adds its own.
  const ownKeys = new Set<unknown>(Array.isArray(ownGroups) ? ownGroups.map((g) => (isDict(g) ? g.key : undefined)) : []);
  for (const ext of extensions) {
    if (!Array.isArray(ext.place)) continue;
    for (const entry of ext.place) {
      const group = isDict(entry) ? entry.group : undefined;
      if (isDict(group) && !ownKeys.has(group.key) && groupNames([group], child, field)) return typeof group.key === 'string' ? group.key : '';
    }
  }
  return undefined;
}

/** Does a `.custom` extension of the parent write `fieldGroups`, replacing the parent's own? */
function customWritesGroups(extensions: readonly Dict[]): boolean {
  return extensions.some((ext) => Array.isArray(ext.fieldGroups));
}

/** [#41714] Does an extension of the parent place anything in a group (a group, or a field into one)? */
function placesInGroups(extensions: readonly Dict[]): boolean {
  return extensions.some((ext) => Array.isArray(ext.place) && ext.place.some((entry) =>
    isDict(entry) && (isDict(entry.group) || (typeof entry.field === 'string' && typeof entry.group === 'string'))));
}

/**
 * [#41714] Does the parent show a field no group holds once its extensions in
 * the stack fold in? Its own fields and every field an extension adds, each
 * held when its `group` names a group of the parent or one an extension
 * places, or an extension places it (`{ field, group }`, a placed group's
 * `fields`) in such a group. `groups` is the parent's `fieldGroups` as the
 * conversion leaves it: what an extension places counts only where
 * {@link placedGroupsApply} to them.
 */
function hasUngroupedField(parentDef: Dict, groups: readonly unknown[], extensions: readonly Dict[]): boolean {
  const keyOf = (group: unknown): string | undefined => (isDict(group) && typeof group.key === 'string' ? group.key : undefined);
  const grouped = new Set<string | undefined>(groups.map(keyOf));
  const placedIn = new Map<string, string>();
  const placedApply = placedGroupsApply(groups);
  for (const ext of extensions) {
    if (Array.isArray(ext.fieldGroups)) for (const group of ext.fieldGroups) grouped.add(keyOf(group));
    if (!placedApply || !Array.isArray(ext.place)) continue;
    for (const entry of ext.place) {
      if (!isDict(entry)) continue;
      if (typeof entry.field === 'string' && typeof entry.group === 'string') placedIn.set(entry.field, entry.group);
      const key = keyOf(entry.group);
      if (key === undefined) continue;
      grouped.add(key);
      const members = isDict(entry.group) && Array.isArray(entry.group.fields) ? entry.group.fields : [];
      for (const member of members) if (typeof member === 'string') placedIn.set(member, key);
    }
  }
  grouped.delete(undefined);
  const held = (name: string, def: unknown): boolean => {
    const placed = placedIn.get(name);
    if (placed !== undefined && grouped.has(placed)) return true;
    return isDict(def) && typeof def.group === 'string' && grouped.has(def.group);
  };
  const fieldsOf = (body: Dict): Array<[string, unknown]> => (isDict(body.fields) ? Object.entries(body.fields) : []);
  return [parentDef, ...extensions].some((body) => fieldsOf(body).some(([name, def]) => isDict(def) && !held(name, def)));
}

/**
 * A group key free on the parent: the child's name, else `<child>_<field>`,
 * else numbered. Taken are the declared group keys and every `group` a field
 * of the parent (or of an extension of it) names: a field may name a key no
 * group declares, and a table group taking that key would refuse the field.
 * [#41714] So is the key of every group an extension of the parent places:
 * the fold skips a placed group whose key the parent declares.
 */
function freeGroupKey(fieldGroups: readonly unknown[], fieldGroupNames: ReadonlySet<string>, child: string, field: string): string {
  const taken = new Set<unknown>(fieldGroups.map((g) => (isDict(g) && typeof g.key === 'string' ? g.key : undefined)));
  for (const name of fieldGroupNames) taken.add(name);
  for (const candidate of [child, `${child}_${field}`]) if (!taken.has(candidate)) return candidate;
  let n = 2;
  while (taken.has(`${child}_${field}_${n}`)) n += 1;
  return `${child}_${field}_${n}`;
}

/** Every key a group added to `parentDef` may not take: see {@link freeGroupKey}. */
function takenGroupNames(parentDef: Dict, extensions: readonly Dict[]): Set<string> {
  const names = new Set<string>();
  fieldGroupNamesOf(parentDef.fields, names);
  for (const ext of extensions) {
    fieldGroupNamesOf(ext.fields, names);
    // [#41714] A group an extension places keeps its key: the fold skips a
    // placed group whose key the parent declares.
    if (!Array.isArray(ext.place)) continue;
    for (const entry of ext.place) {
      const key = isDict(entry) && isDict(entry.group) ? entry.group.key : undefined;
      if (typeof key === 'string' && key) names.add(key);
    }
  }
  return names;
}

/** The `group` names the fields of `fields` carry. */
function fieldGroupNamesOf(fields: unknown, into: Set<string>): void {
  if (!isDict(fields)) return;
  for (const def of Object.values(fields)) if (isDict(def) && typeof def.group === 'string' && def.group) into.add(def.group);
}

/**
 * Where the added group goes: before the parent's trailing run of
 * `collapse: 'collapsed'` groups, so the table stays among the sections drawn
 * open, as the ungrouped `'primary'` table was.
 */
function insertionIndex(groups: readonly unknown[]): number {
  let at = groups.length;
  while (at > 0 && isDict(groups[at - 1]) && (groups[at - 1] as Dict).collapse === 'collapsed') at -= 1;
  return at;
}

interface PrimarySite {
  /** The collection index path of the owner (`objects[i]` / `objectExtensions[i]`). */
  readonly ownerPath: string;
  readonly ownerCollection: 'objects' | 'objectExtensions';
  readonly ownerIndex: number;
  readonly child: string;
  readonly childLabel: string;
  readonly field: string;
  readonly parent: string;
}

/** What else an added group changes on the page, for its notice. */
const addedGroupEffects = (parent: string, ungrouped: boolean, placedNowApply: boolean): string =>
  `(the table keeps a tab, and the child is inlined in the parent's New / Edit form`
  + (ungrouped ? '; it draws above the fields no group holds, which draw after every group' : '')
  + (placedNowApply ? `; '${parent}' now declares field groups, so what its extensions place in groups (place) applies` : '')
  + ')';

/**
 * Does the parent's own body add a group to `parentDef` in its own pass, so
 * that the parent declares groups once every body is converted?
 */
function ownPassDeclaresGroups(body: Dict, parentDef: Dict): boolean {
  const extensions = extensionsOf(body, parentDef.name as string);
  return (['objects', 'objectExtensions'] as const).some((collection) => listIn(body, collection).some((owner) => {
    if (!isDict(owner) || !isDict(owner.fields)) return false;
    const child = collection === 'objects' ? owner.name : owner.extend;
    return typeof child === 'string' && Object.entries(owner.fields).some(([field, def]) =>
      isDict(def) && def.relatedList === 'primary' && RELATIONSHIP_TYPES.has(def.type) && def.reference === parentDef.name
      && placedGroupNaming(extensions, child, field) === undefined);
  }));
}

/**
 * An app of several packages at rest: a `'primary'` whose parent a SISTER
 * package defines keeps its table in the record's body. Runs on the definition
 * root; each body's own pass converts the rest.
 *
 *  - A group of the app already places the list: only the key goes.
 *  - The parent declares `fieldGroups`: they are not edited. The package that
 *    defines the child places the group on the parent (`place[].group` on its
 *    extension of it), where the parent's own pass would insert it: before the
 *    trailing collapsed groups.
 *  - The parent declares none, where no placed group applies: its own package
 *    gets the group, as it does from a child of its own.
 *
 * What a group of the app cannot place is left to the child's own pass, which
 * deletes the key and names what to write: the parent's groups are replaced by
 * a `.custom` extension's, only a group that does not apply names the list, or
 * no package of the app defines the child the parent's groups would place.
 */
function moveWithinApp(stack: Dict, emit: (detail: ConversionApplication) => void): Dict {
  const before = packageBodiesOf(stack);
  if (before.length === 0) return stack;
  const after = [...before];
  const app = readApp(before);
  for (const collection of ['objects', 'objectExtensions'] as const) {
    app.stack[collection].forEach((owner, ownerAt) => {
      if (!isDict(owner) || !isDict(owner.fields)) return;
      const child = collection === 'objects' ? owner.name : owner.extend;
      if (typeof child !== 'string' || child.length === 0) return;
      for (const [field, def] of Object.entries(owner.fields)) {
        if (!isDict(def) || def.relatedList !== 'primary' || !RELATIONSHIP_TYPES.has(def.type)) continue;
        if (!app.crosses(collection, ownerAt, def.reference)) continue;
        const parent = def.reference as string;
        const from = app.where(collection, ownerAt);
        // Read as the sites before this one left the app.
        const now = readApp(after);
        const parentDef = now.stack.objects[now.indexOf(parent)] as Dict;
        const parentAt = now.where('objects', now.indexOf(parent));
        const extensions = extensionsOf(now.stack as unknown as Dict, parent);
        const groups = Array.isArray(parentDef.fieldGroups) ? parentDef.fieldGroups : [];
        const placed = groupNames(groups, child, field) || customGroupNames(extensions, child, field)
          || (placedGroupsApply(groups) && placedGroupNaming(extensions, child, field, groups) !== undefined);
        const site = `${collection}[${from.index}].fields.${field}.relatedList`;
        const strip = () => {
          const holder = listIn(after[from.body], collection)[from.index] as Dict;
          const fields = { ...(holder.fields as Dict) };
          const rest: Dict = { ...(fields[field] as Dict) };
          delete rest.relatedList;
          fields[field] = rest;
          after[from.body] = withElement(after[from.body]!, collection, from.index, { ...holder, fields });
        };
        if (placed) {
          strip();
          inPackage(from.body, emit)({ from: "'primary'", to: '(removed)', path: site });
          continue;
        }
        if (customWritesGroups(extensions) || placedGroupNaming(extensions, child, field, groups) !== undefined) continue;
        const declared = placedGroupsApply(groups) || ownPassDeclaresGroups(after[parentAt.body]!, parentDef);
        const childAt = now.indexOf(child);
        if (declared && childAt === -1) continue;
        strip();
        const childDef = (childAt === -1 ? {} : now.stack.objects[childAt]) as Dict;
        // The form headed the grid with the FK's `inlineTitle`; the title move
        // cannot write it on a group of another package later.
        const label = [def.inlineTitle, def.relatedListTitle, childDef.pluralLabel, childDef.label]
          .find((text) => typeof text === 'string' && text.length > 0) ?? child;
        const group = {
          key: freeGroupKey(groups, takenGroupNames(parentDef, extensions), child, field), label, relatedList: `${child}.${field}`,
        };
        const at = insertionIndex(groups);
        const nextGroups = [...groups.slice(0, at), group, ...groups.slice(at)];
        const ungrouped = hasUngroupedField(parentDef, nextGroups, extensions);
        const value = `packages[${from.body}].manifest.${site}: 'primary'`;
        if (!declared) {
          after[parentAt.body] = withElement(after[parentAt.body]!, 'objects', parentAt.index, { ...parentDef, fieldGroups: nextGroups });
          inPackage(parentAt.body, emit)({
            from: value,
            to: `the field group ${JSON.stringify(group)} of '${parent}' ${addedGroupEffects(parent, ungrouped, placesInGroups(extensions))}`,
            path: `objects[${parentAt.index}].fieldGroups[${at}]`,
          });
          continue;
        }
        const home = now.where('objects', childAt).body;
        const next = groups[at];
        const anchor = isDict(next) && typeof next.key === 'string' ? { before: next.key } : {};
        const all = listIn(after[home], 'objectExtensions');
        const found = all.findIndex((ext) => isDict(ext) && ext.extend === parent);
        const extAt = found === -1 ? all.length : found;
        const extension = (found === -1 ? { extend: parent } : all[found]) as Dict;
        const place = Array.isArray(extension.place) ? extension.place : [];
        after[home] = withElement(after[home]!, 'objectExtensions', extAt, { ...extension, place: [...place, { group, ...anchor }] });
        inPackage(home, emit)({
          from: value,
          to: `the field group ${JSON.stringify(group)} this package places on '${parent}' ${addedGroupEffects(parent, ungrouped, false)}`,
          path: `objectExtensions[${extAt}].place[${place.length}]`,
        });
      }
    });
  }
  return withPackageBodies(stack, before, after);
}

const fieldRelatedListPlacementRemoved: MetadataConversion = {
  id: 'field-related-list-placement-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface:
    "object.fields.<name>.relatedList: true | 'primary' / objectExtensions[].fields.<name>.relatedList: true | 'primary'",
  summary:
    "relationship field 'relatedList' values true and 'primary' removed (where a child's table sits is the "
    + "parent's layout: a field group of the parent naming the child draws it as a body table, every other list "
    + "is a tab; true is deleted, 'primary' is deleted and, where the parent is in the stack and no group of it "
    + 'names the list, a group naming it is added to the parent; false is kept)',
  apply(input, emit, context) {
    const atRest = context?.atRest === true;
    const stack = atRest ? moveWithinApp(input, emit) : input;
    const objects = Array.isArray(stack.objects) ? stack.objects : [];
    const parentIndex = new Map<string, number>();
    objects.forEach((o, i) => {
      if (isDict(o) && typeof o.name === 'string' && !parentIndex.has(o.name)) parentIndex.set(o.name, i);
    });

    // Pass 1: strip the retired values from every FK, remembering the `'primary'`
    // sites whose parent is in `objects[]` and names no group for them.
    const toPlace: PrimarySite[] = [];
    // [#41714] The `'primary'` sites only an unapplied extension group names.
    const unapplied: Array<{ path: string; parent: string; entry: string; key: string }> = [];
    const strip = (collection: 'objects' | 'objectExtensions', input: Dict): Dict => {
      const items = input[collection];
      if (!Array.isArray(items)) return input;
      let changedAny = false;
      const nextItems = items.map((owner, index) => {
        if (!isDict(owner) || !isDict(owner.fields)) return owner;
        const child = collection === 'objects' ? owner.name : owner.extend;
        if (typeof child !== 'string' || child.length === 0) return owner;
        const ownerPath = `${collection}[${index}]`;
        let changed = false;
        const nextFields: Dict = {};
        for (const [name, def] of Object.entries(owner.fields)) {
          if (!isDict(def) || (def.relatedList !== true && def.relatedList !== 'primary')) {
            nextFields[name] = def;
            continue;
          }
          const path = `${ownerPath}.fields.${name}.relatedList`;
          const { relatedList, ...rest } = def;
          if (!RELATIONSHIP_TYPES.has(def.type)) {
            // Not a relationship: the value never drew anything, and the parse
            // refuses it on every field type.
            emit({ from: relatedList === true ? 'true' : "'primary'", to: '(removed)', path });
            nextFields[name] = rest;
            changed = true;
            continue;
          }
          if (relatedList === true) {
            emit({ from: 'true', to: '(removed)', path });
            nextFields[name] = rest;
            changed = true;
            continue;
          }
          const parent = typeof def.reference === 'string' ? def.reference : '';
          const pIndex = parentIndex.get(parent);
          if (pIndex === undefined) {
            if (!atRest) {
              context?.reportTodo?.({
                path,
                from: "'primary'",
                reason:
                  `The relationship '${child}.${name}' declares relatedList: 'primary' (a body table on the parent `
                  + `'${parent}') and that parent is not an object of this stack, so the field group that places `
                  + 'the table cannot be added here. Left as stored; delete the key, and to keep the table in the '
                  + `parent's record body add { key, label, relatedList: '${child}.${name}' } to '${parent}'.fieldGroups `
                  + "where '" + parent + "' is defined. Without a group the list is a tab of the parent's record page.",
              });
              nextFields[name] = def;
              continue;
            }
            emit({
              from: "'primary'",
              to: `(removed: a tab of '${parent}' until a field group of '${parent}' names '${child}.${name}' `
                + "(fieldGroups[].relatedList), which puts the table back in the record's body)",
              path,
            });
            nextFields[name] = rest;
            changed = true;
            continue;
          }
          nextFields[name] = rest;
          changed = true;
          const parentDef = objects[pIndex] as Dict;
          const extensions = extensionsOf(stack, parent);
          const named = groupNames(parentDef.fieldGroups, child, name) || customGroupNames(extensions, child, name);
          const placedKey = named ? undefined : placedGroupNaming(extensions, child, name, parentDef.fieldGroups);
          if (placedKey !== undefined && !placedGroupsApply(parentDef.fieldGroups)) {
            // [#41714] Only a group an extension places names the list, on a
            // parent that declares no groups: whether it applies is known once
            // pass 2 has run (an added group declares the parent).
            unapplied.push({ path, parent, entry: `${child}.${name}`, key: placedKey });
            continue;
          }
          if (!named && placedKey === undefined && customWritesGroups(extensions)) {
            // A `.custom` extension's `fieldGroups` replace the parent's whole,
            // an added group with them: add none, and say the list is a tab.
            emit({
              from: "'primary'",
              to: `(removed: a tab of '${parent}': a .custom extension of '${parent}' writes fieldGroups, which `
                + `replace the groups of '${parent}', and none names '${child}.${name}'; add `
                + `{ key, label, relatedList: '${child}.${name}' } to that extension's fieldGroups to put the table `
                + "back in the record's body)",
              path,
            });
            continue;
          }
          emit({ from: "'primary'", to: '(removed)', path });
          if (!named && placedKey === undefined) {
            // The list's own title first, then the child object's plural /
            // label (an extension's child is read from `objects[]`).
            const childDef = collection === 'objects'
              ? owner
              : (objects.find((o) => isDict(o) && o.name === child) as Dict | undefined) ?? {};
            const label = (typeof def.relatedListTitle === 'string' && def.relatedListTitle)
              || (typeof childDef.pluralLabel === 'string' && childDef.pluralLabel)
              || (typeof childDef.label === 'string' && childDef.label)
              || child;
            toPlace.push({ ownerPath, ownerCollection: collection, ownerIndex: index, child, childLabel: label, field: name, parent });
          }
        }
        if (!changed) return owner;
        changedAny = true;
        return { ...owner, fields: nextFields };
      });
      return changedAny ? { ...input, [collection]: nextItems } : input;
    };
    let next = strip('objectExtensions', strip('objects', stack));

    // [#41714] A `'primary'` only a group an extension places names, on a parent
    // that declares no `fieldGroups`: the group applies, and draws the table,
    // once the parent declares one, which pass 2 does when it adds a group for
    // another site. Otherwise the list is a tab of the parent, and no group is
    // added here: once the parent declares one, the extension's group applies
    // too, and the table would be drawn twice.
    for (const site of unapplied) {
      const group = site.key ? `the group '${site.key}'` : 'a group';
      emit({
        from: "'primary'",
        to: toPlace.some((other) => other.parent === site.parent)
          ? '(removed)'
          : `(removed: a tab of '${site.parent}': ${group} an extension of '${site.parent}' places names `
            + `'${site.entry}', but '${site.parent}' declares no fieldGroups, so that group is not applied; it `
            + `applies, and puts the table back in the record's body, once '${site.parent}' declares a field group)`,
        path: site.path,
      });
    }
    if (toPlace.length === 0) return next;

    // Pass 2: add one group per remaining `'primary'` site to its parent, in
    // the order the sites were met, before the parent's trailing collapsed groups.
    const fieldGroupNames = new Map<string, Set<string>>();
    const namesFor = (parent: string): Set<string> => {
      let names = fieldGroupNames.get(parent);
      if (names) return names;
      names = takenGroupNames(objects[parentIndex.get(parent)!] as Dict, extensionsOf(stack, parent));
      fieldGroupNames.set(parent, names);
      return names;
    };
    const nextObjects = [...(next.objects as unknown[])];
    for (const site of toPlace) {
      const pIndex = parentIndex.get(site.parent)!;
      const parentDef = nextObjects[pIndex] as Dict;
      const groups = Array.isArray(parentDef.fieldGroups) ? parentDef.fieldGroups : [];
      if (groupNames(groups, site.child, site.field)) continue;
      const key = freeGroupKey(groups, namesFor(site.parent), site.child, site.field);
      const entry = `${site.child}.${site.field}`;
      const at = insertionIndex(groups);
      const extensions = extensionsOf(next, site.parent);
      const nextGroups = [...groups.slice(0, at), { key, label: site.childLabel, relatedList: entry }, ...groups.slice(at)];
      // Read as the conversion leaves the parent: the added group declares it.
      const ungrouped = hasUngroupedField(parentDef, nextGroups, extensions);
      // [#41714] On a parent that declared no groups, what its extensions
      // place in groups starts to apply.
      const placedNowApply = !placedGroupsApply(groups) && placesInGroups(extensions);
      nextObjects[pIndex] = { ...parentDef, fieldGroups: nextGroups };
      // The start log finds a value left behind by this text: `from` is the site it left, a colon and a space,
      // then the value (`warnLeftBehind`, `engine-package-registration.ts` in `@objectstack/objectql`).
      emit({
        from: `${site.ownerPath}.fields.${site.field}.relatedList: 'primary'`,
        to: `{ key: '${key}', relatedList: '${entry}' } ${addedGroupEffects(site.parent, ungrouped, placedNowApply)}`,
        path: `objects[${pIndex}].fieldGroups[${at}]`,
      });
    }
    next = { ...next, objects: nextObjects };
    return next;
  },
  fixture: {
    before: {
      objects: [
        {
          name: 'rlpr_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
          // Already places one child: its `'primary'` is only deleted.
          fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'rlpr_order_line' }],
        },
        {
          name: 'rlpr_order_line',
          label: 'Order Line',
          fields: {
            // `'primary'`, a group of the parent names it: deleted.
            order: { type: 'master_detail', reference: 'rlpr_order', relatedList: 'primary' },
            // `true`: deleted.
            quote: { type: 'lookup', reference: 'rlpr_quote', relatedList: true },
            // `false` rides through untouched.
            shipment: { type: 'lookup', reference: 'rlpr_order', relatedList: false },
            // Not a relationship: the parse refuses it there too, so deleted.
            note: { type: 'text', label: 'Note', relatedList: true },
          },
        },
        {
          name: 'rlpr_quote',
          label: 'Quote',
          // A field may name a group key no group declares: the added group
          // does not take it.
          fields: { name: { type: 'text', label: 'Name', group: 'rlpr_payment' } },
          // The added group goes before the trailing collapsed groups.
          fieldGroups: [{ key: 'more', label: 'More', collapse: 'collapsed' }],
        },
        {
          name: 'rlpr_payment',
          label: 'Payment',
          pluralLabel: 'Payments',
          fields: {
            // `'primary'` with no group naming it: deleted, and a group naming
            // it, titled by the list's own title, is added to the parent.
            quote: { type: 'lookup', reference: 'rlpr_quote', relatedList: 'primary', relatedListTitle: 'Quote payments' },
          },
        },
      ],
    },
    after: {
      objects: [
        {
          name: 'rlpr_order',
          label: 'Order',
          fields: { name: { type: 'text', label: 'Name' } },
          fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'rlpr_order_line' }],
        },
        {
          name: 'rlpr_order_line',
          label: 'Order Line',
          fields: {
            order: { type: 'master_detail', reference: 'rlpr_order' },
            quote: { type: 'lookup', reference: 'rlpr_quote' },
            shipment: { type: 'lookup', reference: 'rlpr_order', relatedList: false },
            note: { type: 'text', label: 'Note' },
          },
        },
        {
          name: 'rlpr_quote',
          label: 'Quote',
          fields: { name: { type: 'text', label: 'Name', group: 'rlpr_payment' } },
          fieldGroups: [
            { key: 'rlpr_payment_quote', label: 'Quote payments', relatedList: 'rlpr_payment.quote' },
            { key: 'more', label: 'More', collapse: 'collapsed' },
          ],
        },
        {
          name: 'rlpr_payment',
          label: 'Payment',
          pluralLabel: 'Payments',
          fields: {
            quote: { type: 'lookup', reference: 'rlpr_quote', relatedListTitle: 'Quote payments' },
          },
        },
      ],
    },
    // Five notices: the grouped `'primary'`, the `true`, the text field's
    // `true`, the ungrouped `'primary'`, and the group added for it. `false`
    // emits none.
    expectedNotices: 5,
  },
};

export { fieldRelatedListPlacementRemoved };
