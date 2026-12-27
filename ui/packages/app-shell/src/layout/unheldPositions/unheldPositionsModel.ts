// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which positions of the open app nobody holds, and which of them this person
 * has put away (objectstack#44221). Pure, so every rule is pinned without a
 * render.
 *
 * Every fact is the server's: the holder count and the sets in force come from
 * `GET /meta/position?include=grants`, and whether the caller may assign the
 * position from `GET /security/my-delegable-scope`. A fact the server did not
 * give is never read as "nobody holds it".
 */

import type { DelegableScope } from '@object-ui/auth';
import {
  declaredSetsOf,
  grantedSetsOf,
  holderCountOf,
  isAssignedPosition,
  type ServedPosition,
} from '../../views/setup/positions/positionsModel.js';

/** The position's label, or its name where it has none. */
export function positionLabelOf(position: ServedPosition): string {
  return typeof position.label === 'string' && position.label.trim() ? position.label : position.name;
}

/**
 * Whether the position gives a holder nothing today though its definition
 * names permission sets, for example because each of them is switched off.
 * Assigning it would change nothing, so the notice leaves it out. A position
 * that names no set is kept: an app can use it by name alone.
 */
function grantsNothingInForce(position: ServedPosition): boolean {
  return declaredSetsOf(position).length > 0 && grantedSetsOf(position)?.length === 0;
}

/**
 * The positions `packageId` ships that nobody holds and this caller may
 * assign, in served order. A count the server withheld (`null`) and a caller
 * without a delegable-scope report both answer none.
 */
export function unheldPositionsOf(
  positions: readonly ServedPosition[],
  packageId: string,
  report: DelegableScope | null,
): ServedPosition[] {
  if (!report) return [];
  return positions.filter(
    (p) =>
      p._packageId === packageId &&
      isAssignedPosition(p.name) &&
      holderCountOf(p) === 0 &&
      report.assignablePositions.includes(p.name) &&
      !grantsNothingInForce(p),
  );
}

/**
 * The app's page open at `pathname`, for where the line stands: the path below
 * the app's own address, which the console may respell while a page is open.
 * Another view of the same list, another page of the same record and another
 * inbox tab keep the page's header on screen, so they are the same page.
 */
export function openPageOf(pathname: string): string {
  const path = pathname.replace(/^\/apps\/[^/]+/, '').replace(/\/+$/, '');
  return /^\/(?:inbox(?=\/)|[^/]+\/record\/[^/]+(?=\/page\/)|[^/]+(?=\/view\/))/.exec(path)?.[0] ?? path;
}

// ── Putting the notice away ──────────────────────────────────────────

/** Whose choice it is, and about which app: another organization or person decides for themselves. */
export interface PutAwayScope {
  userId: string;
  organizationId: string | null;
  packageId: string;
}

export type PutAwayStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function putAwayKey(scope: PutAwayScope): string {
  return `os:app:unheld-positions:${scope.userId}:${scope.organizationId ?? ''}:${scope.packageId}`;
}

/** The browser's `localStorage`, or `undefined` where reading it throws (a private window). */
export function putAwayStorage(): PutAwayStorage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

/** The names of the positions put away; none where nothing readable is stored. */
export function readPutAway(storage: PutAwayStorage | undefined, scope: PutAwayScope): string[] {
  try {
    const value: unknown = JSON.parse(storage?.getItem(putAwayKey(scope)) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Keep `names` beside those put away before. A storage that refuses keeps the choice for this page only. */
export function writePutAway(storage: PutAwayStorage | undefined, scope: PutAwayScope, names: readonly string[]): void {
  try {
    storage?.setItem(putAwayKey(scope), JSON.stringify([...new Set([...readPutAway(storage, scope), ...names])]));
  } catch {
    // Not kept: the choice holds for this page only.
  }
}

/** Whether the notice shows: some unheld position was not put away, so a position an upgrade adds shows it again. */
export function showsNotice(unheld: readonly ServedPosition[], putAway: readonly string[]): boolean {
  return unheld.some((p) => !putAway.includes(p.name));
}
