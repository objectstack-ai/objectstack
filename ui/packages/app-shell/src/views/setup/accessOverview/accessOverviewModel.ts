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
import {
  defaultVisibilityReach,
  detailMasterOf,
  isCompanySharingModel,
  isCustomSharingModel,
  narrowsDefaultVisibility,
  widensDefaultVisibility,
  type ObjectDefaultVisibilityUnavailability,
} from '@objectstack/spec/data';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import type { AccessWordKey } from '../accessVocabularyWords.js';
import type { AccessOverviewCopyKey } from './accessOverviewCopy.js';

/** The server's answer, as the client types it. */
type DescribeAccessOverview = ReturnType<ObjectStackAdapter['getClient']>['security']['describeAccessOverview'];
export type AccessOverviewAnswer = Awaited<ReturnType<DescribeAccessOverview>>;

/** An object as the shell's metadata serves it: only the keys read here. */
export interface ServedObject {
  name: string;
  label?: string;
  sharingModel?: string;
  /** The fields, read only for a detail's master (`detailMasterOf`). */
  fields?: unknown;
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
  /**
   * Who sees its records by default: the door's served value when the door
   * answered for it, otherwise the object read's declaration (unset reads as
   * `private`, ADR-0090 D1).
   */
  sharingModel: string;
  /** The default visibility door's entry, when the door answered for this object. */
  visibility?: DefaultVisibilityEntry;
  /** A platform object: folded under "N more system objects" unless a non-default position uses it. */
  system: boolean;
  /** No listed position reads it: only an administrator can. */
  adminOnly: boolean;
}

/** Whether an object is the platform's own (`sys_` objects). */
export function isSystemObject(name: string): boolean {
  return name.startsWith('sys_');
}

/** The key that says an object's record-sharing default: the served access word, or the page's own for a detail. */
export function sharingCopyKey(sharingModel: string): AccessOverviewCopyKey | AccessWordKey {
  if (sharingModel === 'controlled_by_parent') return 'owd.controlled_by_parent';
  return isCustomSharingModel(sharingModel) ? `value.${sharingModel}` : 'value.private';
}

/**
 * The overview's rows, labelled, sorted by label. `visibility` is the default
 * visibility door's answer: a row it names shows the door's served value and
 * carries its entry.
 */
export function overviewRows(
  answer: AccessOverviewAnswer,
  objects: readonly ServedObject[],
  visibility?: ReadonlyMap<string, DefaultVisibilityEntry>,
): AccessOverviewRow[] {
  const byName = new Map(objects.filter((o) => o && typeof o.name === 'string').map((o) => [o.name, o]));
  return answer.objects
    .map((entry) => {
      const served = byName.get(entry.object);
      const label = typeof served?.label === 'string' && served.label ? served.label : entry.object;
      const packageId = served?.packageId ?? served?._packageId;
      const door = visibility?.get(entry.object);
      return {
        object: entry.object,
        label,
        packageId: typeof packageId === 'string' && packageId ? packageId : undefined,
        positions: [...entry.positions],
        exceptionHolderCount: entry.exceptionHolderCount,
        sharingModel: door
          ? door.effective
          : typeof served?.sharingModel === 'string' && served.sharingModel ? served.sharingModel : 'private',
        ...(door ? { visibility: door } : {}),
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

/**
 * What tells an object apart from the others under its label (objectstack#44018):
 * its app's name, or its API name when the app has two objects under one label
 * or has no name. An object whose label is its own is not in the map.
 */
export function sharedLabelSources(
  rows: readonly AccessOverviewRow[],
  appName: (row: AccessOverviewRow) => string,
): Map<string, string> {
  const byLabel = new Map<string, AccessOverviewRow[]>();
  for (const row of rows) byLabel.set(row.label, [...(byLabel.get(row.label) ?? []), row]);
  const out = new Map<string, string>();
  for (const same of byLabel.values()) {
    if (same.length < 2) continue;
    for (const row of same) {
      const app = appName(row);
      const alone = app !== '' && same.every((other) => other === row || appName(other) !== app);
      out.set(row.object, alone ? app : row.object);
    }
  }
  return out;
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

// ── [ADR-0168 D3.1] the default visibility door ─────────────────────────────

/**
 * One object's entry as the default visibility door answers it
 * (`GET`/`PUT /security/object-default-visibility`): the value served, the
 * app's value, whether the organization's difference is in force, whether the
 * object takes one and, when it does not, why. The page reads these; it never
 * derives them from the object read.
 */
export interface DefaultVisibilityEntry {
  object: string;
  /** The value served: one an object can take, or `controlled_by_parent`. */
  effective: string;
  /** The app's current value. */
  appDefault: string;
  adjusted: boolean;
  adjustable: boolean;
  reason?: ObjectDefaultVisibilityUnavailability;
}

/** The door's path under the API base. */
export const DEFAULT_VISIBILITY_PATH = '/security/object-default-visibility';

const REASONS: readonly ObjectDefaultVisibilityUnavailability[] = ['platform_object', 'controlled_by_parent', 'no_owner_field'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One entry off the wire, or `undefined` when the shape is not the door's. */
function entryOf(raw: unknown): DefaultVisibilityEntry | undefined {
  if (!isRecord(raw) || typeof raw.object !== 'string' || typeof raw.effective !== 'string' || typeof raw.appDefault !== 'string') {
    return undefined;
  }
  const reason = REASONS.find((r) => r === raw.reason);
  return {
    object: raw.object,
    effective: raw.effective,
    appDefault: raw.appDefault,
    adjusted: raw.adjusted === true,
    adjustable: raw.adjustable === true,
    ...(reason !== undefined ? { reason } : {}),
  };
}

/** The envelope's `data`, or the body itself when it carries none. */
function dataOf(json: unknown): unknown {
  return isRecord(json) && 'data' in json ? json.data : json;
}

/** The read form's entries (`{ objects }`), keyed by object. */
export function defaultVisibilityEntriesOf(json: unknown): Map<string, DefaultVisibilityEntry> {
  const data = dataOf(json);
  const list = isRecord(data) && Array.isArray(data.objects) ? data.objects : [];
  const out = new Map<string, DefaultVisibilityEntry>();
  for (const raw of list) {
    const entry = entryOf(raw);
    if (entry) out.set(entry.object, entry);
  }
  return out;
}

/** The write's answer: the object's entry after the save. */
export function defaultVisibilityEntryOf(json: unknown): DefaultVisibilityEntry | undefined {
  return entryOf(dataOf(json));
}

/** Whether going from `from` to `to` lets more members see records, or more members edit them: the door's own comparison. */
export function isWidening(from: string, to: string): boolean {
  return isCustomSharingModel(to) && widensDefaultVisibility(from, to);
}

/** Whether going from `from` to `to` takes seeing or editing from members. A change can widen one and tighten the other. */
export function isTightening(from: string, to: string): boolean {
  return isCustomSharingModel(to) && narrowsDefaultVisibility(from, to);
}

/**
 * What a widening from `from` to `to` gives members, for the words that name
 * it: `'edit'` where only editing widens, `'see'` for every other pair.
 */
export function wideningCopyKind(from: string, to: string): 'see' | 'edit' {
  const before = defaultVisibilityReach(from);
  const after = defaultVisibilityReach(to);
  return after.read <= before.read && after.write > before.write ? 'edit' : 'see';
}

/**
 * Whether the door asks for the widening to be confirmed: `400
 * VALIDATION_FAILED` naming the `confirmWidening` field. The page answers it
 * with its own confirm step; the server's sentence is never shown.
 */
export function isConfirmationRequired(status: number, json: unknown): boolean {
  if (status !== 400 || !isRecord(json)) return false;
  const error = isRecord(json.error) ? json.error : json;
  if (error.code !== 'VALIDATION_FAILED') return false;
  const details = isRecord(error.details) ? error.details : undefined;
  const fields = Array.isArray(details?.fields) ? details.fields : Array.isArray(error.fields) ? error.fields : [];
  return fields.some((f) => isRecord(f) && f.field === 'confirmWidening');
}

/** The sentence that says why an object takes no adjustment. */
export function unavailabilityCopyKey(reason: ObjectDefaultVisibilityUnavailability): AccessOverviewCopyKey {
  switch (reason) {
    case 'controlled_by_parent':
      return 'owd.reason.controlled_by_parent';
    case 'no_owner_field':
      return 'owd.reason.no_owner_field';
    default:
      return 'owd.platform';
  }
}

/** A detail's master, as its served definition names it (`detailMasterOf`, `@objectstack/spec/data`). */
export function masterOf(objects: readonly ServedObject[], object: string): string | undefined {
  return detailMasterOf(objects.find((o) => o?.name === object));
}

/** The objects that follow `master`: its `controlled_by_parent` details. */
export function detailsOf(objects: readonly ServedObject[], master: string): ServedObject[] {
  return objects.filter((o) => o && o.sharingModel === 'controlled_by_parent' && detailMasterOf(o) === master);
}

/**
 * The consequence sentences the change dialog says (ADR-0168 S3 (c), S5 (c)),
 * as copy keys, for a change from `from` to `to`. A widening also says that
 * external members and the guest are not affected (R11). With "own company" on
 * either side, who sees and who edits are said apart, each where it changes.
 */
export function changeSentenceKeys(from: string, to: string): AccessOverviewCopyKey[] {
  if (from === to || !isCustomSharingModel(to)) return [];
  const before = defaultVisibilityReach(from);
  const after = defaultVisibilityReach(to);
  if (after.read === 0) return ['owd.change.toPrivate'];
  if (before.read === 2 && after.read === 2 && after.write === 0) return ['owd.change.toPublicRead'];
  if (isCompanySharingModel(from) || isCompanySharingModel(to)) {
    return [
      ...(after.read !== before.read ? [after.read === 1 ? 'owd.change.seeCompany' as const : 'owd.change.seeEveryone' as const] : []),
      ...(after.write !== before.write ? [(['owd.change.editOwner', 'owd.change.editCompany', 'owd.change.editEveryone'] as const)[after.write]] : []),
      ...(isWidening(from, to) ? ['owd.change.external' as const] : []),
    ];
  }
  const said: AccessOverviewCopyKey = after.write === 0
    ? 'owd.change.widenRead'
    : before.read === 2 ? 'owd.change.widenEditFromRead' : 'owd.change.widenEdit';
  return [said, 'owd.change.external'];
}
