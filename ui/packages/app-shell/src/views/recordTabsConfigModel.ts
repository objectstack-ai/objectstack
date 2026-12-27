// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record page's tab configuration (objectstack#36499): what an
 * administrator arranges in place from the record's 「…」 → 「Configure tabs」,
 * as a pure model — which tabs the editor offers, the draft it edits, and the
 * object's `relatedLists` a save writes from it.
 *
 * ## What a tab is here
 *
 * The record page's tabs after the overview are its related lists, then
 * 附件, 审批 and 动态 (`buildDefaultTabs`, `RecordPageColumns`). The editor
 * offers:
 *
 *  - every related list that is, or can be, a tab of the page: a side list,
 *    and a body table a field group makes one (`keepsTab`), each by its
 *    relationship id `child.field` — the id the reader's own arrangement and
 *    the page's `?related=` use. A list whose FK says `relatedList: false`,
 *    and a child the API does not serve are
 *    no tab of the page whatever `relatedLists` says, so they are not offered;
 *  - the built-in tabs, each at the place the page draws it: the attachments
 *    tab where the object enables files, shown or hidden; 审批 and 动态,
 *    which an object's own `relatedLists` cannot hide (leaving one out never
 *    hides it). Each moves among the related tabs as a related tab does: the
 *    page draws a built-in where the list names it, and an unlisted one after
 *    every listed tab, 动态 last (objectstack#41320, objectstack#41333).
 *
 * A list another package brings (objectstack#35901) is placed by that package
 * and is not hidden by this object's list, so it is shown fixed, with its
 * source, as the design mode's menu shows another package's entry.
 *
 * A body table a field tab draws (objectstack#41468): where the object's
 * `fieldTabs` names a field group that places a child (`fieldGroups[].relatedList`),
 * the record page draws that child's table in the field tab and no tab of
 * the child's own (objectstack#41075), so the editor does not offer one. The
 * page's own synthesis decides which lists that is ({@link inFieldTabIds}).
 *
 * A record pointer's list (objectstack#40888: `sys_task.record_id`,
 * `sys_note.record_id`, any child whose `text` field declares `referenceVia`)
 * is a tab only where an entry names it, never by default. The editor offers
 * every one (objectstack#41201): shown where an entry names it, at its place,
 * else hidden, so restoring it names it and hiding it leaves it out.
 *
 * ## What is written (ADR-0146 D10 note: an object's own list hides by leaving out)
 *
 * The object's own `relatedLists` is its tab list: the lists it names are the
 * tabs, in its order; a side list of the object's own package it does not
 * name is no tab; the attachments tab shows only when named. So a save writes
 * every shown tab the editor arranges, in its order, and leaves a hidden one
 * out; a built-in tab is written by its name where it is placed, so the page
 * draws it there. An entry the editor does not arrange — one naming a list
 * the editor does not offer (another package's, a child this reader may not
 * read) — is kept, after the entry it followed ({@link recordTabsEntries}). An entry's own `columns` are kept; its `label`
 * is the tab's name the editor holds.
 *
 * Written over the object as STORED (the layered read), never as served:
 * see `recordTabsConfigSave.ts`.
 *
 * @module
 */

import {
  RECORD_PAGE_BUILTIN_TABS,
  isPointerRelatedListChild,
  isRecordPageBuiltinTab,
  isRecordPointerRelationship,
  isRelatedListsRemainder,
  relatedListEntryName,
  relatedListsRemainderIndex,
  RELATED_LISTS_REMAINDER,
  type RelatedListEntryInput,
} from '@objectstack/spec/data';
import { buildDefaultTabs } from '@object-ui/plugin-detail';
import { deriveRelatedLists, relatedListEntryNames, type DerivedRelatedList } from '../utils/deriveRelatedLists.js';
import { entryDetails, entryWithDetails, relationshipEntry } from './studio-design/relatedListVocabulary.js';

/** A related tab's id: its relationship, `child.field`. */
export type RecordTabId = string;

/** The record page's attachments tab, by the built-in name an entry gives it. */
export const RECORD_TABS_ATTACHMENTS = 'sys_attachment';

/** One related tab the editor offers. */
export interface RecordTabCandidate {
  readonly id: RecordTabId;
  readonly list: DerivedRelatedList;
  /** The package that brings this list, when it is another package than the object's: fixed here. */
  readonly fromPackage?: string;
}

/** What the editor offers for one object. */
export interface RecordTabsCatalog {
  /** Every related tab the editor offers, in the derived order (no declared list read), record pointers' last. */
  readonly candidates: readonly RecordTabCandidate[];
  /** Every inbound relationship, for an entry's spelling (`relationshipEntry`). */
  readonly relationships: readonly DerivedRelatedList[];
  /** The object enables files: the attachments tab exists. */
  readonly files: boolean;
}

/** The arrangement the editor holds. */
export interface RecordTabsDraft {
  /**
   * The shown tabs the editor arranges, in order: related tabs by id and the
   * built-in tabs by name (`sys_attachment`, `sys_approval_request`,
   * `sys_activity`). Another package's lists are not among them.
   */
  readonly order: readonly RecordTabId[];
  /** The hidden related tabs (the 「Hidden」 area), in the order they were hidden. */
  readonly hidden: readonly RecordTabId[];
  /** The attachments tab is hidden (meaningful only where the object enables files). */
  readonly attachmentsHidden: boolean;
  /** A related tab's own name (the entry's `label`), by id. A tab not here takes its derived name. */
  readonly labels: Readonly<Record<RecordTabId, string>>;
}

type RecordTabsObjectDef = Record<string, unknown> & { name?: string };

/** The id of a derived list. */
export function recordTabId(list: Pick<DerivedRelatedList, 'childObject' | 'referenceField'>): RecordTabId {
  return `${list.childObject}.${list.referenceField}`;
}

/** Can this list be a tab of the record page (see the module header)? */
function canBeTab(list: DerivedRelatedList): boolean {
  return !list.isHidden && (!list.isPrimary || list.keepsTab === true);
}

/** One tab of the record page's strip, as {@link recordPageTabItems} reads it. */
export interface RecordPageTabItem {
  /** `details`, `fields:<key>`, `related:<child>.<field>`, `attachments`, `approvals` or `timeline`. */
  readonly value: string;
  readonly children: ReadonlyArray<{ type?: string; properties?: Record<string, unknown> }>;
}

/**
 * The tabs the record page draws for `objectDef` with the derived `lists`, in
 * order: asked of the page's own tab synthesis (`buildDefaultTabs` in
 * `@object-ui/plugin-detail`), with the lists passed as `RecordDetailView`
 * passes them, the ones a field group places ahead of the others
 * (objectstack#44045), so no second reading of the strip lives here.
 * `approvals` asks for the approvals tab, which a record page draws once its
 * record has a request.
 */
export function recordPageTabItems(
  objectDef: RecordTabsObjectDef,
  lists: readonly DerivedRelatedList[],
  options: { approvals?: boolean; hideAttachments?: boolean; hideDiscussion?: boolean } = {},
): RecordPageTabItem[] {
  const related = placedListsFirst(lists, (list) => list.isPrimary).map((list) => ({
    objectName: list.childObject,
    relationshipField: list.referenceField,
    ...(list.isPrimary ? { isPrimary: true, isBody: true } : {}),
    ...(list.keepsTab ? { keepsTab: true } : {}),
    ...(list.byFieldOnly ? { byFieldOnly: true } : {}),
  }));
  const { approvals, ...hide } = options;
  const tabs = buildDefaultTabs(objectDef as never, { related, ...hide, ...(approvals ? { approvals: {} } : {}) }) as {
    properties?: { items?: Array<{ value?: unknown; children?: RecordPageTabItem['children'] }> };
  };
  return (tabs?.properties?.items ?? []).flatMap((item) =>
    typeof item.value === 'string' ? [{ value: item.value, children: item.children ?? [] }] : []);
}

/**
 * The record page's default order of related lists (`RecordDetailView`,
 * objectstack#27055): the lists a field group places, then the others, each
 * part in the order given.
 */
export function placedListsFirst<T>(lists: readonly T[], isPlaced: (list: T) => boolean): T[] {
  return [...lists.filter(isPlaced), ...lists.filter((list) => !isPlaced(list))];
}

/**
 * The ids of the lists among `lists` the record page draws in a field tab
 * (objectstack#41468): the page's tab synthesis places a body table a
 * `fieldTabs` group names in that field tab and draws no tab of its own for
 * it (objectstack#41075). Empty where the object declares no `fieldTabs`.
 */
function inFieldTabIds(objectDef: RecordTabsObjectDef, lists: readonly DerivedRelatedList[]): Set<RecordTabId> {
  const ids = new Set<RecordTabId>();
  if (!Array.isArray(objectDef.fieldTabs) || objectDef.fieldTabs.length === 0) return ids;
  for (const item of recordPageTabItems(objectDef, lists, { hideAttachments: true, hideDiscussion: true })) {
    if (!item.value.startsWith('fields:')) continue;
    for (const node of item.children) {
      if (node?.type !== 'record:related_list') continue;
      const { objectName, relationshipField } = node.properties ?? {};
      if (typeof objectName === 'string' && typeof relationshipField === 'string') ids.add(`${objectName}.${relationshipField}`);
    }
  }
  return ids;
}

/**
 * The entry naming each record pointer list (`child.field`) any of `objects`
 * gives a record page, as the derivation reads one (`isPointerRelatedListChild`,
 * `isRecordPointerRelationship`, a `referenceVia` naming another field the
 * child declares).
 */
function pointerListEntries(objects: readonly RecordTabsObjectDef[]): string[] {
  const entries: string[] = [];
  for (const child of objects) {
    if (typeof child?.name !== 'string' || !isPointerRelatedListChild(child.name)) continue;
    const fields = (child.fields ?? {}) as Record<string, { referenceVia?: unknown } | null | undefined>;
    for (const [field, def] of Object.entries(fields)) {
      if (!isRecordPointerRelationship(def as never)) continue;
      const via = (def as { referenceVia: string }).referenceVia;
      if (via !== field && Object.prototype.hasOwnProperty.call(fields, via)) entries.push(`${child.name}.${field}`);
    }
  }
  return entries;
}

/**
 * The catalog for `objectDef` (as served) among `objects`. The derivation is
 * the record page's own, asked with `includeHidden` over the object with no
 * declared list, so every list that could be a tab is in it, in the derived
 * order; `canRead` drops what the reader may not read, as the page does.
 * A record pointer's list, which the page derives only where an entry names
 * it (objectstack#40888), is asked of the object with an entry naming each
 * one, and follows the others (objectstack#41201).
 */
export function recordTabsCatalog(
  objectDef: RecordTabsObjectDef,
  objects: readonly RecordTabsObjectDef[],
  options: { canRead?: (objectName: string) => boolean } = {},
): RecordTabsCatalog {
  // The object with no declared list: every list that could be a tab is
  // derived (its field groups still decide which tables keep a tab).
  const { relatedLists: _declared, _relatedListsArrangement: _arrangement, ...undeclared } = objectDef;
  const derive = (def: RecordTabsObjectDef) =>
    deriveRelatedLists(def as never, objects as never[], {
      includeHidden: true,
      ...(options.canRead ? { canRead: options.canRead } : {}),
    });
  const pointerEntries = pointerListEntries(objects);
  const relationships = [
    ...derive(undeclared),
    ...(pointerEntries.length > 0
      ? derive({ ...undeclared, relatedLists: pointerEntries }).filter((list) => list.pointerVia !== undefined)
      : []),
  ];
  const inFieldTab = inFieldTabIds(undeclared, relationships.filter((list) => !list.isHidden));
  const candidates: RecordTabCandidate[] = [];
  for (const list of relationships) {
    if (!canBeTab(list) || inFieldTab.has(recordTabId(list))) continue;
    candidates.push({ id: recordTabId(list), list, ...(list.fromPackage ? { fromPackage: list.fromPackage } : {}) });
  }
  const enable = (objectDef.enable ?? {}) as { files?: unknown };
  return { candidates, relationships, files: enable.files === true };
}

/** The first declared entry naming `list`, or `undefined`. */
function namingEntry(entries: readonly unknown[], list: DerivedRelatedList): unknown {
  return entries.find((entry) => {
    const name = relatedListEntryName(entry);
    return name !== undefined && !isRecordPageBuiltinTab(name) && relatedListEntryNames(name, list);
  });
}

/**
 * The draft the editor opens on: what the page shows now. The shown related
 * tabs and their order are the page's own derivation of `objectDef`
 * (`deriveRelatedLists`, the record page's); the rest of the catalog is
 * hidden; a tab's name is the `label` of the entry naming it.
 */
export function initialRecordTabsDraft(
  objectDef: RecordTabsObjectDef,
  objects: readonly RecordTabsObjectDef[],
  catalog: RecordTabsCatalog,
  options: { canRead?: (objectName: string) => boolean } = {},
): RecordTabsDraft {
  // objectstack#44045 — in the page's order: a list a field group places first.
  const shown = placedListsFirst(deriveRelatedLists(objectDef as never, objects as never[], {
    ...(options.canRead ? { canRead: options.canRead } : {}),
  }), (list) => list.isPrimary);
  // Another package's list is placed by that package: drawn fixed after the
  // arranged tabs, never in the draft.
  const arranged = catalog.candidates.filter((c) => c.fromPackage === undefined);
  const offered = new Set(arranged.map((c) => c.id));
  const order: RecordTabId[] = [];
  for (const list of shown) {
    const id = recordTabId(list);
    // A body table with no tab now (a declared list leaves it out) is hidden.
    if (list.isPrimary && list.keepsTab !== true) continue;
    if (offered.has(id) && !order.includes(id)) order.push(id);
  }
  const hidden = arranged.map((c) => c.id).filter((id) => !order.includes(id));
  const declared = Array.isArray(objectDef.relatedLists) ? (objectDef.relatedLists as unknown[]) : [];
  const labels: Record<RecordTabId, string> = {};
  for (const candidate of arranged) {
    const { label } = entryDetails(namingEntry(declared, candidate.list));
    if (label?.trim()) labels[candidate.id] = label;
  }
  // objectstack#41411 — with `'*'` an unlisted attachments tab shows, as
  // with nothing declared.
  const attachmentsHidden =
    catalog.files && declared.length > 0 && relatedListsRemainderIndex(declared) === -1
    && !declared.some((entry) => relatedListEntryName(entry) === RECORD_TABS_ATTACHMENTS);
  const builtins = RECORD_PAGE_BUILTIN_TABS.filter(
    (name) => name !== RECORD_TABS_ATTACHMENTS || (catalog.files && !attachmentsHidden),
  );
  const listOf = new Map(arranged.map((c) => [c.id, c.list] as const));
  return { order: placeBuiltinTabs(order, builtins, declared, (id) => listOf.get(id)), hidden, attachmentsHidden, labels };
}

/**
 * The shown related tabs `related` (in the page's order) with the built-in
 * tabs `builtins` placed where the record page draws them under the object's
 * `declared` list: the synthesized strip's own ranking (`arrangeDeclaredTabs`
 * in `@object-ui/plugin-detail`), which `RecordPageColumns` draws as is
 * (objectstack#41320). Undeclared: the related tabs, then 附件, 审批, 动态.
 * Declared: each tab at the first entry naming it; an unlisted 审批 after
 * every listed tab and an unlisted 动态 last; a related tab no entry names
 * ahead of a trailing run of listed 审批 / 动态, or at `'*'` where the list
 * holds it (objectstack#41411), and then an unlisted 附件 after the listed
 * tabs.
 */
function placeBuiltinTabs(
  related: readonly RecordTabId[],
  builtins: readonly RecordTabId[],
  declared: readonly unknown[],
  listOf: (id: RecordTabId) => DerivedRelatedList | undefined,
): RecordTabId[] {
  if (declared.length === 0) return [...related, ...builtins];
  const names = declared.map((entry) => relatedListEntryName(entry));
  const unlisted = names.length;
  const remainder = relatedListsRemainderIndex(declared);
  let tail = names.length;
  while (tail > 0 && (names[tail - 1] === 'sys_approval_request' || names[tail - 1] === 'sys_activity')) tail -= 1;
  const unlistedRelated = remainder !== -1 ? remainder : tail < names.length ? tail - 0.5 : unlisted;
  const rank = (id: RecordTabId): number => {
    if (isRecordPageBuiltinTab(id)) {
      const at = names.indexOf(id);
      if (at !== -1) return at;
      if (id === RECORD_TABS_ATTACHMENTS) return remainder !== -1 ? unlisted : unlistedRelated;
      return id === 'sys_activity' ? unlisted + 1 : unlisted;
    }
    const list = listOf(id);
    const at = list
      ? names.findIndex((name) => name !== undefined && !isRecordPageBuiltinTab(name) && relatedListEntryNames(name, list))
      : -1;
    return at === -1 ? unlistedRelated : at;
  };
  return [...related, ...builtins]
    .map((id, index) => ({ id, index, rank: rank(id) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.id);
}

/** Whether two drafts hold the same arrangement. */
export function sameRecordTabsDraft(a: RecordTabsDraft, b: RecordTabsDraft): boolean {
  const sameList = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  const keys = (r: Readonly<Record<string, string>>) => Object.keys(r).sort();
  return (
    sameList(a.order, b.order) &&
    sameList([...a.hidden].sort(), [...b.hidden].sort()) &&
    a.attachmentsHidden === b.attachmentsHidden &&
    sameList(keys(a.labels), keys(b.labels)) &&
    keys(a.labels).every((k) => a.labels[k] === b.labels[k])
  );
}

/** One edit of the draft. */
export type RecordTabsEdit =
  | { kind: 'move'; id: RecordTabId; to: number }
  | { kind: 'hide'; id: RecordTabId }
  | { kind: 'restore'; id: RecordTabId }
  | { kind: 'rename'; id: RecordTabId; label: string | undefined }
  | { kind: 'attachments'; hidden: boolean };

/**
 * Where the record page draws a tab by default, before or after another: the
 * related tabs, then 附件, 审批 and 动态 (`RECORD_PAGE_BUILTIN_TABS`'s order).
 */
function defaultTabRank(id: RecordTabId): number {
  return isRecordPageBuiltinTab(id) ? 1 + RECORD_PAGE_BUILTIN_TABS.indexOf(id) : 0;
}

/**
 * Where a restored tab joins the shown `order`: right after the last shown
 * tab the page draws before it by default (a related tab after the last
 * related tab, the attachments tab after the related tabs), so it sits ahead
 * of the 审批 / 动态 tabs that close the strip, where the record page draws it
 * (objectstack#41266). With no such tab, first.
 */
function restoredTabIndex(order: readonly RecordTabId[], id: RecordTabId): number {
  const rank = defaultTabRank(id);
  for (let at = order.length - 1; at >= 0; at -= 1) {
    if (defaultTabRank(order[at]) <= rank) return at + 1;
  }
  return 0;
}

/**
 * The draft after `edit`. A move takes a shown tab to index `to` of the shown
 * order; a hide takes it to the hidden area; a restore puts it back among the
 * shown tabs where the page draws it ({@link restoredTabIndex}); a rename
 * with no (or a blank) label gives the tab its derived name again.
 */
export function editRecordTabsDraft(draft: RecordTabsDraft, edit: RecordTabsEdit): RecordTabsDraft {
  switch (edit.kind) {
    case 'move': {
      const from = draft.order.indexOf(edit.id);
      if (from < 0) return draft;
      const order = draft.order.filter((id) => id !== edit.id);
      order.splice(Math.max(0, Math.min(edit.to, order.length)), 0, edit.id);
      return { ...draft, order };
    }
    case 'hide':
      if (!draft.order.includes(edit.id)) return draft;
      return { ...draft, order: draft.order.filter((id) => id !== edit.id), hidden: [...draft.hidden, edit.id] };
    case 'restore': {
      if (!draft.hidden.includes(edit.id)) return draft;
      const order = [...draft.order];
      order.splice(restoredTabIndex(order, edit.id), 0, edit.id);
      return { ...draft, order, hidden: draft.hidden.filter((id) => id !== edit.id) };
    }
    case 'rename': {
      const labels = { ...draft.labels };
      const label = edit.label?.trim();
      if (label) labels[edit.id] = label;
      else delete labels[edit.id];
      return { ...draft, labels };
    }
    case 'attachments': {
      // The attachments tab leaves the shown order when hidden, and comes back
      // where the page draws it, after the related tabs.
      const order = draft.order.filter((id) => id !== RECORD_TABS_ATTACHMENTS);
      if (!edit.hidden) order.splice(restoredTabIndex(order, RECORD_TABS_ATTACHMENTS), 0, RECORD_TABS_ATTACHMENTS);
      return { ...draft, order, attachmentsHidden: edit.hidden };
    }
    default:
      return draft;
  }
}

/**
 * The `label` a save writes for the tab `id`: the draft's name where the
 * editor renamed it (`initial` given and the name moved), else `stored`, the
 * label the stored entry naming the list already carries. With no `initial`,
 * the draft's name.
 */
export function recordTabLabelToWrite(
  id: RecordTabId,
  draft: RecordTabsDraft,
  initial: RecordTabsDraft | undefined,
  stored: string | undefined,
): string | undefined {
  if (initial === undefined || draft.labels[id] !== initial.labels[id]) return draft.labels[id];
  return stored;
}

/**
 * The object's `relatedLists` the draft makes, written over `base` (the
 * object's stored `relatedLists`): `undefined` when nothing is to be declared
 * (no tab arranged, none hidden, the built-in tabs where the page draws them
 * anyway: the automatic list).
 *
 *  - Each shown tab the editor arranges, in its order. A related tab as
 *    Studio spells an entry (`relationshipEntry`: the child, or `child.field`
 *    where the child points here more than once), with the `columns` of the
 *    base entry that named it and the draft's name for it. Given `initial`
 *    (the draft the editor opened on), a tab the editor did not rename keeps
 *    the base entry's own `label`: the name the editor shows is the served
 *    one, which the read translates for the reader's language
 *    (`objects.OBJECT._relatedLists.LIST.label`), so writing it back would
 *    store a translation as the source.
 *  - A built-in tab by its name, at its place (objectstack#41333): the page
 *    draws a listed built-in where the list names it. A trailing 动态, and
 *    then a trailing 审批, that the base does not name is left unnamed: the
 *    page draws an unlisted 审批 after every listed tab and an unlisted 动态
 *    last, so naming them would change nothing. The attachments tab is named
 *    only while shown (an object's own list hides it by leaving it out).
 *  - Every other base entry: an entry naming no list the editor arranges.
 *    One that came after every arranged entry stays at the end; any other is
 *    kept after the base entry it followed. A base entry naming a list or a
 *    built-in tab the editor arranges (shown or hidden) is replaced by the
 *    above.
 *  - Where that leaves nothing although a tab is hidden, 审批 and 动态 are
 *    named, so the list is a declared one: an empty `relatedLists` reads as
 *    "none declared", every list shown.
 *  - The base's `'*'` (objectstack#41411, the remaining lists) is kept, at
 *    its place, while the draft hides no related tab and (where the object
 *    enables files) not the attachments tab: so a list a child adds later
 *    still shows. A hide drops it, since `'*'` would draw the hidden tab
 *    again; the list written is then the explicit one.
 */
export function recordTabsEntries(
  draft: RecordTabsDraft,
  base: readonly unknown[] | undefined,
  catalog: RecordTabsCatalog,
  initial?: RecordTabsDraft,
): RelatedListEntryInput[] | undefined {
  const baseEntries = Array.isArray(base) ? base : [];
  const baseNames = baseEntries.map((entry) => relatedListEntryName(entry));
  const arranged = catalog.candidates.filter((c) => c.fromPackage === undefined);
  const arrangedById = new Map(arranged.map((c) => [c.id, c] as const));
  /** The base entry (index) naming `list` first, or -1. */
  const baseIndexOf = (list: DerivedRelatedList): number =>
    baseNames.findIndex((name) => name !== undefined && !isRecordPageBuiltinTab(name) && relatedListEntryNames(name, list));
  /** Does the base entry name a tab the editor arranges: a related list it offers, or a built-in tab? */
  const handled = (entry: unknown): boolean => {
    const name = relatedListEntryName(entry);
    if (name === undefined) return false;
    if (name === RECORD_TABS_ATTACHMENTS) return catalog.files;
    if (isRecordPageBuiltinTab(name)) return true;
    return arranged.some((c) => relatedListEntryNames(name, c.list));
  };
  const showsAttachments = catalog.files && !draft.attachmentsHidden;

  const out: Array<{ entry: RelatedListEntryInput; baseIndex: number }> = [];
  for (const id of draft.order) {
    if (isRecordPageBuiltinTab(id)) {
      if (id === RECORD_TABS_ATTACHMENTS && !showsAttachments) continue;
      if (!out.some((item) => item.entry === id)) out.push({ entry: id, baseIndex: baseNames.indexOf(id) });
      continue;
    }
    const candidate = arrangedById.get(id);
    if (!candidate) continue;
    const at = baseIndexOf(candidate.list);
    const stored = entryDetails(at >= 0 ? baseEntries[at] : undefined);
    const label = recordTabLabelToWrite(id, draft, initial, stored.label);
    const name = relationshipEntry(candidate.list, catalog.relationships);
    out.push({ entry: entryWithDetails(name, { label, columns: stored.columns }), baseIndex: at });
  }
  // The page draws an unlisted 动态 last and an unlisted 审批 after every
  // listed tab: one the base does not name, where that puts it, stays unnamed.
  for (const trailing of ['sys_activity', 'sys_approval_request'] as const) {
    const last = out[out.length - 1];
    if (last?.entry === trailing && last.baseIndex < 0) out.pop();
  }
  // objectstack#41411 — beside a kept `'*'` the page draws an unlisted 附件
  // after the listed tabs too: a trailing one the base does not name stays
  // unnamed.
  const hidesTab = draft.hidden.some((id) => arrangedById.get(id)?.list.pointerVia === undefined);
  const keepsRemainder = relatedListsRemainderIndex(baseEntries) !== -1 && !hidesTab && !(catalog.files && draft.attachmentsHidden);
  if (keepsRemainder) {
    const last = out[out.length - 1];
    if (last?.entry === RECORD_TABS_ATTACHMENTS && last.baseIndex < 0) out.pop();
  }
  // Each base entry kept: one past the last entry the editor arranges stays
  // at the end; any other after the entry that followed the base entry
  // before it.
  let lastArranged = -1;
  baseEntries.forEach((entry, index) => {
    if (handled(entry)) lastArranged = index;
  });
  // A hidden record pointer's tab is no reason to declare a list: no entry
  // naming it hides it already (objectstack#41201); `hidesTab` above.
  baseEntries.forEach((entry, index) => {
    if (handled(entry)) return;
    if (isRelatedListsRemainder(entry) && !keepsRemainder) return;
    const name = isRelatedListsRemainder(entry) ? RELATED_LISTS_REMAINDER : relatedListEntryName(entry);
    if (name === undefined) return;
    const kept = { entry: isRecordPageBuiltinTab(name) ? name : (entry as RelatedListEntryInput), baseIndex: index };
    if (index > lastArranged) {
      out.push(kept);
      return;
    }
    let at = 0;
    for (let back = index - 1; back >= 0; back -= 1) {
      let last = -1;
      out.forEach((item, position) => {
        if (item.baseIndex === back) last = position;
      });
      if (last >= 0) {
        at = last + 1;
        break;
      }
    }
    out.splice(at, 0, kept);
  });
  const entries = out.map((item) => item.entry);
  // Nothing declared before, no tab hidden, and nothing named but the
  // attachments tab where the page draws it anyway: still the automatic list.
  if (baseEntries.length === 0 && !hidesTab && entries.every((entry) => entry === RECORD_TABS_ATTACHMENTS)) return undefined;
  if (entries.length > 0) return entries;
  if (hidesTab || (catalog.files && draft.attachmentsHidden)) return ['sys_approval_request', 'sys_activity'];
  return undefined;
}

/**
 * The object as the page previews it while the editor is open: `objectDef`
 * with the draft's `relatedLists` written over its served one, and no
 * environment arrangement (an object of a writable package has none).
 */
export function previewRecordTabsObject<T extends RecordTabsObjectDef>(
  objectDef: T,
  draft: RecordTabsDraft,
  catalog: RecordTabsCatalog,
): T {
  const { _relatedListsArrangement: _arrangement, relatedLists: served, ...rest } = objectDef;
  const entries = recordTabsEntries(draft, Array.isArray(served) ? (served as unknown[]) : undefined, catalog);
  return (entries ? { ...rest, relatedLists: entries } : rest) as T;
}
