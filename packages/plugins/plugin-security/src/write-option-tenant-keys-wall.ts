// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write's tenant options never reach past the caller's organization wall
 * (ADR-0095 D1) — the plain door's half of the rule the app-automation
 * elevation's wall already holds (`app-automation-organization-wall.ts`).
 *
 * ## The rule
 *
 * A write's option bag carries two driver pass-through tenant keys,
 * `tenantId` and `tenantIds`, and an explicit one wins the driver's scope
 * under every verdict (`buildDriverOptions`, `@objectstack/objectql`): for an
 * insert it is the organization the new row lands in, for an update or a
 * delete the organization the statement is scoped to. The bag a before-hook
 * leaves — set, replaced or handed back — is the one the engine builds the
 * driver's options from, after every middleware has run. So the plain door
 * installs, on every ordinary write it admits, the check the engine asks at
 * each driver bag it builds (`OperationContext.driverTenantScopeCheck`):
 *
 * - keys inside the caller's wall pass as they are;
 * - a key naming an organization the wall does not admit, or one that clears
 *   the scope (`null`, `''`, any value that is not an organization id, a
 *   `tenantIds` that is not an array of them), REFUSES the write — `403
 *   PERMISSION_DENIED` — before any driver runs. It is never narrowed in
 *   silence: a write that cannot go where it was told to does not go
 *   somewhere else and report success.
 *
 * Where the engine asks:
 *
 * - on an insert's landing (the build that names where its rows land), about
 *   EVERY explicit key, because this bound opts in
 *   (`judgesEveryExplicitKey`): the scope the engine projects for the call is
 *   the live caller's, and the caller's wall can be narrower — an
 *   on-behalf-of insert is bounded by the delegator's memberships too;
 * - on every other write (update, delete, purge), only about keys beyond the
 *   scope the engine projects for the call itself (the active organization;
 *   under `group`, the memberships), so the common write is never judged.
 *
 * ## The wall
 *
 * The caller's own Layer 0 verdict for the operation — the one the read side
 * computes, so every exemption stays where it is decided: a platform operator
 * crossing on a posture-permitting object, an object outside the tenancy
 * machinery and the `single` posture answer `none`, which bounds nothing. For
 * an on-behalf-of write it is the intersection with the delegator's verdict
 * (ADR-0090 D10). A predicate write reuses the verdict the middleware
 * recorded for its predicate; an insert and a by-id write record none, so
 * theirs is worked out here, over the permission sets the door already
 * resolved.
 */

import { TenantLayer0VerdictSchema, type TenantLayer0Verdict } from '@objectstack/spec/security';
import { PermissionDeniedError } from './errors.js';

/** The write verbs whose option bag the engine hands its driver. */
const WRITE_BAG_VERBS: ReadonlySet<string> = new Set(['insert', 'update', 'delete', 'purge']);

/**
 * The judgement the engine asks (`DriverTenantScopeCheck`, `@objectstack/objectql`),
 * with the opt-in its insert landing build reads (`judgesEveryExplicitKey`).
 */
interface DriverTenantScopeCheckLike {
  judge(asked: { tenantId?: unknown; tenantIds?: unknown }): { tenantId?: unknown; tenantIds?: unknown };
  readonly judgesEveryExplicitKey?: boolean;
}

/** The operation members this module reads and writes. */
export interface WriteOptionTenantKeysOperation {
  object?: unknown;
  operation?: unknown;
  ast?: unknown;
  tenantLayer0Verdict?: unknown;
  driverTenantScopeCheck?: DriverTenantScopeCheckLike;
}

/** Does this operation hand its driver an option bag a write's wall must bound? */
export function bindsWriteOptionTenantKeys(operation: unknown): boolean {
  return typeof operation === 'string' && WRITE_BAG_VERBS.has(operation);
}

/** The organizations a verdict admits, or `undefined` where it walls nothing. */
function admittedOrganizations(verdict: TenantLayer0Verdict): ReadonlySet<string> | undefined {
  if (verdict.kind === 'organization') return new Set([verdict.organizationId]);
  if (verdict.kind === 'organizations') return new Set(verdict.organizationIds);
  if (verdict.kind === 'deny') return new Set();
  return undefined;
}

const isOrganization = (id: unknown): id is string => typeof id === 'string' && id !== '';

/**
 * A bag's `tenantIds`, read once by index into a plain array, so what is
 * judged is what is handed on. A value that is not an array is returned as is.
 */
function plainTenantIds(tenantIds: unknown): unknown {
  if (!Array.isArray(tenantIds)) return tenantIds;
  const length = tenantIds.length;
  const copy: unknown[] = [];
  for (let i = 0; i < length; i++) copy.push(tenantIds[i]);
  return copy;
}

/** Do the keys reach past `admitted` — name an organization outside it, or clear the scope? */
function reachesPast(asked: { tenantId?: unknown; tenantIds?: unknown }, admitted: ReadonlySet<string>): boolean {
  const { tenantId, tenantIds } = asked;
  if (tenantId !== undefined && !(isOrganization(tenantId) && admitted.has(tenantId))) return true;
  if (tenantIds !== undefined) {
    if (!Array.isArray(tenantIds)) return true;
    for (const id of tenantIds) if (!(isOrganization(id) && admitted.has(id))) return true;
  }
  return false;
}

/** The refusal of a write whose option bag reaches past the caller's organization wall. */
function optionTenantKeysRefusal(object: string, operation: string): PermissionDeniedError {
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} on '${object}' names, in its options, an organization scope ` +
      'the caller may not write in.',
    { operation, object },
    `[ADR-0095 D1] A write's tenant options (\`tenantId\`, \`tenantIds\`) are held to the caller's organization ` +
      `wall where the engine builds the driver's options, after every before-hook: this ${operation} on ` +
      `'${object}' asked for an organization the caller's Layer 0 does not admit, or cleared the scope, and is ` +
      'refused rather than narrowed. System contexts, and platform operators on posture-permitting objects, ' +
      'are unaffected.',
  );
}

/**
 * Install the bound on an ordinary write's option bag: `verdict` is the
 * caller's wall for the operation (see the module header). Composed after a
 * check another layer installed, never in place of it. It opts in to being
 * asked about every explicit key on an insert's landing.
 */
export function installWriteOptionTenantKeysWall(opCtx: WriteOptionTenantKeysOperation, verdict: TenantLayer0Verdict): void {
  const operation = typeof opCtx.operation === 'string' ? opCtx.operation : '';
  if (!WRITE_BAG_VERBS.has(operation)) return;
  const admitted = admittedOrganizations(verdict);
  if (admitted === undefined) return;
  const object = typeof opCtx.object === 'string' ? opCtx.object : '';
  const prior = opCtx.driverTenantScopeCheck;
  opCtx.driverTenantScopeCheck = {
    judgesEveryExplicitKey: true,
    judge(handed) {
      const before = prior ? prior.judge(handed) : handed;
      // Judged, and handed on, as one plain copy, each key read once.
      const asked = { tenantId: before.tenantId, tenantIds: plainTenantIds(before.tenantIds) };
      if (reachesPast(asked, admitted)) throw optionTenantKeysRefusal(object, operation);
      return asked;
    },
  };
}

/**
 * The caller's wall for a write: the verdict the middleware recorded for a
 * predicate write's predicate where it parses, else the caller's own Layer 0,
 * intersected with the delegator's for an on-behalf-of write (`delegator` is
 * `null` for a write made for nobody else).
 */
export async function writeOptionTenantKeysVerdict(
  opCtx: WriteOptionTenantKeysOperation,
  caller: () => Promise<TenantLayer0Verdict>,
  delegator: (() => Promise<TenantLayer0Verdict>) | null,
  intersect: (a: TenantLayer0Verdict, b: TenantLayer0Verdict) => TenantLayer0Verdict,
): Promise<TenantLayer0Verdict> {
  if (opCtx.ast) {
    const recorded = TenantLayer0VerdictSchema.safeParse(opCtx.tenantLayer0Verdict);
    if (recorded.success) return recorded.data;
  }
  const own = await caller();
  return delegator === null ? own : intersect(own, await delegator());
}
