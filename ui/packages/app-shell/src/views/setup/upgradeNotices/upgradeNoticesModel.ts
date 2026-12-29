// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804, epic objectstack#41276 phase 2,
 * ADR-0168 D2): the pure reading behind the page that lists, after an app
 * upgrade, every customer access adjustment the upgrade touched, and what the
 * administrator can do about each.
 *
 * The server's, only placed here: the findings themselves — every cell of
 * every adjustment row classified against the app as installed, fail-open
 * classes first (`GET /security/access-adjustment-findings`, the one read the
 * upgrade plan and the boot report share). ⛔ Nothing here classifies a cell.
 *
 * Decided here, as presentation:
 *
 *  - the page order: under 「需要处理」 first, of every app, the two fail-open
 *    classes (`requiresAcknowledgement`) and an unreadable adjustment, which
 *    closes everything it adjusts ({@link needsAttention}, as the server's own
 *    notice counts it); then the rest, grouped by app, each group in the
 *    server's order;
 *  - what each notice offers ({@link noticeActionsOf}): 「采用应用默认」 on a
 *    value in force that differs from the app's, 「清理」 on one that no
 *    longer does anything (equal to the app's, or an orphan), 「迁到新名字」 on
 *    a position row left under a name the app renamed, 「删除这份调整」 on an
 *    unreadable row, nothing on information (S32);
 *  - which of them asks to confirm first: adopting the app's value when it
 *    gives more than the customer's (the customer's value is narrower), and
 *    moving a row to its new name (one confirmation for both writes).
 *
 * 「保持我的设置」 (ruling 7910347415, 「按建议:都记版本,整组保持」): one press
 * keeps a whole adjustment row (an object's default visibility, a set, a
 * position), every cell of it, by re-stamping the row's `basedOn` with the
 * app's installed version through the row's door. Decided here:
 *
 *  - which notices the page lists ({@link isOpenNotice}), by the rule of the
 *    upgrade notification (`isOwedAccessAdjustment`, `@objectstack/core`). Not
 *    listed, on the page or in a banner: a cell the app's upgrades left as it
 *    was (`unchanged`, from the install door's record), and a value in force
 *    ({@link KEEPABLE_CLASSES}) on a row saved or kept on the installed
 *    version. Saving one cell stamps the whole row, so the row's version
 *    settles nothing else: an orphan, an unreadable row and a class this page
 *    does not know are listed until the row no longer holds them. The door,
 *    the upgrade plan and the boot report's log list every finding;
 *  - where the button stands ({@link noticeRowsOf}): on each row's block of
 *    notices, offered ({@link keepsRow}) only when every notice of the row is
 *    about a value in force (wider, narrower, equal, or the app's added set)
 *    and the app's version is known. A row with an orphan or an unreadable
 *    cell is cleaned first: keeping it would hide a tightening that no longer
 *    holds.
 */

/** The classes, as the server lists them (`ACCESS_ADJUSTMENT_CLASSES`, `@objectstack/core`). */
export const UPGRADE_NOTICE_CLASSES = [
  'orphan_tightening_lost',
  'in_force_wider_than_app',
  'unreadable',
  'in_force_narrower_than_app',
  'equal_to_app',
  'orphan_harmless',
  'vendor_added_set',
] as const;
export type UpgradeNoticeClass = (typeof UPGRADE_NOTICE_CLASSES)[number];

export type AdjustmentRowType = 'object_extension' | 'position_extension' | 'permission_extension';

/** One finding as the door serves it (`AccessAdjustmentFinding`). */
export interface UpgradeFinding {
  /** One of {@link UPGRADE_NOTICE_CLASSES}, or a class a newer server adds: listed, never dropped. */
  class: UpgradeNoticeClass | (string & {});
  type: AdjustmentRowType;
  /** The object, position or permission set the row is filed under. */
  name: string;
  /** The app package. */
  package: string;
  /** `sharingModel`; `objects.<object>.<cell>`; `fields.<object.field>.<cell>`; `systemPermissions.<name>`; `tabPermissions.<app>`; `addSets.<set>`; `removeSets.<set>`. */
  cell?: string;
  value?: unknown;
  appValue?: unknown;
  missing?: string;
  renamedTo?: string;
  reason?: string;
  set?: string;
  requiresAcknowledgement: boolean;
  /** The app version the row was last written or kept under (the row's `basedOn`), when it records one. */
  basedOn?: string;
  /** The app's upgrades since the row was written left this cell as it was. */
  unchanged?: boolean;
}

/** One app the findings were judged against. */
export interface UpgradeFindingsApp {
  package: string;
  customizationPackage: string;
  version?: string;
}

export interface UpgradeFindingsAnswer {
  findings: UpgradeFinding[];
  apps: UpgradeFindingsApp[];
  planOnlyVendorAddedSets: string[];
}

/** The door's path under the API base. */
export const UPGRADE_FINDINGS_PATH = '/security/access-adjustment-findings';

const TYPES = new Set<string>(['object_extension', 'position_extension', 'permission_extension']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** The door's answer (`{ success, data }` or the bare data), read defensively; `null` when it is not one. */
export function readFindingsAnswer(json: unknown): UpgradeFindingsAnswer | null {
  const data = isRecord(json) && isRecord(json.data) ? json.data : json;
  if (!isRecord(data) || !Array.isArray(data.findings)) return null;
  const findings: UpgradeFinding[] = [];
  for (const raw of data.findings) {
    if (!isRecord(raw)) continue;
    const cls = str(raw.class);
    if (!cls) continue;
    if (typeof raw.type !== 'string' || !TYPES.has(raw.type)) continue;
    const name = str(raw.name);
    const pkg = str(raw.package);
    if (!name || !pkg) continue;
    findings.push({
      class: cls,
      type: raw.type as AdjustmentRowType,
      name,
      package: pkg,
      ...(str(raw.cell) ? { cell: raw.cell as string } : {}),
      ...('value' in raw ? { value: raw.value } : {}),
      ...('appValue' in raw ? { appValue: raw.appValue } : {}),
      ...(str(raw.missing) ? { missing: raw.missing as string } : {}),
      ...(str(raw.renamedTo) ? { renamedTo: raw.renamedTo as string } : {}),
      ...(str(raw.reason) ? { reason: raw.reason as string } : {}),
      ...(str(raw.set) ? { set: raw.set as string } : {}),
      requiresAcknowledgement: raw.requiresAcknowledgement === true,
      ...(str(raw.basedOn) ? { basedOn: raw.basedOn as string } : {}),
      ...(raw.unchanged === true ? { unchanged: true } : {}),
    });
  }
  const apps: UpgradeFindingsApp[] = [];
  for (const raw of Array.isArray(data.apps) ? data.apps : []) {
    if (!isRecord(raw) || !str(raw.package)) continue;
    apps.push({
      package: raw.package as string,
      customizationPackage: str(raw.customizationPackage) ?? `${raw.package as string}.custom`,
      ...(str(raw.version) ? { version: raw.version as string } : {}),
    });
  }
  const planOnly = (Array.isArray(data.planOnlyVendorAddedSets) ? data.planOnlyVendorAddedSets : [])
    .filter((p): p is string => typeof p === 'string' && p !== '');
  return { findings, apps, planOnlyVendorAddedSets: planOnly };
}

/** The class's place in the listing order; a class the page does not know comes last. */
export function classRank(cls: string): number {
  const rank = (UPGRADE_NOTICE_CLASSES as readonly string[]).indexOf(cls);
  return rank < 0 ? UPGRADE_NOTICE_CLASSES.length : rank;
}

/** A stable key for one finding (React key, busy state). */
export function findingKey(f: UpgradeFinding): string {
  return [f.package, f.type, f.name, f.cell ?? '', f.set ?? '', f.class].join('|');
}

/** One group of the page: the notices of every app that need attention, or one app's other notices. */
export interface UpgradeNoticeGroup {
  kind: 'attention' | 'app';
  /** The app package, for an `app` group. */
  package?: string;
  findings: UpgradeFinding[];
}

/**
 * Whether the notice stands under 「需要处理」: a fail-open finding, or an
 * adjustment that cannot be applied. That one fails closed, and closes all of
 * it (ADR-0168 D4.7): the set grants nothing, the position distributes no set,
 * the object is served owner-only, for everyone, until somebody acts.
 */
export function needsAttention(f: UpgradeFinding): boolean {
  return f.requiresAcknowledgement || f.class === 'unreadable';
}

/**
 * The page's order: the findings of every app that need attention first (one
 * group, in the server's order), then one group per app for the rest, apps in the
 * order the server lists them (by package id), each in the server's order.
 */
export function groupNotices(answer: UpgradeFindingsAnswer): UpgradeNoticeGroup[] {
  const open = openNotices(answer);
  const attention = open.filter(needsAttention);
  const rest = open.filter((f) => !needsAttention(f));
  const order = [...new Set([...answer.apps.map((a) => a.package), ...rest.map((f) => f.package)])];
  const groups: UpgradeNoticeGroup[] = [];
  if (attention.length > 0) groups.push({ kind: 'attention', findings: sortByClass(attention) });
  for (const pkg of order) {
    const own = rest.filter((f) => f.package === pkg);
    if (own.length > 0) groups.push({ kind: 'app', package: pkg, findings: sortByClass(own) });
  }
  return groups;
}

/** Stable sort by class rank: the server's order within a class is kept. */
function sortByClass(findings: UpgradeFinding[]): UpgradeFinding[] {
  return findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => classRank(a.f.class) - classRank(b.f.class) || a.i - b.i)
    .map(({ f }) => f);
}

/** The findings about one row (a set's or a position's page, an object's row in the access overview). */
export function findingsFor(answer: UpgradeFindingsAnswer | null, type: AdjustmentRowType, name: string): UpgradeFinding[] {
  if (!answer) return [];
  return openNotices(answer).filter((f) => f.type === type && f.name === name);
}

/**
 * The tightenings lost because the app renamed their position to `name`: each
 * stands under the old name, whose page is gone, so the page of the new name
 * is where the administrator meets it.
 */
export function lostToRename(answer: UpgradeFindingsAnswer | null, name: string): UpgradeFinding[] {
  if (!answer) return [];
  return openNotices(answer).filter(
    (f) => f.type === 'position_extension' && f.class === 'orphan_tightening_lost' && f.renamedTo === name,
  );
}

/**
 * The classes about a value in force: the only ones saving or keeping the row
 * settles, so also the only ones a kept row may carry. The console cannot
 * import `@objectstack/core` (a server package), so this is the server's list
 * once more; `upgradeNoticesModel.test.ts` holds the two rules equal.
 */
export const KEEPABLE_CLASSES: readonly string[] = [
  'in_force_wider_than_app',
  'in_force_narrower_than_app',
  'equal_to_app',
  'vendor_added_set',
] satisfies readonly UpgradeNoticeClass[];

/**
 * Whether the page lists the finding: the notification's "still owed"
 * (`isOwedAccessAdjustment`, `@objectstack/core`). Not when the app's upgrades
 * left the cell as it was, and not when it is about a value in force
 * ({@link KEEPABLE_CLASSES}) on a row saved or kept under the installed
 * version. Every other finding is listed: a restriction the app no longer
 * takes stays lost whatever version the row was last saved on. A row with no
 * `basedOn`, or an app of unknown version, settles nothing.
 */
export function isOpenNotice(f: UpgradeFinding, answer: UpgradeFindingsAnswer): boolean {
  if (f.unchanged) return false;
  if (!f.basedOn || !KEEPABLE_CLASSES.includes(f.class)) return true;
  const version = answer.apps.find((a) => a.package === f.package)?.version;
  return version === undefined || f.basedOn !== version;
}

/** The findings the page lists ({@link isOpenNotice}), in the server's order. */
export function openNotices(answer: UpgradeFindingsAnswer): UpgradeFinding[] {
  return answer.findings.filter((f) => isOpenNotice(f, answer));
}

// ─── 「保持我的设置」: one adjustment row at a time ───────────────────────────

/** One adjustment row: what the door that owns it addresses. */
export interface AdjustmentRowRef {
  type: AdjustmentRowType;
  name: string;
  /** The app package. */
  package: string;
}

/** The row a finding is about. */
export function rowOf(f: UpgradeFinding): AdjustmentRowRef {
  return { type: f.type, name: f.name, package: f.package };
}

/** A stable key for one adjustment row. */
export function rowKey(row: AdjustmentRowRef): string {
  return [row.package, row.type, row.name].join('|');
}

/** One row's notices within a group: the block that carries 「保持我的设置」. */
export interface UpgradeNoticeRowBlock {
  row: AdjustmentRowRef;
  findings: UpgradeFinding[];
}

/** A group's notices, one block per adjustment row, rows in the order their first notice is listed. */
export function noticeRowsOf(findings: readonly UpgradeFinding[]): UpgradeNoticeRowBlock[] {
  const blocks = new Map<string, UpgradeNoticeRowBlock>();
  for (const f of findings) {
    const key = rowKey(rowOf(f));
    const block = blocks.get(key);
    if (block) block.findings.push(f);
    else blocks.set(key, { row: rowOf(f), findings: [f] });
  }
  return [...blocks.values()];
}

/** Every open notice of the row, wherever the page lists it (a row may stand in two groups). */
export function rowNotices(answer: UpgradeFindingsAnswer, row: AdjustmentRowRef): UpgradeFinding[] {
  const key = rowKey(row);
  return openNotices(answer).filter((f) => rowKey(rowOf(f)) === key);
}

/**
 * Whether 「保持我的设置」 is offered on the row: the app's version is known
 * (it is what the row is kept under), and every open notice of the row is of
 * a keepable class.
 */
export function keepsRow(answer: UpgradeFindingsAnswer, row: AdjustmentRowRef): boolean {
  if (!answer.apps.find((a) => a.package === row.package)?.version) return false;
  const notices = rowNotices(answer, row);
  return notices.length > 0 && notices.every((f) => KEEPABLE_CLASSES.includes(f.class));
}

// ─── What a notice offers ──────────────────────────────────────────────────

export type UpgradeNoticeAction = 'adopt' | 'cleanup' | 'moveToNewName' | 'deleteAdjustment';

/** A finding about the whole row: no cell named. */
export function isWholeRow(f: UpgradeFinding): boolean {
  return f.cell === undefined;
}

/** What the notice offers, in button order. Information (S32) offers nothing. */
export function noticeActionsOf(f: UpgradeFinding): UpgradeNoticeAction[] {
  switch (f.class) {
    case 'in_force_wider_than_app':
    case 'in_force_narrower_than_app':
      return ['adopt'];
    case 'equal_to_app':
    case 'orphan_harmless':
      return ['cleanup'];
    case 'orphan_tightening_lost':
      // A position the app renamed (declared `renamedFrom`): the whole row moves.
      if (f.type === 'position_extension' && f.renamedTo && isWholeRow(f)) return ['moveToNewName', 'cleanup'];
      return ['cleanup'];
    case 'unreadable':
      return ['deleteAdjustment'];
    default:
      return [];
  }
}

/**
 * Whether the action asks to confirm before it writes: adopting the app's
 * value when it gives more than the customer's (a value narrower than the
 * app's in force: adopting it is a widening), and moving a row to its new
 * name (two writes, one confirmation). Adopting a narrower app value, a
 * clean-up and the deletion of an unreadable row write at once.
 */
export function asksConfirmation(f: UpgradeFinding, action: UpgradeNoticeAction): boolean {
  if (action === 'adopt') return f.class === 'in_force_narrower_than_app';
  return action === 'moveToNewName';
}

// ─── The cell, as the writes address it ────────────────────────────────────

/** A permission-set cell (`permissionSetAdjustment.ts`'s address). */
export interface SetCellAddress {
  kind: 'object' | 'field' | 'systemPermission' | 'tab';
  target: string;
  cell?: string;
}

/** A finding's permission-set cell; `null` for a whole-row finding or a cell of no other kind. */
export function setCellOf(cell: string | undefined): SetCellAddress | null {
  if (!cell) return null;
  const [head, ...rest] = cell.split('.');
  if (head === 'objects' && rest.length >= 2) return { kind: 'object', target: rest[0]!, cell: rest.slice(1).join('.') };
  if (head === 'fields' && rest.length >= 3) {
    return { kind: 'field', target: `${rest[0]}.${rest[1]}`, cell: rest.slice(2).join('.') };
  }
  if (head === 'systemPermissions' && rest.length >= 1) return { kind: 'systemPermission', target: rest.join('.') };
  if (head === 'tabPermissions' && rest.length >= 1) return { kind: 'tab', target: rest.join('.') };
  return null;
}

/** A position cell: a set the customer added, or one of the app's sets left out. */
export function positionCellOf(cell: string | undefined): { list: 'addSets' | 'removeSets'; set: string } | null {
  if (!cell) return null;
  const dot = cell.indexOf('.');
  if (dot < 0) return null;
  const list = cell.slice(0, dot);
  const set = cell.slice(dot + 1);
  if ((list !== 'addSets' && list !== 'removeSets') || set === '') return null;
  return { list, set };
}

/** A position row's two lists, as the adjustment door takes them. */
export interface PositionLists {
  addSets: Array<{ name: string; package?: string }>;
  removeSets: string[];
}

/** The row with one cell put back to the app's: an added set dropped, a left-out set given back. */
export function positionListsWithout(lists: PositionLists, cell: { list: 'addSets' | 'removeSets'; set: string }): PositionLists {
  return cell.list === 'addSets'
    ? { addSets: lists.addSets.filter((a) => a.name !== cell.set), removeSets: lists.removeSets }
    : { addSets: lists.addSets, removeSets: lists.removeSets.filter((s) => s !== cell.set) };
}

/**
 * 迁到新名字: the old row's lists under the new name, merged with any row the
 * new name already holds (an entry is not listed twice).
 */
export function movedLists(old: PositionLists, existing: PositionLists | null): PositionLists {
  const addSets = [...(existing?.addSets ?? [])];
  for (const a of old.addSets) if (!addSets.some((e) => e.name === a.name)) addSets.push(a);
  const removeSets = [...(existing?.removeSets ?? [])];
  for (const s of old.removeSets) if (!removeSets.includes(s)) removeSets.push(s);
  return { addSets, removeSets };
}
