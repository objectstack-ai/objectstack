/**
 * Change Owner in the Console (objectstack#35403): which records offer it, and
 * how its answers read.
 *
 * The direction and the scope are the maintainer's (#35315, rulings 7000556646
 * and 7000907189): a dedicated Change Owner action, not an editable owner
 * field; offered where three facts hold —
 *
 *  1. the object is structurally eligible (the platform injects its
 *     reassignable `owner_id`, and the object does not pin it `readonly`), and
 *  2. the object's switch `userActions.transfer` is on (default: on, off for a
 *     `controlled_by_parent` detail) — both answered by the spec's ONE
 *     resolution, `resolveUserActionTransfer` (`@objectstack/spec/data`), the
 *     same one the server's Change Owner endpoint refuses by; and
 *  3. the caller holds the transfer verdict: the explain engine's `transfer`
 *     operation — on a record, for that record (`useRecordVerdict(...,
 *     'transfer')` in `@object-ui/plugin-detail`, joined to the record page's
 *     one read); on a list, for the object, asked once.
 *
 * ⛔ No permission arithmetic here: the switch is the spec's, the record
 * verdict the server's, and every row of a bulk change is judged by the server
 * again, which reports each row it did not move.
 */

import * as React from 'react';
import { resolveUserActionTransfer, SystemFieldName, type UserActionTransferResolution } from '@objectstack/spec/browser-safe';
import { partitionRowsByPredicate } from '@object-ui/core';
import { SchemaRendererContext, useRowPredicate } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { useRecordVerdict } from '@object-ui/plugin-detail';
import { createAuthenticatedFetch } from '@object-ui/auth';

/** The record's owner column, as the spec names it. */
export const CHANGE_OWNER_FIELD: typeof SystemFieldName.OWNER_ID = SystemFieldName.OWNER_ID;

/** [ADR-0142 D3] The ownership-queue column a queue target is written to. */
export const CHANGE_OWNER_QUEUE_FIELD: typeof SystemFieldName.QUEUE = SystemFieldName.QUEUE;

/** The slice of an object definition Change Owner reads. */
export interface ChangeOwnerObjectDef {
  name?: string;
  label?: unknown;
  fields?: Record<string, unknown> | unknown[];
  [key: string]: unknown;
}

/**
 * The platform's own `owner_id` column (`OWNER_FIELD_DEF`, `@objectstack/spec/data`)
 * without its two texts. Written out here because that entry is not browser-safe;
 * `changeOwner-35403.test.tsx` pins it to the spec's definition.
 */
export const PLATFORM_OWNER_COLUMN: Readonly<Record<string, unknown>> = {
  type: 'lookup',
  reference: 'sys_user',
  required: false,
  readonly: false,
  system: true,
};

/**
 * The served definition with the platform's own `owner_id` left out.
 *
 * `/meta` serves the column the platform adds with its `label` and
 * `description` in the reader's language. The spec compares every key to tell
 * that column from one the author declared, so a translated one reads as the
 * author's, and an external table without an owner column offered an action
 * the server refuses. A definition that does not carry the column means "the
 * platform adds it", which the spec answers the same in every language. A
 * field that differs from the platform's by more than those two texts is the
 * author's and stays.
 *
 * Done here and not in the spec's resolution: its other readers hold the
 * registered definition, which is never translated and which they compare
 * exactly. An author's copy of the whole column with other words cannot be
 * told from a translated one here, and is then not offered.
 */
function withoutPlatformOwnerColumn(objectDef: ChangeOwnerObjectDef): ChangeOwnerObjectDef {
  const served = servedField(objectDef, CHANGE_OWNER_FIELD);
  if (!served) return objectDef;
  const keys = Object.keys(served).filter((key) => key !== 'name' && key !== 'label' && key !== 'description');
  const platforms = keys.length === Object.keys(PLATFORM_OWNER_COLUMN).length
    && keys.every((key) => served[key] === PLATFORM_OWNER_COLUMN[key]);
  if (!platforms) return objectDef;
  if (Array.isArray(objectDef.fields)) {
    return { ...objectDef, fields: objectDef.fields.filter((f) => (f as { name?: unknown } | null)?.name !== CHANGE_OWNER_FIELD) };
  }
  const { [CHANGE_OWNER_FIELD]: _platforms, ...fields } = objectDef.fields as Record<string, unknown>;
  return { ...objectDef, fields };
}

/**
 * Facts 1 and 2: whether the object offers the action at all, and its
 * per-record predicates. An absent definition offers nothing.
 */
export function changeOwnerObjectOffer(objectDef: unknown): UserActionTransferResolution {
  if (!objectDef || typeof objectDef !== 'object') return { enabled: false };
  return resolveUserActionTransfer(withoutPlatformOwnerColumn(objectDef as ChangeOwnerObjectDef));
}

/** The field definition the object serves under `name`, from either `fields` shape. */
function servedField(objectDef: ChangeOwnerObjectDef | null | undefined, name: string): Record<string, unknown> | undefined {
  const fields = objectDef?.fields;
  if (Array.isArray(fields)) {
    const hit = fields.find((f) => (f as { name?: unknown } | null)?.name === name);
    return hit && typeof hit === 'object' ? (hit as Record<string, unknown>) : undefined;
  }
  if (!fields || typeof fields !== 'object') return undefined;
  if (!Object.prototype.hasOwnProperty.call(fields, name)) return undefined;
  const def = (fields as Record<string, unknown>)[name];
  return def && typeof def === 'object' ? (def as Record<string, unknown>) : {};
}

/**
 * Whether a queue is offered as a target: only where the object carries the
 * ownership-queue column (ADR-0142 D3). The server refuses a queue target on
 * any other object.
 */
export function offersQueueTarget(objectDef: ChangeOwnerObjectDef | null | undefined): boolean {
  return servedField(objectDef, CHANGE_OWNER_QUEUE_FIELD) !== undefined;
}

/**
 * The object's own label for its owner field ("Assigned To", "Person", …), as
 * the object serves it, or `undefined` when it serves none (the caller then
 * asks its translation).
 */
export function declaredOwnerLabel(objectDef: ChangeOwnerObjectDef | null | undefined): string | undefined {
  const label = servedField(objectDef, CHANGE_OWNER_FIELD)?.label;
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}

/** The person id a stored or expanded owner value names, or `undefined` for none. */
export function ownerIdOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined;
  if (typeof value === 'number') return String(value);
  const id = (value as { id?: unknown; _id?: unknown } | null | undefined)?.id
    ?? (value as { _id?: unknown } | null | undefined)?._id;
  if (typeof id === 'string') return id || undefined;
  return typeof id === 'number' ? String(id) : undefined;
}

/** A record's id as the endpoint takes it, or `undefined` for a row without one. */
export function recordIdOf(row: unknown): string | undefined {
  const r = row as { id?: unknown; _id?: unknown } | null | undefined;
  const id = r?.id ?? r?._id;
  if (typeof id === 'string') return id || undefined;
  return typeof id === 'number' ? String(id) : undefined;
}

/** What the record page's header reads to draw Change Owner. */
export interface RecordChangeOwnerOffer {
  /** Draw the action: all three facts hold, the third as a definite allow. */
  offered: boolean;
  /** `userActions.transfer.disabledWhen` holds for this record: drawn, not pressable. */
  disabled: boolean;
  /** Whether the record's transfer verdict is worth asking at all (facts 1 and 2). */
  asks: boolean;
}

/**
 * The record page's Change Owner gate. The verdict is read three-state and
 * the action drawn only on a definite allow: an unanswered verdict, a refused
 * read, a deployment that explains nothing, all draw no action — Change Owner
 * exists only where the server says it applies, as the queue Claim beside it.
 * `visibleWhen` fails closed and `disabledWhen` fails soft, as on the CRUD
 * entries (`userActions.edit` / `.delete`) beside it.
 */
export function useRecordChangeOwnerOffer(
  objectDef: ChangeOwnerObjectDef | null | undefined,
  recordId: string | undefined,
  record: Record<string, unknown> | null | undefined,
): RecordChangeOwnerOffer {
  const resolution = React.useMemo(() => changeOwnerObjectOffer(objectDef), [objectDef]);
  const fields = objectDef?.fields as Record<string, unknown> | undefined;
  const visible = useRowPredicate(resolution.predicates?.visibleWhen ?? true, record ?? undefined, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:transfer:visibleWhen',
    fields: fields as never,
  });
  const disabledPred = useRowPredicate(resolution.predicates?.disabledWhen, record ?? undefined, {
    fallback: false,
    warnOnError: true,
    label: 'builtin:transfer:disabledWhen',
    fields: fields as never,
  });
  const asks = resolution.enabled && !!objectDef?.name && !!recordId;
  const verdict = useRecordVerdict(objectDef?.name, recordId, 'transfer', asks);
  return {
    offered: asks && visible && verdict === true,
    disabled: resolution.predicates?.disabledWhen != null && disabledPred,
    asks,
  };
}

/**
 * The object-level `transfer` verdicts a list asks, keyed by principal and
 * object. One question per object per principal, shared by every list that
 * asks it; an unanswered question is not kept, so the next list asks again.
 */
const objectTransferVerdicts = new Map<string, Promise<boolean | undefined>>();
let objectTransferPrincipal: string | null | undefined;

function askObjectTransfer(
  principal: string | null,
  objectName: string,
  apiFetch: typeof fetch | undefined,
): Promise<boolean | undefined> {
  if (objectTransferPrincipal !== principal) {
    objectTransferVerdicts.clear();
    objectTransferPrincipal = principal;
  }
  const key = JSON.stringify([principal, objectName]);
  const known = objectTransferVerdicts.get(key);
  if (known) return known;
  const answer = (async (): Promise<boolean | undefined> => {
    try {
      const res = await (apiFetch ?? createAuthenticatedFetch())('/api/v1/security/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ object: objectName, operation: 'transfer' }),
      });
      if (!res.ok) return undefined;
      const allowed = ((await res.json()) as { allowed?: unknown } | null)?.allowed;
      return typeof allowed === 'boolean' ? allowed : undefined;
    } catch {
      return undefined;
    }
  })();
  objectTransferVerdicts.set(key, answer);
  void answer.then((verdict) => {
    if (verdict === undefined && objectTransferVerdicts.get(key) === answer) objectTransferVerdicts.delete(key);
  });
  return answer;
}

/** Test seam: forget every object-level verdict and the principal they were for. */
export function __clearObjectTransferVerdicts(): void {
  objectTransferVerdicts.clear();
  objectTransferPrincipal = undefined;
}

/**
 * A list's bulk Change Owner gate: facts 1 and 2, and the explain engine's
 * `transfer` verdict for the OBJECT (`POST /security/explain` with no
 * `recordId`), asked once per object — the same engine and operation the
 * record page reads, at the grain a list has. Drawn on a definite allow only,
 * as on the record page. A list asks no record verdict: each selected row is
 * judged by the endpoint, which reports every row it did not move.
 *
 * Asked when the selection bar is reached for, not on first paint: the answer
 * matters only to an entry of the selection bar, so `wanted` (the host's "a
 * selection is open in this list") holds the question back until then — the
 * posture the grid's row verdicts take (`useRecordCrudVerdicts`), so opening a
 * list costs the server no explain read. A verdict already asked for this
 * object and principal is read again at once, without a second request.
 */
export function useListChangeOwnerOffered(
  objectDef: ChangeOwnerObjectDef | null | undefined,
  wanted: boolean,
): boolean {
  const enabled = React.useMemo(() => changeOwnerObjectOffer(objectDef).enabled, [objectDef]);
  return useObjectTransferAllowed(objectDef?.name, enabled && wanted);
}

/**
 * Whether the explain engine allows the caller the `transfer` operation on the
 * OBJECT: `true` on a definite allow only, `false` while `wanted` is off. One
 * question per object and principal, shared by everything that asks it.
 */
export function useObjectTransferAllowed(name: string | undefined, wanted: boolean): boolean {
  const principal = usePermissions().userId;
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const asks = !!name && wanted;
  const [verdict, setVerdict] = React.useState<{ key: string; allowed: boolean | undefined } | null>(null);
  const key = asks ? JSON.stringify([principal, name]) : '';
  React.useEffect(() => {
    if (!asks || !name) return;
    let live = true;
    void askObjectTransfer(principal, name, apiFetch).then((allowed) => {
      if (live) setVerdict({ key, allowed });
    });
    return () => { live = false; };
  }, [asks, name, principal, apiFetch, key]);
  return asks && verdict?.key === key && verdict.allowed === true;
}

/**
 * The selected rows a bulk Change Owner acts on: those the switch's
 * `visibleWhen` admits, evaluated per record and failing closed — the same
 * fold the grid's bulk Delete runs over `userActions.delete.visibleWhen`. The
 * rest are counted, and the dialog says how many it left out.
 */
export function changeOwnerEligibleRows<TRow extends Record<string, unknown>>(
  objectDef: ChangeOwnerObjectDef | null | undefined,
  rows: readonly TRow[],
  scope: Record<string, unknown>,
): { eligible: TRow[]; skipped: number } {
  const visibleWhen = changeOwnerObjectOffer(objectDef).predicates?.visibleWhen;
  return partitionRowsByPredicate(visibleWhen as never, rows, {
    scope,
    fields: objectDef?.fields as never,
    label: 'transfer',
  });
}

/**
 * How a bulk answer reads (objectstack#35403, carried nit N1). The endpoint
 * admits a row whose owner already IS the person picked — an echo — and counts
 * it in `updated`. The dialog does not call such a row moved: its owner did
 * not change. So a row the endpoint did not report as failed reads
 * `unchanged` when the row, as the list read it, already named that person,
 * and `moved` otherwise. A queue target has no person to compare, so every
 * admitted row reads moved.
 */
export function readChangeOwnerReport(
  report: { updated: number; failed: number; failures: ReadonlyArray<{ id: string; code: string; message: string }> },
  rows: ReadonlyArray<Record<string, unknown>>,
  target: { ownerId?: string; queue?: string },
): { moved: number; unchanged: number; failed: number } {
  let unchanged = 0;
  if (target.ownerId !== undefined) {
    const failedIds = new Set(report.failures.map((f) => f.id));
    for (const row of rows) {
      const id = recordIdOf(row);
      if (id === undefined || failedIds.has(id)) continue;
      if (ownerIdOf(row[CHANGE_OWNER_FIELD]) === target.ownerId) unchanged += 1;
    }
  }
  unchanged = Math.min(unchanged, report.updated);
  return { moved: report.updated - unchanged, unchanged, failed: report.failed };
}

/**
 * [objectstack#35315 phase 2] One relationship the dialog may tick: a child
 * object whose reference field to this object declares `transferBehavior:
 * 'cascade'` (`data.changeOwnerCascades`' answer).
 */
export interface ChangeOwnerCascadeCandidate {
  object: string;
  field: string;
  label: string;
  fieldLabel: string;
}

export type ChangeOwnerCascadeState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'failed'; message: string }
  | { phase: 'ready'; candidates: ChangeOwnerCascadeCandidate[] };

/**
 * The cascades the dialog offers as ticks (ruling 7000907189 point 4): "only
 * declared candidates whose child object passes point 1".
 *
 * - Declared, and the child's object facts (structurally eligible, not a
 *   `controlled_by_parent` detail, its switch on): the server's answer,
 *   `GET /data/:object/change-owner/cascades` (`readCascades`), which reads
 *   the registered definitions — the Console holds no full object list here.
 * - The caller's transfer verdict on each child: the explain engine's
 *   `transfer` operation for that OBJECT, asked once per child and principal
 *   through the same cache the list's bulk action uses, and kept only on a
 *   definite allow.
 *
 * ⛔ No verdict is computed here, and the write judges every cascaded row
 * again: a ticked relationship whose rows the caller may not move comes back
 * as refused rows in the report.
 *
 * Asked only while `wanted` (the dialog is open on a person target).
 */
export function useChangeOwnerCascadeCandidates(
  objectName: string | undefined,
  wanted: boolean,
  readCascades: ((object: string) => Promise<{ cascades?: ChangeOwnerCascadeCandidate[] } | null | undefined>) | undefined,
): ChangeOwnerCascadeState {
  const principal = usePermissions().userId;
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const [state, setState] = React.useState<ChangeOwnerCascadeState>({ phase: 'idle' });
  const asks = wanted && !!objectName && !!readCascades;
  React.useEffect(() => {
    if (!asks || !objectName || !readCascades) {
      setState({ phase: 'idle' });
      return;
    }
    let live = true;
    setState({ phase: 'loading' });
    void (async () => {
      try {
        const answer = await readCascades(objectName);
        const declared = Array.isArray(answer?.cascades) ? answer!.cascades : [];
        const verdicts = new Map<string, boolean | undefined>();
        for (const child of new Set(declared.map((c) => c.object))) {
          verdicts.set(child, await askObjectTransfer(principal, child, apiFetch));
        }
        if (live) setState({ phase: 'ready', candidates: declared.filter((c) => verdicts.get(c.object) === true) });
      } catch (err) {
        const message = (err as { message?: unknown } | null)?.message;
        if (live) setState({ phase: 'failed', message: typeof message === 'string' && message ? message : String(err) });
      }
    })();
    return () => { live = false; };
    // `readCascades` is a fresh closure each render; the question is keyed by the object and the principal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, objectName, principal, apiFetch]);
  return state;
}

/** A cascade relationship's key in the dialog's tick set. */
export function cascadeKey(rel: { object: string; field: string }): string {
  return `${rel.object}.${rel.field}`;
}
