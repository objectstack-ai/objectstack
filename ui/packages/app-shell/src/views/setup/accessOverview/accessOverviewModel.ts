// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access overview's rows (objectstack#41282), built from the SERVER's
 * answer (`client.security.describeAccessOverview`) and the object metadata
 * the shell already reads. ⛔ Nothing here decides who may use an object: the
 * chips and the counts are the server's, computed by the same code as each
 * position's "What they can do" tab (ruling ① on #41282). The client only
 * labels, orders, filters and folds.
 *
 * Pure and DOM-free, so the rules are pinned without a render.
 */

import { EVERYONE_POSITION } from '@objectstack/spec/identity';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import type { AccessOverviewCopyKey } from './accessOverviewCopy.js';

/** The server's answer, as the client types it. */
type DescribeAccessOverview = ReturnType<ObjectStackAdapter['getClient']>['security']['describeAccessOverview'];
export type AccessOverviewAnswer = Awaited<ReturnType<DescribeAccessOverview>>;

/** An object as the shell's metadata serves it: only the keys read here. */
export interface ServedObject {
  name: string;
  label?: string;
  sharingModel?: string;
  /** The owning package, as the served item names it. */
  packageId?: string;
  _packageId?: string;
}

/** One row of the overview table. */
export interface AccessOverviewRow {
  object: string;
  label: string;
  /** The owning package id, or `undefined` when the item names none. */
  packageId: string | undefined;
  /** Position names, in the server's order. */
  positions: string[];
  /** `null` when the caller may not count, or the count is not known. */
  exceptionHolderCount: number | null;
  /** The declared record-sharing default; unset reads as `private` (ADR-0090 D1). */
  sharingModel: string;
  /** A platform object: folded under "N more system objects" unless a non-default position uses it. */
  system: boolean;
  /** No listed position reads it: only an administrator can. */
  adminOnly: boolean;
}

/** Whether an object is the platform's own (`sys_` objects). */
export function isSystemObject(name: string): boolean {
  return name.startsWith('sys_');
}

/** The copy key that says an object's declared record-sharing default. */
export function sharingCopyKey(sharingModel: string): AccessOverviewCopyKey {
  switch (sharingModel) {
    case 'public_read':
      return 'owd.public_read';
    case 'public_read_write':
      return 'owd.public_read_write';
    case 'controlled_by_parent':
      return 'owd.controlled_by_parent';
    default:
      return 'owd.private';
  }
}

/** The overview's rows, labelled, sorted by label. */
export function overviewRows(
  answer: AccessOverviewAnswer,
  objects: readonly ServedObject[],
): AccessOverviewRow[] {
  const byName = new Map(objects.filter((o) => o && typeof o.name === 'string').map((o) => [o.name, o]));
  return answer.objects
    .map((entry) => {
      const served = byName.get(entry.object);
      const label = typeof served?.label === 'string' && served.label ? served.label : entry.object;
      const packageId = served?.packageId ?? served?._packageId;
      return {
        object: entry.object,
        label,
        packageId: typeof packageId === 'string' && packageId ? packageId : undefined,
        positions: [...entry.positions],
        exceptionHolderCount: entry.exceptionHolderCount,
        sharingModel: typeof served?.sharingModel === 'string' && served.sharingModel ? served.sharingModel : 'private',
        system: isSystemObject(entry.object),
        // 仅管理员 is a claim that nobody else reaches the object: only a KNOWN
        // zero says so. An unknown count (`null`) asserts nothing.
        adminOnly: entry.positions.length === 0 && entry.exceptionHolderCount === 0,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.object.localeCompare(b.object));
}

/**
 * Whether a system object is drawn among the others rather than folded: a
 * position other than `everyone` reads it, or someone reads it through a
 * personal exception. What every member reads of the platform is folded.
 */
export function isShownSystemRow(row: AccessOverviewRow): boolean {
  return row.positions.some((p) => p !== EVERYONE_POSITION) || (row.exceptionHolderCount ?? 0) > 0;
}

/** The filter the pills choose. */
export type AccessOverviewFilter = 'all' | 'adminOnly';

/**
 * The rows a search and a filter keep, split into the rows drawn and the
 * system rows folded. A search matches the object's label or name, or its
 * app's label, case-insensitively; a search shows matching system objects
 * unfolded, so a search never hides what it found.
 */
export function visibleRows(
  rows: readonly AccessOverviewRow[],
  query: string,
  filter: AccessOverviewFilter,
  appLabel: (packageId: string | undefined, row: AccessOverviewRow) => string,
): { shown: AccessOverviewRow[]; folded: AccessOverviewRow[] } {
  const q = query.trim().toLowerCase();
  const kept = rows.filter((row) => {
    if (filter === 'adminOnly' && !row.adminOnly) return false;
    if (!q) return true;
    return [row.label, row.object, appLabel(row.packageId, row)].some((s) => s.toLowerCase().includes(q));
  });
  if (q) return { shown: kept, folded: [] };
  return {
    shown: kept.filter((r) => !r.system || isShownSystemRow(r)),
    folded: kept.filter((r) => r.system && !isShownSystemRow(r)),
  };
}

/** The explain picker's groups, in the order it draws them. */
export interface ExplainPickerGroups {
  /** Each app's objects, apps ordered by name, objects by label. */
  apps: Array<{ app: string; rows: AccessOverviewRow[] }>;
  /** The system objects the table draws among the others ({@link isShownSystemRow}). */
  platform: AccessOverviewRow[];
  /** The system objects the table folds: offered last, still selectable. */
  otherSystem: AccessOverviewRow[];
}

/**
 * The "check a person's access" object picker's groups (objectstack#41687),
 * from the table's own classification: the apps first, then the platform
 * objects the table shows, then the system objects it folds under
 * "N more system objects". Nothing is dropped: every row lands in exactly
 * one group. `appName` names a non-system row's app, `''` when it has none;
 * those rows share one group named `unnamedApp`, ordered among the apps.
 */
export function explainPickerGroups(
  rows: readonly AccessOverviewRow[],
  appName: (row: AccessOverviewRow) => string,
  unnamedApp: string,
): ExplainPickerGroups {
  const byLabel = (a: AccessOverviewRow, b: AccessOverviewRow) =>
    a.label.localeCompare(b.label) || a.object.localeCompare(b.object);
  const apps = new Map<string, AccessOverviewRow[]>();
  const platform: AccessOverviewRow[] = [];
  const otherSystem: AccessOverviewRow[] = [];
  for (const row of rows) {
    if (row.system) {
      (isShownSystemRow(row) ? platform : otherSystem).push(row);
      continue;
    }
    const app = appName(row) || unnamedApp;
    apps.set(app, [...(apps.get(app) ?? []), row]);
  }
  return {
    apps: [...apps.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([app, list]) => ({ app, rows: list.sort(byLabel) })),
    platform: platform.sort(byLabel),
    otherSystem: otherSystem.sort(byLabel),
  };
}
