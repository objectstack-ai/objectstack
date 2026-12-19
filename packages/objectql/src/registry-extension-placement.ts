// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35901, epic #35896] Where an object extension's own items go: the one
 * application of `ObjectExtensionSchema.place`, run by the registry fold
 * (`foldExtendersOntoDefinition`) after every contributor's fields are merged,
 * so the record page, the forms and Studio read one arrangement.
 *
 * Three passes, in this order, each over the extensions in ascending
 * `priority` and then package id (so two packages at one anchor come out in
 * the same order on every build):
 *
 *  1. groups — a field group the extension adds, spliced into the object's
 *     `fieldGroups` after / before one of its groups, or last;
 *  2. fields — a field the extension adds, spliced into a group's member list
 *     after / before a member, or last in the group. A group that lists no
 *     `fields` gets its current members (the fields whose `group` names it,
 *     in declaration order) written out on the served copy first, so its own
 *     order does not move; the placed field's `group` is set to the group;
 *  3. lists — a child list of the extension's package, spliced into the
 *     object's `relatedLists` after / before a tab, or at the end of the tabs
 *     (before a trailing approvals / activity-stream tab; right before `'*'`
 *     where the list holds that entry, #41411, so it stands first among the
 *     remaining lists). Where the object already names the list by the
 *     same name, its entry keeps its position and its own `label` /
 *     `columns`, and takes the placement's for a key it leaves out (#41412);
 *     an entry that only covers it (the bare child for `child.field`, or a
 *     relationship of the child for the bare child) keeps its position and
 *     display, the placement's `label` / `columns` not applied, named.
 *
 * Several items at one anchor keep reading order: after an anchor they follow
 * it lowest priority first; before an anchor they precede it lowest priority
 * first. An anchor another placement brings is found whatever order the two
 * are written or registered in (each pass places in rounds); an anchor nobody
 * brings puts the item at the end and is named. An item the object (or the base the fold starts from) already
 * arranges keeps that position, silently: the owner's position wins, and a
 * body that already carries the placements re-folds to itself.
 *
 * Where the object declares no `relatedLists`, a list placement applies
 * nothing, its `label` / `columns` included (#41412, zone answer D on the
 * claim amendment): the reader has no carriage for a title or columns without
 * a position, and layout is declared on the parent. The note names the
 * remedy, the parent's own `relatedLists` (`['*']` keeps every other list in
 * the automatic order).
 *
 * Nothing here drops an item from the object: a placement that does not apply
 * leaves the item where the merge put it (the field among the fields, the
 * list in the automatic tab order) and is named once.
 *
 * An extension places only its own items, judged here as well as at parse and
 * at `defineStack` (a manifest's body reaches the registry unparsed): a field
 * it does not add is not moved, a group's `fields` keep only the fields it
 * adds, and a list placement, or a group whose `relatedList` names a list, is
 * skipped when the list's child object is registered to another package (or
 * to none), except a list placement's `child.field` where this package's own
 * extension of the child adds that field (#41412). Each is named once; an
 * unregistered child is no verdict.
 */

import { isRelatedListsRemainder, readFieldGroupMembership, relatedListEntryName } from '@objectstack/spec/data';
import type { ServiceObject } from '@objectstack/spec/data';
import type { ObjectContributor } from './registry-top-level.js';

/**
 * [#35901, Sales ruling 7073014077 on F1 / F2] The ONE switch for what
 * placement arranges. `true`: list placements apply only where the extended
 * object declares a non-empty `relatedLists`, and group and field placements
 * only where it declares a non-empty `fieldGroups`; elsewhere its automatic
 * arrangement stays, and each placement is named as not applied. Read only by
 * {@link arrangementDeclared}.
 */
export const PLACEMENT_ARRANGES_DECLARED_ONLY = true;

/** The record-page tabs a trailing run of which an end-placed list goes before. */
const TRAILING_BUILTIN_TABS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_activity']);

/** One extension's placements, as the fold hands them over. */
export interface PlacementContributor {
  readonly packageId: string | undefined;
  readonly priority: number;
  /** The extension's `place` entries, as registered (un-parsed tolerant read). */
  readonly place: readonly unknown[];
  /**
   * The fields this extension adds and owns: keys of its own `fields` that
   * neither the owner nor an extension folded earlier declares.
   */
  readonly ownFields: ReadonlySet<string>;
}

/** What the fold knows beyond the object itself. */
export interface PlacementContext {
  /** The extended object's name, for the notes. */
  readonly objectName: string;
  /** The group keys the extended object's OWNER declares (the packaged body, not a tenant base). */
  readonly ownerGroupKeys: ReadonlySet<string>;
  /**
   * The package that owns a registered child object: a package id, `null`
   * when it is registered with no package, `undefined` when it is not
   * registered (yet). Only a registered child owned by ANOTHER package skips a
   * list placement; an absent one is never a verdict, since its package may
   * register it later in the same boot.
   */
  readonly childPackageOf: (childObject: string) => string | null | undefined;
  /**
   * [#41412] The package whose `extend` contribution ADDS `field` to a
   * registered `childObject` (the child's owner does not declare it; of two
   * extensions declaring it, the one folded first) as a `lookup` /
   * `master_detail` whose `reference` is `parentObject`: a package id, `null`
   * for an extension registered with no package, `undefined` when no
   * extension adds it, or the field it adds is no such lookup. A list
   * placement's `child.field` on a child another package owns is this
   * package's list when this answers its own package, as `defineStack` judges.
   */
  readonly lookupPackageOf: (childObject: string, field: string, parentObject: string) => string | null | undefined;
}

/** One placement that did not apply as written, named once by the fold. */
export interface ExtensionPlacementNote {
  /** Dedup key: object, package, entry. */
  readonly key: string;
  readonly packageId: string | undefined;
  readonly message: string;
}

type AnyRecord = Record<string, unknown>;

/** One ordered item a pass splices into: its name, and the anchor that placed it there. */
interface Slot<T> {
  readonly name: string;
  readonly value: T;
  readonly placedAfter?: string;
}

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * [#35901] Does the extended object declare the arrangement a placement of
 * `kind` arranges? The arm switch {@link PLACEMENT_ARRANGES_DECLARED_ONLY}
 * is read here and nowhere else.
 */
export function arrangementDeclared(kind: 'lists' | 'groups', object: unknown): boolean {
  if (!PLACEMENT_ARRANGES_DECLARED_ONLY) return true;
  const value = isRecord(object) ? object[kind === 'lists' ? 'relatedLists' : 'fieldGroups'] : undefined;
  return Array.isArray(value) && value.length > 0;
}

/**
 * Splice `slot` into `slots` after / before its anchor, or at `endIndex()`
 * when it names none. Returns false when it names an anchor `slots` does not
 * hold (the item then goes to the end).
 */
function splice<T>(slots: Slot<T>[], name: string, value: T, after: string | undefined, before: string | undefined, endIndex: () => number): boolean {
  if (after !== undefined) {
    const at = slots.findIndex((slot) => slot.name === after);
    if (at !== -1) {
      let index = at + 1;
      while (index < slots.length && slots[index].placedAfter === after) index += 1;
      slots.splice(index, 0, { name, value, placedAfter: after });
      return true;
    }
  } else if (before !== undefined) {
    const at = slots.findIndex((slot) => slot.name === before);
    if (at !== -1) {
      slots.splice(at, 0, { name, value });
      return true;
    }
  }
  slots.splice(endIndex(), 0, { name, value });
  return after === undefined && before === undefined;
}

/** One splice a pass queues: where it goes, and what to do once it is placed. */
interface PlacementJob<T> {
  readonly slots: Slot<T>[];
  readonly name: string;
  readonly value: T;
  readonly after: string | undefined;
  readonly before: string | undefined;
  readonly endIndex: () => number;
  /** Called once, with whether the anchor it names was found. */
  readonly placed: (anchored: boolean) => void;
}

/**
 * [#35901] Run a pass's splices so that an anchor another placement brings
 * is found whatever order the two are written or registered in (`os validate`
 * accepts such an anchor, so the merge must too). Rounds in placement order:
 * each round places every job whose anchor is present (or that names none);
 * a job whose anchor is absent waits for the next round. When a round places
 * nothing, the jobs still waiting name an anchor nobody brings, and go to the
 * end in placement order.
 */
function placeInRounds<T>(jobs: readonly PlacementJob<T>[]): void {
  const holds = (job: PlacementJob<T>): boolean => {
    const anchor = job.after ?? job.before;
    return anchor === undefined || job.slots.some((slot) => slot.name === anchor);
  };
  let waiting = [...jobs];
  let progressed = true;
  while (waiting.length > 0 && progressed) {
    progressed = false;
    const next: PlacementJob<T>[] = [];
    for (const job of waiting) {
      if (!holds(job)) {
        next.push(job);
        continue;
      }
      job.placed(splice(job.slots, job.name, job.value, job.after, job.before, job.endIndex));
      progressed = true;
    }
    waiting = next;
  }
  for (const job of waiting) job.placed(splice(job.slots, job.name, job.value, job.after, job.before, job.endIndex));
}

/** The extensions in placement order: ascending priority, then package id. */
function inPlacementOrder(extensions: readonly PlacementContributor[]): PlacementContributor[] {
  return extensions
    .map((extension, index) => ({ extension, index }))
    .sort((a, b) => {
      if (a.extension.priority !== b.extension.priority) return a.extension.priority - b.extension.priority;
      const pa = a.extension.packageId ?? '';
      const pb = b.extension.packageId ?? '';
      if (pa !== pb) return pa < pb ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ extension }) => extension);
}

function anchorOf(entry: AnyRecord): { after?: string; before?: string } {
  return { after: stringOrUndefined(entry.after), before: stringOrUndefined(entry.before) };
}

function anchorText(after: string | undefined, before: string | undefined): string {
  return after !== undefined ? `after '${after}'` : `before '${before}'`;
}

/** The child object a list name (`child` or `child.field`) names. */
function childOf(list: string): string {
  const dot = list.indexOf('.');
  return dot === -1 ? list : list.slice(0, dot);
}

/**
 * Does the running tab list already arrange `list`? An entry of the same
 * name, a bare child entry covering every list of that child, or (for a bare
 * child placement) an entry naming one of that child's relationships.
 */
function tabsArrange(names: readonly string[], list: string): boolean {
  const child = childOf(list);
  const bare = list === child;
  return names.some((name) => name === list || name === child || (bare && childOf(name) === child));
}

/**
 * [#41412] A `relatedLists` entry the object writes, with a placement's
 * `label` / `columns` for the keys it leaves out: the entry's own win. The
 * entry by reference when it takes nothing (it writes both, or the placement
 * carries neither); a bare name becomes `{ list, … }`.
 */
function withPlacedDisplay(entry: unknown, label: string | undefined, columns: readonly unknown[] | undefined): unknown {
  if (label === undefined && columns === undefined) return entry;
  const own: AnyRecord = typeof entry === 'string' ? { list: entry } : isRecord(entry) ? entry : {};
  if (typeof own.list !== 'string') return entry;
  const takeLabel = label !== undefined && own.label === undefined;
  const takeColumns = columns !== undefined && own.columns === undefined;
  if (!takeLabel && !takeColumns) return entry;
  return {
    ...own,
    ...(takeLabel ? { label } : {}),
    ...(takeColumns ? { columns: [...columns!] } : {}),
  };
}

/**
 * [#35901] The `extend` contributors that carry placements, in the fold's
 * hands: each one's `place` and the fields it OWNS. A field is owned by where
 * it comes from, never by its presence in a body: the owner's fields
 * (`ownerFields`) are the owner's, and a field two extensions declare is the
 * one folded first's (contributors arrive in fold order). An extension that
 * redeclares such a field (ADR-0146 D10 admits a display-only redeclaration)
 * does not own it, so it cannot place it.
 */
export function placementContributorsOf(
  contributors: readonly ObjectContributor[],
  ownerFields: ReadonlySet<string> | undefined,
): PlacementContributor[] {
  const out: PlacementContributor[] = [];
  const claimed = new Set<string>(ownerFields ?? []);
  for (const contributor of contributors) {
    if (contributor.ownership !== 'extend') continue;
    const body = contributor.definition as unknown as AnyRecord;
    const declared = isRecord(body.fields) ? Object.keys(body.fields) : [];
    const ownFields = new Set(declared.filter((name) => !claimed.has(name)));
    for (const name of declared) claimed.add(name);
    if (!Array.isArray(body.place) || body.place.length === 0) continue;
    out.push({ packageId: contributor.packageId, priority: contributor.priority, place: body.place, ownFields });
  }
  return out;
}

/**
 * [#41412] Who adds `field` to an object, read off its contributors in fold
 * order (the registry's priority-sorted list): `undefined` when its owner
 * declares the field or no extension does, else the package of the first
 * `extend` contribution declaring it (`null` for one with no package), the
 * same ownership {@link placementContributorsOf} gives a field. With
 * `reference`, also `undefined` unless that contribution's field is a
 * `lookup` / `master_detail` whose `reference` is it (`defineStack`'s test).
 *
 * [#41664] `withheld` names the `extend` contributions the child's served fold
 * leaves out (a disabled package's): they add no field the child serves, so
 * they are skipped, and the field is the first KEPT extension's, as the fold
 * that serves the child gives it.
 */
export function fieldAdderOf(
  contributors: readonly ObjectContributor[] | undefined,
  field: string,
  reference?: string,
  withheld?: (contributor: ObjectContributor) => boolean,
): string | null | undefined {
  if (contributors === undefined) return undefined;
  const declared = (contributor: ObjectContributor): unknown => {
    const fields = (contributor.definition as unknown as AnyRecord).fields;
    return isRecord(fields) && Object.prototype.hasOwnProperty.call(fields, field) ? fields[field] : undefined;
  };
  if (contributors.some((contributor) => contributor.ownership === 'own' && declared(contributor) !== undefined)) return undefined;
  const adder = contributors.find((contributor) => contributor.ownership === 'extend' && declared(contributor) !== undefined
    && withheld?.(contributor) !== true);
  if (adder === undefined) return undefined;
  if (reference !== undefined) {
    const def = declared(adder);
    if (!isRecord(def) || (def.type !== 'lookup' && def.type !== 'master_detail') || def.reference !== reference) return undefined;
  }
  return adder.packageId ?? null;
}

/** The group keys an object body declares in `fieldGroups` (none for `undefined`). */
export function fieldGroupKeysOf(object: unknown): ReadonlySet<string> {
  const groups = isRecord(object) ? object.fieldGroups : undefined;
  const keys = new Set<string>();
  if (Array.isArray(groups)) {
    for (const group of groups) {
      const key = isRecord(group) ? stringOrUndefined(group.key) : undefined;
      if (key !== undefined) keys.add(key);
    }
  }
  return keys;
}

/**
 * [#35901] Apply every extension's `place` to `object` (the fold's merged
 * body). Returns the object to serve (by reference when nothing applies) and
 * the notes to name. Pure: the caller names the notes, once.
 */
export function applyExtensionPlacements(
  object: ServiceObject,
  extensions: readonly PlacementContributor[],
  context: PlacementContext,
): { object: ServiceObject; notes: ExtensionPlacementNote[] } {
  const notes: ExtensionPlacementNote[] = [];
  const placing = inPlacementOrder(extensions.filter((extension) => extension.place.length > 0));
  if (placing.length === 0) return { object, notes };

  const objectName = context.objectName;
  const from = (packageId: string | undefined): string => (packageId ? ` from package "${packageId}"` : '');
  const note = (extension: PlacementContributor, entry: number, subject: string, message: string): void => {
    const text = `[Registry] An extension of object "${objectName}"${from(extension.packageId)} ${message}`;
    notes.push({ key: `${entry}|${subject}|${text}`, packageId: extension.packageId, message: text });
  };

  const groupsDeclared = arrangementDeclared('groups', object);
  const listsDeclared = arrangementDeclared('lists', object);
  const record = object as unknown as AnyRecord;
  let fields = isRecord(record.fields) ? record.fields : {};
  let fieldsChanged = false;

  // ── 1. groups ───────────────────────────────────────────────────────────
  const groupSlots: Slot<unknown>[] = (Array.isArray(record.fieldGroups) ? record.fieldGroups : [])
    .map((group) => ({ name: isRecord(group) ? stringOrUndefined(group.key) ?? '' : '', value: group }));
  const groupAddedBy = new Map<string, string | undefined>();
  let groupsChanged = false;
  const groupJobs: PlacementJob<unknown>[] = [];
  for (const extension of placing) {
    extension.place.forEach((entry, index) => {
      if (!isRecord(entry) || !isRecord(entry.group)) return;
      const key = stringOrUndefined(entry.group.key);
      if (key === undefined) return;
      const { after, before } = anchorOf(entry);
      // A group that places a body table moves that list into the field area
      // (and, on a declared tab list that does not name it, off the tabs), so
      // it is judged as a list placement is: skipped on a positive verdict
      // that the child is not this package's. An unregistered child is no
      // verdict: its package may register it later in the boot.
      const groupList = relatedListEntryName(entry.group.relatedList);
      if (groupList !== undefined) {
        const owner = context.childPackageOf(childOf(groupList));
        if (owner !== undefined && (owner ?? undefined) !== extension.packageId) {
          note(extension, index, `group:${key}`,
            `adds field group '${key}' (place[${index}]) placing list '${groupList}', whose object ` +
            `'${childOf(groupList)}' is ${owner === null ? 'registered with no package' : `package "${owner}"'s`}, ` +
            'not a child object this package defines, so the group is not added: the lists of the extended ' +
            'object and of other packages are arranged by their owners.');
          return;
        }
      }
      if (!groupsDeclared) {
        note(extension, index, `group:${key}`,
          `places field group '${key}' (place[${index}]), which is not applied: "${objectName}" declares no ` +
          '`fieldGroups`, so its fields show ungrouped, in declaration order, and the fields this group lists ' +
          'show among them. It applies once the object declares `fieldGroups`.');
        return;
      }
      if (context.ownerGroupKeys.has(key)) {
        note(extension, index, `group:${key}`,
          `adds field group '${key}' (place[${index}]), which is a group "${objectName}" declares itself, so ` +
          'the group is not added. An extension adds groups of its own: give it a key of its own, or place ' +
          `its fields into the object's '${key}' with { field, group: '${key}' }.`);
        return;
      }
      if (groupAddedBy.has(key)) {
        const other = groupAddedBy.get(key);
        note(extension, index, `group:${key}`,
          `adds field group '${key}' (place[${index}]), which package "${other ?? '(none)'}" already adds to ` +
          'this object, so the group is not added again. Give it a key of its own.');
        return;
      }
      // A base that already carries the key (a body that carries these
      // placements, or a tenant base) keeps its own position.
      if (groupSlots.some((slot) => slot.name === key)) return;
      // The parse refuses a group listing a field the extension does not add;
      // a manifest's body reaches the registry unparsed, so the merge drops
      // such a name from the group too, and its owner keeps arranging it.
      const placed: AnyRecord = { ...entry.group };
      if (Array.isArray(entry.group.fields)) {
        const listed = entry.group.fields;
        const own = listed.filter((name): name is string => typeof name === 'string' && extension.ownFields.has(name));
        const foreign = listed.filter((name): name is string => typeof name === 'string' && !extension.ownFields.has(name));
        if (own.length !== listed.length) placed.fields = own;
        if (foreign.length > 0) {
          note(extension, index, `group:${key}:fields`,
            `adds field group '${key}' (place[${index}]) listing ${foreign.map((name) => `\`${name}\``).join(', ')}, ` +
            'which this extension does not add, so the group does not take them: a field of the extended object, ' +
            'or of another package\'s extension, is arranged by its owner.');
        }
      }
      groupAddedBy.set(key, extension.packageId);
      groupJobs.push({
        slots: groupSlots, name: key, value: placed, after, before, endIndex: () => groupSlots.length,
        placed: (anchored) => {
          groupsChanged = true;
          if (anchored) return;
          note(extension, index, `group:${key}`,
            `places field group '${key}' ${anchorText(after, before)} (place[${index}]), but "${objectName}" has ` +
            'no such group, so it is placed after the last group.');
        },
      });
    });
  }
  placeInRounds(groupJobs);

  // ── 2. fields ───────────────────────────────────────────────────────────
  // Members of each group the pass touches, read once from the running
  // groups (so a group's `fields`, then the fields whose `group` names it).
  const memberSlots = new Map<string, Slot<string>[]>();
  const groupsNow = (): AnyRecord[] => groupSlots.map((slot) => slot.value).filter(isRecord);
  const listedSomewhere = (field: string): boolean =>
    groupsNow().some((group) => Array.isArray(group.fields) && group.fields.includes(field));
  const fieldJobs: PlacementJob<string>[] = [];
  for (const extension of placing) {
    extension.place.forEach((entry, index) => {
      if (!isRecord(entry) || typeof entry.field !== 'string') return;
      const field = entry.field;
      const key = stringOrUndefined(entry.group);
      if (key === undefined) return;
      const { after, before } = anchorOf(entry);
      if (!extension.ownFields.has(field)) {
        note(extension, index, `field:${field}`,
          `places field \`${field}\` (place[${index}]), which is not a field this extension adds, so it is not ` +
          'moved: a field of the extended object, or of another package\'s extension, is arranged by its owner, ' +
          'also when this extension redeclares it.');
        return;
      }
      if (!isRecord(fields[field])) return;
      if (!groupsDeclared) {
        note(extension, index, `field:${field}`,
          `places field \`${field}\` in group '${key}'${after !== undefined || before !== undefined ? ` ${anchorText(after, before)}` : ''} ` +
          `(place[${index}]), which is not applied: "${objectName}" declares no \`fieldGroups\`, so the field ` +
          'shows among its fields in declaration order, after the object\'s own. It applies once the object ' +
          'declares `fieldGroups`.');
        return;
      }
      const group = groupsNow().find((candidate) => candidate.key === key);
      if (group === undefined) {
        note(extension, index, `field:${field}`,
          `places field \`${field}\` in group '${key}' (place[${index}]), but "${objectName}" has no such group, ` +
          'so the field shows among the ungrouped fields.');
        return;
      }
      if (typeof group.relatedList === 'string' || isRecord(group.relatedList)) {
        note(extension, index, `field:${field}`,
          `places field \`${field}\` in group '${key}' (place[${index}]), which places a related list and holds ` +
          'no fields, so the field shows among the ungrouped fields.');
        return;
      }
      // The object (or the base the fold starts from) already lists it: its position wins.
      if (listedSomewhere(field)) return;
      let slots = memberSlots.get(key);
      if (slots === undefined) {
        const membership = readFieldGroupMembership({ fields, fieldGroups: groupsNow() });
        slots = (membership.members.get(key) ?? []).map((name) => ({ name, value: name }));
        memberSlots.set(key, slots);
      }
      const at = slots.findIndex((slot) => slot.name === field);
      if (at !== -1) slots.splice(at, 1);
      const memberList = slots;
      fieldJobs.push({
        slots: memberList, name: field, value: field, after, before, endIndex: () => memberList.length,
        placed: (anchored) => {
          if (anchored) return;
          note(extension, index, `field:${field}`,
            `places field \`${field}\` ${anchorText(after, before)} in group '${key}' (place[${index}]), but that ` +
            'group has no such member, so the field is placed last in the group.');
        },
      });
      if (fields[field] && (fields[field] as AnyRecord).group !== key) {
        fields = { ...fields, [field]: { ...(fields[field] as AnyRecord), group: key } };
        fieldsChanged = true;
      }
    });
  }
  placeInRounds(fieldJobs);
  if (memberSlots.size > 0) {
    for (let index = 0; index < groupSlots.length; index += 1) {
      const slot = groupSlots[index];
      const members = memberSlots.get(slot.name);
      if (members === undefined || !isRecord(slot.value)) continue;
      groupSlots[index] = { ...slot, value: { ...slot.value, fields: members.map((member) => member.name) } };
    }
    groupsChanged = true;
  }

  // ── 3. lists ────────────────────────────────────────────────────────────
  const tabSlots: Slot<unknown>[] = (Array.isArray(record.relatedLists) ? record.relatedLists : [])
    .map((entry) => ({ name: relatedListEntryName(entry) ?? '', value: entry }));
  // [#41411] Where the object's list holds `'*'` (the remaining lists, in
  // default order), the end of the tabs is that entry: a list placed there
  // stands first among the remaining lists, as the reader draws an unplaced
  // one at `'*'`.
  const tabsEnd = (): number => {
    const remainder = tabSlots.findIndex((slot) => isRelatedListsRemainder(slot.value));
    if (remainder !== -1) return remainder;
    let end = tabSlots.length;
    while (end > 0 && TRAILING_BUILTIN_TABS.has(tabSlots[end - 1].name)) end -= 1;
    return end;
  };
  let tabsChanged = false;
  // [#41412] `child.field` where this extension's package adds `field` to the
  // child as a lookup / master_detail to this object (defineStack's test).
  const addsLookup = (extension: PlacementContributor, list: string): boolean => {
    const dot = list.indexOf('.');
    if (dot === -1) return false;
    const adder = context.lookupPackageOf(list.slice(0, dot), list.slice(dot + 1), objectName);
    return adder !== undefined && (adder ?? undefined) === extension.packageId;
  };
  const listJobs: PlacementJob<unknown>[] = [];
  for (const extension of placing) {
    extension.place.forEach((entry, index) => {
      if (!isRecord(entry) || typeof entry.list !== 'string') return;
      const list = entry.list;
      const { after, before } = anchorOf(entry);
      const label = stringOrUndefined(entry.label);
      const columns = Array.isArray(entry.columns) && entry.columns.length > 0 ? entry.columns : undefined;
      const owner = context.childPackageOf(childOf(list));
      if (owner !== undefined && (owner ?? undefined) !== extension.packageId && !addsLookup(extension, list)) {
        note(extension, index, `list:${list}`,
          `places list '${list}' (place[${index}]), whose object '${childOf(list)}' is ` +
          `${owner === null ? 'registered with no package' : `package "${owner}"'s`}, not a child object this ` +
          'package defines, so it is not placed: the lists of the extended object and of other packages are ' +
          'arranged by their owners.');
        return;
      }
      if (!listsDeclared) {
        note(extension, index, `list:${list}`,
          `places list '${list}' (place[${index}]), which is not applied: "${objectName}" declares no ` +
          '`relatedLists`, so its tabs keep the automatic order and the list shows there' +
          (label !== undefined || columns !== undefined ? ', and this entry\'s `label` / `columns` are not applied either' : '') +
          `. It applies${label !== undefined || columns !== undefined ? ', with them,' : ''} once "${objectName}" declares ` +
          '`relatedLists`: `[\'*\']` keeps every other list in the automatic order and places this one first among them.');
        return;
      }
      // [#41412] The object names the list itself, by the same name: its
      // entry keeps its position and its own label / columns, and takes this
      // placement's for a key it leaves out.
      const named = tabSlots.findIndex((slot) => slot.name === list);
      if (named !== -1) {
        const filled = withPlacedDisplay(tabSlots[named].value, label, columns);
        if (filled !== tabSlots[named].value) {
          tabSlots[named] = { ...tabSlots[named], value: filled };
          tabsChanged = true;
        }
        return;
      }
      // An entry that only covers it (the bare child for `child.field`, or a
      // relationship of the child for the bare child) is the owner's: its
      // position and display stand, and this entry's label / columns, which
      // would draw other lists too or only part of this one, are not applied.
      const covering = tabSlots.filter((slot) => tabsArrange([slot.name], list)).map((slot) => `'${slot.name}'`);
      if (covering.length > 0) {
        if (label !== undefined || columns !== undefined) {
          note(extension, index, `list:${list}`,
            `places list '${list}' (place[${index}]), which keeps the position "${objectName}" gives it: its ` +
            `\`relatedLists\` names it as ${covering.join(', ')}, so this entry's \`label\` / \`columns\` are not applied.`);
        }
        return;
      }
      const value = label !== undefined || columns !== undefined
        ? { list, ...(label !== undefined ? { label } : {}), ...(columns !== undefined ? { columns: [...columns] } : {}) }
        : list;
      listJobs.push({
        slots: tabSlots, name: list, value, after, before, endIndex: tabsEnd,
        placed: (anchored) => {
          tabsChanged = true;
          // Before a trailing built-in tab the object leaves unlisted is the
          // end of the tabs anyway (the approvals and the stream follow every
          // listed tab), so that miss is the position asked for and is not named.
          if (anchored || (before !== undefined && TRAILING_BUILTIN_TABS.has(before))) return;
          note(extension, index, `list:${list}`,
            `places list '${list}' ${anchorText(after, before)} (place[${index}]), but "${objectName}" has no such ` +
            'tab in its `relatedLists`, so the list is placed at the end of the tabs' +
            (tabSlots.some((slot) => isRelatedListsRemainder(slot.value)) ? ', first among the remaining lists (`\'*\'`).' : '.'));
        },
      });
    });
  }
  placeInRounds(listJobs);

  if (!groupsChanged && !tabsChanged && !fieldsChanged) return { object, notes };
  const out = { ...record } as AnyRecord;
  if (groupsChanged) out.fieldGroups = groupSlots.map((slot) => slot.value);
  if (tabsChanged) out.relatedLists = tabSlots.map((slot) => slot.value);
  if (fieldsChanged) out.fields = fields;
  return { object: out as unknown as ServiceObject, notes };
}
