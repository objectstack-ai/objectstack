// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets, phase 2 (objectstack#41801, ADR-0168 D3.3): the one
 * write an adjustment makes — the edited set, WHOLE, to the server's door
 * `PUT /api/v1/security/permission-sets/:name/adjustment[?package=][&dryRun=true]`
 * with `{ permissionSet, confirmWidening?, note? }`. The server works out the
 * cells that differ from the app's set and stores them as the pair's
 * `permission_extension` row; content equal to the app's deletes it (全部恢复).
 * ⛔ Never the app's `permission` item, never the row through the generic
 * metadata doors, never a difference worked out here.
 *
 * A dry run answers without writing, so the save dialog can say what the
 * server found. `400 VALIDATION_FAILED` on `confirmWidening` is the confirm
 * step (widened cells and holders in `error.details`); any other refusal keeps
 * the server's sentence and, when it names one, the cell's `path`. A save that
 * breaks an approval flow's step answers it as `advisories`. The door
 * has no SDK method, so it is called as the clone door is
 * (`metadata-admin/permission-set-clone.ts`).
 */

import { actionErrorDetail } from '@object-ui/core';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { readSaveAdvisories, type RuntimeAuthoringIssue } from '@object-ui/data-objectstack';
import { apiBase } from '../../../utils/apiBase.js';
import type { AdjustmentCell, AdjustmentCellKind } from './permissionSetAdjustment.js';
import { adjustableContentOf } from './permissionSetAdjustment.js';
import type { SetDefinition } from './permissionSetsModel.js';

/** A cell a request changes, as the door names it (`PermissionSetAdjustmentChangeSchema`). */
export interface AdjustmentChange {
  kind: AdjustmentCellKind;
  target: string;
  cell?: string;
  from?: unknown;
  to?: unknown;
}

/** Who holds the set, as the door describes them (`PermissionSetAdjustmentHoldersSchema`). */
export interface AdjustmentHolders {
  anchors: Array<'everyone' | 'guest'>;
  guestDoorRequested: boolean;
  /** `null`: no count is a fact for this caller. */
  externalMembers: { held: boolean; positions: Array<{ position: string; people: number }> } | null;
  delegatedAdmins: { assignable: boolean; scopes: Array<{ permissionSet: string; package: string | null }> };
}

export type AdjustmentOutcome =
  | {
      kind: 'saved';
      outcome: 'saved' | 'deleted' | 'unchanged';
      cells: AdjustmentCell[];
      widened: AdjustmentChange[];
      holders: AdjustmentHolders | null;
      /** A dry run's answer: nothing was written. */
      dryRun: boolean;
      /** What the saved change breaks, present only when something. */
      advisories?: RuntimeAuthoringIssue[];
    }
  | { kind: 'confirm'; message: string; widened: AdjustmentChange[]; holders: AdjustmentHolders | null }
  | { kind: 'refused'; message: string; status: number; code?: string; reason?: string; path?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function changesOf(value: unknown): AdjustmentChange[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.kind === 'string' && typeof c.target === 'string')
    .map((c) => ({
      kind: c.kind as AdjustmentCellKind,
      target: c.target as string,
      ...(typeof c.cell === 'string' ? { cell: c.cell } : {}),
      ...('from' in c ? { from: c.from } : {}),
      ...('to' in c ? { to: c.to } : {}),
    }));
}

function holdersOf(value: unknown): AdjustmentHolders | null {
  if (!isRecord(value)) return null;
  const ext = value.externalMembers;
  const del = isRecord(value.delegatedAdmins) ? value.delegatedAdmins : {};
  return {
    anchors: (Array.isArray(value.anchors) ? value.anchors : []).filter((a): a is 'everyone' | 'guest' => a === 'everyone' || a === 'guest'),
    guestDoorRequested: value.guestDoorRequested === true,
    externalMembers: isRecord(ext)
      ? {
          held: ext.held === true,
          positions: (Array.isArray(ext.positions) ? ext.positions : [])
            .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.position === 'string')
            .map((p) => ({ position: p.position as string, people: typeof p.people === 'number' ? p.people : 0 })),
        }
      : null,
    delegatedAdmins: {
      assignable: del.assignable === true,
      scopes: (Array.isArray(del.scopes) ? del.scopes : [])
        .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.permissionSet === 'string')
        .map((s) => ({ permissionSet: s.permissionSet as string, package: typeof s.package === 'string' ? s.package : null })),
    },
  };
}

function cellsOf(value: unknown): AdjustmentCell[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is AdjustmentCell => isRecord(c) && typeof c.kind === 'string' && typeof c.target === 'string' && typeof c.source === 'string');
}

/** The door's URL for a set (`?package=` names the set's package, for a name more than one package holds). */
export function adjustmentDoorUrl(name: string, packageId?: string | null, dryRun = false): string {
  const params = new URLSearchParams();
  if (packageId) params.set('package', packageId);
  if (dryRun) params.set('dryRun', 'true');
  const qs = params.toString();
  return `${apiBase()}/security/permission-sets/${encodeURIComponent(name)}/adjustment${qs ? `?${qs}` : ''}`;
}

/**
 * Send an edited set to the door. `edited` is the whole set as the page shows
 * it; only its four adjustable maps are sent. `fallback` words a refusal whose
 * answer carried no sentence.
 */
export async function submitAdjustment(
  target: { name: string; packageId?: string | null },
  edited: SetDefinition,
  options: { note?: string; confirmWidening?: boolean; dryRun?: boolean },
  fallback: (status: number) => string,
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = (input, init) =>
    createAuthenticatedFetch()(input, init),
): Promise<AdjustmentOutcome> {
  const note = options.note?.trim();
  const res = await fetchImpl(adjustmentDoorUrl(target.name, target.packageId, options.dryRun === true), {
    method: 'PUT',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    // ⛔ Only the keys the request declares; the door refuses any other.
    body: JSON.stringify({
      permissionSet: adjustableContentOf(edited),
      ...(options.confirmWidening ? { confirmWidening: true } : {}),
      ...(note ? { note } : {}),
    }),
  });
  const json: unknown = await res.json().catch(() => null);
  const error = isRecord(json) && isRecord(json.error) ? json.error : null;
  if (res.ok && !(isRecord(json) && json.success === false)) {
    const data = isRecord(json) && isRecord(json.data) ? json.data : {};
    const advisories = readSaveAdvisories(data);
    const outcome = data.outcome === 'deleted' || data.outcome === 'unchanged' ? data.outcome : 'saved';
    return {
      kind: 'saved',
      outcome,
      cells: cellsOf(data.cells),
      widened: changesOf(data.widened),
      holders: holdersOf(data.holders),
      dryRun: data.dryRun === true,
      ...(advisories.length > 0 ? { advisories } : {}),
    };
  }
  const message = actionErrorDetail(json, fallback(res.status));
  const details = error && isRecord(error.details) ? error.details : {};
  const code = typeof error?.code === 'string' ? error.code : undefined;
  const asksConfirmation =
    code === 'VALIDATION_FAILED' &&
    Array.isArray(details.fields) &&
    details.fields.some((f) => isRecord(f) && f.field === 'confirmWidening');
  if (asksConfirmation) {
    return { kind: 'confirm', message, widened: changesOf(details.widened), holders: holdersOf(details.holders) };
  }
  return {
    kind: 'refused',
    message,
    status: res.status,
    ...(code ? { code } : {}),
    ...(typeof details.reason === 'string' ? { reason: details.reason } : {}),
    ...(typeof details.path === 'string' ? { path: details.path } : {}),
  };
}

/**
 * The cell a refusal's `path` names, as the page addresses cells
 * (`objects.crm_account.allowEdit` → object `crm_account`, cell `allowEdit`;
 * `fields.showcase_project.budget.readable` → field `showcase_project.budget`;
 * `tabPermissions.crm_app`; `systemPermissions`). `null` for a path naming no
 * cell of the four maps.
 */
export function refusedCellOf(path: string | undefined): { kind: AdjustmentCellKind; target: string; cell?: string } | null {
  if (!path) return null;
  const [head, ...rest] = path.split('.');
  if (head === 'objects' && rest.length >= 1) {
    return { kind: 'object', target: rest[0], ...(rest[1] ? { cell: rest[1] } : {}) };
  }
  if (head === 'fields' && rest.length >= 2) {
    return { kind: 'field', target: `${rest[0]}.${rest[1]}`, ...(rest[2] ? { cell: rest[2] } : {}) };
  }
  if (head === 'tabPermissions' && rest.length >= 1) return { kind: 'tab', target: rest[0] };
  if (head === 'systemPermissions' && rest.length >= 1) return { kind: 'systemPermission', target: rest.join('.') };
  return null;
}
