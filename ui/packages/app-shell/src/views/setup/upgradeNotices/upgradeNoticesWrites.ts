// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804): the read and the writes.
 *
 * The read is `GET /api/v1/security/access-adjustment-findings` (#41803's
 * door). Every action goes through the door that owns the row, never a
 * generic item door (they refuse a change of an adjustment row), and each of
 * those doors writes the history row with the caller as actor:
 *
 *  - a default visibility → `PUT /security/object-default-visibility/:object`
 *    with `{ sharingModel: null }`: the app's value applies (采用), or a value
 *    the object no longer takes comes off (清理);
 *  - a permission-set cell → `PUT /security/permission-sets/:name/adjustment`
 *    with the set in force and that one cell at the app's value
 *    (`withCellRestored`, the set page's 「恢复」); a set the app no longer
 *    ships → the same door with content that grants nothing, which deletes
 *    the orphan row; an unreadable row → the app's set (全部恢复);
 *  - a position → `PUT /security/positions/:name/adjustment` with the row's
 *    lists less that one cell (`adjustPosition`, the position page's write),
 *    or with both lists empty, which deletes the row (an orphan, an
 *    unreadable row, the old name after 迁到新名字).
 *
 * A widening the set door still asks to confirm is answered with
 * `confirmWidening: true` only after the page asked the administrator
 * (`asksConfirmation`).
 *
 * 「保持我的设置」 (`keepRow`, ruling 7910347415) keeps a whole row as it is
 * in force, through the same doors, and changes no value:
 *
 *  - a default visibility → the object door with `{ acknowledge: true }`;
 *  - a permission set → the set door with the set as it is in force and
 *    `acknowledge: true` (and `confirmWidening: true`: the page asked first,
 *    and a kept wider cell is the widening the administrator confirmed);
 *  - a position → the position door with the row's own lists, unchanged: the
 *    door writes the row again under the app's current version.
 */

import { createAuthenticatedFetch } from '@object-ui/auth';
import { actionErrorDetail } from '@object-ui/core';
import { apiBase } from '../../../utils/apiBase.js';
import { DEFAULT_VISIBILITY_PATH } from '../accessOverview/accessOverviewModel.js';
import {
  adjustableContentOf,
  adjustmentOf,
  appDefinitionOf,
  inForceDefinitionOf,
  withCellRestored,
} from '../permission-sets/permissionSetAdjustment.js';
import { adjustmentDoorUrl, submitAdjustment, type AdjustmentChange } from '../permission-sets/permissionSetAdjustmentWrites.js';
import type { ServedPermissionSetUsage, SetDefinition } from '../permission-sets/permissionSetsModel.js';
import { refusalSentence, submitPositionAdjustment } from '../positions/positionWrites.js';
import type { AnnounceAdjustmentAdvisories } from '../useAdjustmentAdvisories.js';
import {
  UPGRADE_FINDINGS_PATH,
  movedLists,
  positionCellOf,
  positionListsWithout,
  readFindingsAnswer,
  setCellOf,
  type AdjustmentRowRef,
  type PositionLists,
  type UpgradeFinding,
  type UpgradeFindingsAnswer,
  type UpgradeNoticeAction,
} from './upgradeNoticesModel.js';

export type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchImpl = (input, init) => createAuthenticatedFetch()(input, init);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the read answered. */
export type FindingsRead =
  | { state: 'ready'; answer: UpgradeFindingsAnswer }
  | { state: 'forbidden' }
  | { state: 'failed'; message: string };

/** Read the findings. A `403` is the caller's authority (no `manage_metadata`), not a failure. */
export async function fetchUpgradeFindings(fetchImpl: FetchImpl = defaultFetch): Promise<FindingsRead> {
  try {
    const res = await fetchImpl(`${apiBase()}${UPGRADE_FINDINGS_PATH}`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (res.status === 403) return { state: 'forbidden' };
    const json: unknown = await res.json().catch(() => null);
    const answer = res.ok && !(isRecord(json) && json.success === false) ? readFindingsAnswer(json) : null;
    if (answer) return { state: 'ready', answer };
    return { state: 'failed', message: actionErrorDetail(json, `HTTP ${res.status}`) };
  } catch (error) {
    return { state: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

/** What an action did. */
export type NoticeActionOutcome =
  | { kind: 'done' }
  /** The set door asks to confirm a widening the page did not confirm: the cells it names. */
  | { kind: 'confirm'; widened: AdjustmentChange[] }
  | { kind: 'refused'; message: string };

/** What the writes read beside the finding. */
export interface NoticeWriteIo {
  fetchImpl?: FetchImpl;
  /** The permission sets as served with their adjustment (`GET /meta/permission?include=usage`). */
  sets: readonly ServedPermissionSetUsage[];
  /** The app's paired package for an app package (the findings' `apps`). */
  pairOf: (appPackage: string) => string;
  /** A `position_extension` row as stored in a pair, `null` when none. */
  readPositionRow: (position: string, pair: string) => Promise<Record<string, unknown> | null>;
  /** Shows what a saved change breaks (`useAdjustmentAdvisories`). */
  announceAdvisories?: AnnounceAdjustmentAdvisories;
  /** Words a refusal that carried no sentence. */
  fallback: (status: number) => string;
}

/** Run one action on one finding. `confirmed`: the administrator confirmed it on the page. */
export async function runNoticeAction(
  f: UpgradeFinding,
  action: UpgradeNoticeAction,
  io: NoticeWriteIo,
  confirmed = false,
): Promise<NoticeActionOutcome> {
  try {
    switch (f.type) {
      case 'object_extension':
        return await clearDefaultVisibility(f.name, io);
      case 'permission_extension':
        return await setAction(f, action, io, confirmed);
      default:
        return await positionAction(f, action, io);
    }
  } catch (error) {
    return { kind: 'refused', message: refusalSentence(error) || String(error) };
  }
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

/** The object's stored value off: the app's value applies, or an inert value goes. */
async function clearDefaultVisibility(object: string, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  const fetchImpl = io.fetchImpl ?? defaultFetch;
  const res = await fetchImpl(`${apiBase()}${DEFAULT_VISIBILITY_PATH}/${encodeURIComponent(object)}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ sharingModel: null }),
  });
  const json = await readJson(res);
  if (res.ok && !(isRecord(json) && json.success === false)) return { kind: 'done' };
  return { kind: 'refused', message: actionErrorDetail(json, io.fallback(res.status)) };
}

/** The served set of the app the finding names. */
function servedSet(f: { name: string; package: string }, io: NoticeWriteIo): ServedPermissionSetUsage | undefined {
  return io.sets.find((s) => s.name === f.name && s._packageId === f.package)
    ?? io.sets.find((s) => s.name === f.name && (s._packageId === undefined || s._packageId === null));
}

async function setAction(
  f: UpgradeFinding,
  action: UpgradeNoticeAction,
  io: NoticeWriteIo,
  confirmed: boolean,
): Promise<NoticeActionOutcome> {
  const target = { name: f.name, packageId: f.package };
  const served = servedSet(f, io);
  const cell = setCellOf(f.cell);
  let edited: SetDefinition;
  if (!served) {
    // The app no longer ships the set: content that grants nothing removes the orphan row.
    edited = { name: f.name } as SetDefinition;
  } else if (action === 'deleteAdjustment' || !cell) {
    // An unreadable row, or a whole-row finding on a set that still exists: the app's set (全部恢复).
    edited = appDefinitionOf(served);
  } else {
    const adjustment = adjustmentOf(served);
    edited = withCellRestored(inForceDefinitionOf(served, adjustment), appDefinitionOf(served), cell.kind, cell.target, cell.cell);
  }
  const outcome = await submitAdjustment(target, edited, confirmed ? { confirmWidening: true } : {}, io.fallback, io.fetchImpl ?? defaultFetch);
  if (outcome.kind === 'saved') {
    io.announceAdvisories?.('permission_extension', f.name, outcome.advisories);
    return { kind: 'done' };
  }
  if (outcome.kind === 'confirm') return { kind: 'confirm', widened: outcome.widened };
  return { kind: 'refused', message: outcome.message };
}

/** The lists of a stored `position_extension` row. */
export function positionListsOf(row: Record<string, unknown> | null): PositionLists | null {
  if (!row) return null;
  const addSets: PositionLists['addSets'] = [];
  for (const entry of Array.isArray(row.addSets) ? row.addSets : []) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name === '') continue;
    addSets.push(typeof entry.package === 'string' && entry.package ? { name: entry.name, package: entry.package } : { name: entry.name });
  }
  const removeSets = (Array.isArray(row.removeSets) ? row.removeSets : []).filter((s): s is string => typeof s === 'string' && s !== '');
  return { addSets, removeSets };
}

async function submitLists(position: string, lists: PositionLists, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  const outcome = await submitPositionAdjustment(
    position,
    {
      ...(lists.addSets.length > 0 ? { addSets: lists.addSets } : {}),
      ...(lists.removeSets.length > 0 ? { removeSets: lists.removeSets } : {}),
    },
    io.fetchImpl ?? defaultFetch,
  );
  if (outcome.kind === 'published') {
    io.announceAdvisories?.('position_extension', position, outcome.advisories);
    return { kind: 'done' };
  }
  return { kind: 'refused', message: refusalSentence(outcome.error) };
}

async function positionAction(f: UpgradeFinding, action: UpgradeNoticeAction, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  const empty: PositionLists = { addSets: [], removeSets: [] };
  const cell = positionCellOf(f.cell);
  if (action === 'moveToNewName' && f.renamedTo) {
    const pair = io.pairOf(f.package);
    const old = positionListsOf(await io.readPositionRow(f.name, pair));
    if (!old) return { kind: 'refused', message: '' };
    const existing = positionListsOf(await io.readPositionRow(f.renamedTo, pair));
    // (1) the same body under the new name, (2) the old row deleted: one confirmation for both.
    const moved = await submitLists(f.renamedTo, movedLists(old, existing), io);
    if (moved.kind !== 'done') return moved;
    return submitLists(f.name, empty, io);
  }
  if (action === 'deleteAdjustment' || !cell) return submitLists(f.name, empty, io);
  const current = positionListsOf(await io.readPositionRow(f.name, io.pairOf(f.package)));
  if (!current) return { kind: 'refused', message: '' };
  return submitLists(f.name, positionListsWithout(current, cell), io);
}

// ─── 「保持我的设置」 ───────────────────────────────────────────────────────────

/** Keep one adjustment row as it is in force: every cell stays, the row is recorded under the app's current version. */
export async function keepRow(row: AdjustmentRowRef, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  try {
    if (row.type === 'object_extension') return await keepDefaultVisibility(row.name, io);
    if (row.type === 'permission_extension') return await keepSet(row, io);
    const current = positionListsOf(await io.readPositionRow(row.name, io.pairOf(row.package)));
    if (!current) return { kind: 'refused', message: '' };
    return await submitLists(row.name, current, io);
  } catch (error) {
    return { kind: 'refused', message: refusalSentence(error) || String(error) };
  }
}

async function putJson(url: string, body: unknown, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  const fetchImpl = io.fetchImpl ?? defaultFetch;
  const res = await fetchImpl(url, {
    method: 'PUT',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (res.ok && !(isRecord(json) && json.success === false)) return { kind: 'done' };
  return { kind: 'refused', message: actionErrorDetail(json, io.fallback(res.status)) };
}

function keepDefaultVisibility(object: string, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  return putJson(`${apiBase()}${DEFAULT_VISIBILITY_PATH}/${encodeURIComponent(object)}`, { acknowledge: true }, io);
}

async function keepSet(row: AdjustmentRowRef, io: NoticeWriteIo): Promise<NoticeActionOutcome> {
  const served = servedSet(row, io);
  if (!served) return { kind: 'refused', message: '' };
  const inForce = inForceDefinitionOf(served, adjustmentOf(served));
  // ⛔ Only the keys the request declares; the door refuses any other.
  return putJson(
    adjustmentDoorUrl(row.name, row.package),
    { permissionSet: adjustableContentOf(inForce), confirmWidening: true, acknowledge: true },
    io,
  );
}
