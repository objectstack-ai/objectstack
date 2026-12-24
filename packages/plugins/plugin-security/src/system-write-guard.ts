// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0103 — engine-owned write guard for the `engine-owned` / `append-only`
 * buckets.
 *
 * `managedBy: 'engine-owned'` (and the locked default of `append-only`) mean
 * *engine-owned*: rows a platform service owns end to end
 * (the approval engine, the sharing engine, the job runner, the messaging
 * pipeline, …), written only via
 * `isSystem` / a service `SYSTEM_CTX` / a context-less engine call. Until this
 * guard that promise was enforced by nothing but UI affordances and default
 * permission sets — a wildcard admin could raw-write these rows through the
 * generic data API (ADR-0049 violation), exactly the hole ADR-0092's identity
 * write guard closed for `better-auth`.
 *
 * This is the `engine-owned`/`append-only` counterpart, keyed off the SAME
 * contract the UI and the `apiMethods` reconciliation use —
 * {@link resolveCrudAffordances} — rather than the raw bucket string. An object is
 * engine-owned precisely when its resolved affordances grant no write; a member
 * that opens a verb via `userActions` (e.g. an `append-only` table that permits
 * an amendment) passes this guard and its real authz — the `DelegatedAdminGate`,
 * RLS self-grants, permission sets — adjudicates the principal, unchanged. The
 * admin/user-writable platform tables (the RBAC link tables,
 * `sys_user_preference`, the messaging config grids) live in `system-data` since
 * #3355, a writable-default bucket this guard does not cover at all.
 *
 * A write is USER-CONTEXT when its context carries a real `userId` and is not
 * `isSystem`. `isSystem` and context-less engine/service writes bypass by
 * construction — that is exactly how the legitimate engine writers reach these
 * tables (the messaging service's raw-engine writes carry no session; the
 * metadata-protocol repository threads only a transaction handle; approval /
 * job / sharing services stamp `SYSTEM_CTX`).
 *
 * Denials raise {@link PermissionDeniedError} (HTTP 403), the same sentinel the
 * rest of `SecurityPlugin` throws. `better-auth` is deliberately NOT handled
 * here — it keeps plugin-auth's identity write guard, whose field-whitelist and
 * session-snapshot-refresh semantics differ.
 */

import { resolveCrudAffordances } from '@objectstack/spec/data';
import { PermissionDeniedError } from './errors.js';

/**
 * Buckets whose DEFAULT affordance row is engine-owned (no user writes): the
 * explicit `engine-owned` bucket (ADR-0103) and `append-only`, whose locked
 * audit-log default is engine-owned too. Both are guarded, and any member that
 * opens a verb via `userActions` passes below.
 *
 * `system` used to sit here as well — its locked default made it engine-owned by
 * accident of the v16 additive split, while the 8 objects actually in it all
 * re-opened their writes via `userActions` and so passed this guard anyway. #3355
 * renamed that residue to `system-data` with a WRITABLE default, which puts it
 * with `platform` / `config`: buckets whose default grants the write have nothing
 * for a fail-closed guard to close on, and their authz is adjudicated by the
 * DelegatedAdminGate / RLS / permission sets. Net enforcement change: none — the
 * 8 objects passed before and pass now, for the same resolved-affordance reason.
 *
 * `synced` (ADR-0153 D4) joins them: rows a pull copies from a connector or a
 * federated source, read-only to members. The pull writes as the system and
 * passes by construction. Unlike the other two, `userActions` cannot open a
 * verb on it — {@link resolveCrudAffordances} keeps its four writes closed
 * (`MANAGED_BY_WRITE_LOCKED_BUCKETS`), so the affordance check below refuses
 * every member write to it, an administrator's included.
 */
export const ENGINE_OWNED_BUCKETS: ReadonlySet<string> = new Set(['engine-owned', 'append-only', 'synced']);

/**
 * Engine write operation → the {@link resolveCrudAffordances} flag it needs.
 * Read ops (`find`/`findOne`/`count`/`aggregate`/…) are absent and always pass.
 * Aligned with the `DelegatedAdminGate` governed-operation set and the registry's
 * `MANAGED_WRITE_VERB_AFFORDANCE`.
 *
 * ⚠️ This is the UI-intent axis (verb → *affordance*), NOT the API-tightening
 * axis. What the automatic API *admits* is decided by the verb → *primitive*
 * derivation in `@objectstack/spec/data` (`resolveEffectiveApiMethods`, #3391) —
 * a separate table on a separate axis (ADR-0103). Merging the two is deferred to
 * the enum-shrink (P2 of #3391); keep them distinct until then.
 */
const WRITE_OP_AFFORDANCE: Record<string, 'create' | 'edit' | 'delete'> = {
  insert: 'create',
  update: 'edit',
  upsert: 'edit',
  transfer: 'edit',
  delete: 'delete',
  purge: 'delete',
  restore: 'delete',
};

/** Minimal shape read off a registered schema. */
export interface EngineOwnedSchemaLike {
  name?: string;
  managedBy?: string;
  userActions?: unknown;
}

/**
 * A write is user-context when it carries a real user and is not system
 * elevated. Context-less engine calls (no session) and `isSystem` plugin/system
 * writes both bypass by construction.
 */
function isUserContextWrite(context: any): boolean {
  return Boolean(context?.userId) && context?.isSystem !== true;
}

/**
 * [#40712] The engine's own `set_null` referential clear, as the engine hands
 * it on the operation (`OperationContext.referentialClear`, set by objectql's
 * `update()` from its module-private referential-clear option and from
 * nothing a caller or a hook's `ctx.api` write can carry). Ruling record
 * 7879607008 (option A): deleting a row an operator may delete clears every
 * optional lookup that points at it, and on an `engine-owned` table that
 * clear is integrity maintenance, not the operator's write to that table —
 * the same reading the #12597 ruling gave the object-level CRUD check.
 *
 * Admitted only when all hold:
 *  - the verb is `update` (a cascade DELETE of child rows is data
 *    destruction and stays refused, as #12597 left it; no insert);
 *  - the bucket is `engine-owned`: an `append-only` row is never rewritten,
 *    and a `synced` row is the source's, which the next pull rewrites;
 *  - the patch writes that one lookup and nothing else (see
 *    {@link fieldsBesideReferentialWrite}).
 *
 * ⛔ Never the `__referentialFieldClear` CONTEXT key: a write a hook issues
 * through `ctx.api` during the cleanup inherits it, and must still meet this
 * guard as the user write it is. What the rest of the middleware asks of this
 * write is {@link isBareReferentialWrite}'s to say.
 */
export interface EngineReferentialClear {
  /** The delete walk's clear, or the recycle-bin restore's re-link of it (and that re-link's undo). */
  readonly kind: 'clear' | 'relink';
  readonly id: string;
  readonly field: string;
  /** What the engine wrote to `field`. */
  readonly value: unknown;
}

/**
 * The part of an update's patch that is NOT the engine's referential write:
 * `{}` when the patch is that one lookup and nothing else, the other fields when
 * something in front of this middleware added some, and `undefined` when the
 * operation is not the engine's referential write at all, i.e. when every field
 * of it is the caller's.
 *
 * The engine's own is one key at one value: the lookup named on the operation,
 * on the row named there, still holding what the engine wrote. Every other
 * field is judged as the caller's write.
 */
export function fieldsBesideReferentialWrite(
  operation: string,
  clear: EngineReferentialClear | undefined,
  data: unknown,
): Record<string, unknown> | undefined {
  if (operation !== 'update' || !clear) return undefined;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const { id, ...patch } = data as Record<string, unknown>;
  if (id !== undefined && String(id) !== clear.id) return undefined;
  if (!Object.prototype.hasOwnProperty.call(patch, clear.field) || !Object.is(patch[clear.field], clear.value)) return undefined;
  delete patch[clear.field];
  return patch;
}

/**
 * [ruling record 8033782226] Is this operation the engine's own referential
 * write: the `set_null` delete walk's clear of one lookup, or the recycle-bin
 * restore's re-link of it (and that re-link's undo)?
 *
 * Deleting a record is the act the person was authorized for; that a link
 * pointing at it empties follows from the author's `deleteBehavior`, and asks
 * the person for no right on the record that holds the link. So the
 * authorization middleware skips every check that asks what the CALLER may do
 * to the holder (the object grant, a required capability, the row scope of a
 * policy's `using`, edit access to the parent document, field-level security,
 * the ownership-transfer grant), and record sharing skips its by-id gate. What
 * judges the ROW stays: the organization wall, a declared `check`, the
 * engine-owned bucket below, validation rules, a required link, app hooks.
 *
 * True only for an `update` that carries the engine's mark on the OPERATION
 * and writes that one lookup and nothing else. With another field beside it
 * every one of those checks runs, and the ones that read the patch field by
 * field leave the lookup out ({@link fieldsBesideReferentialWrite}).
 *
 * ⛔ Never the `__referentialFieldClear` CONTEXT key: it is an execution
 * context's, so it says nothing about which operation carries it.
 */
export function isBareReferentialWrite(
  operation: string,
  clear: EngineReferentialClear | undefined,
  data: unknown,
): boolean {
  const beside = fieldsBesideReferentialWrite(operation, clear, data);
  return beside !== undefined && Object.keys(beside).length === 0;
}

function isAdmittedReferentialClear(
  bucket: string,
  operation: string,
  clear: EngineReferentialClear | undefined,
  data: unknown,
): boolean {
  return bucket === 'engine-owned' && isBareReferentialWrite(operation, clear, data);
}

/**
 * Fail-closed on a user-context generic write to an engine-owned
 * `engine-owned`/`append-only`/`synced` object. No-op for: reads, non-engine-owned
 * buckets, system/context-less writes, and objects whose `userActions` open the
 * verb.
 *
 * @param schema     the registered schema (or undefined — unknown objects pass)
 * @param operation  the engine operation (`insert`/`update`/`delete`/…)
 * @param context    the operation execution context
 * @param write      [#40712] the operation's engine-issued referential clear and
 *                   its patch — see {@link isAdmittedReferentialClear}. Absent on
 *                   every path but the engine middleware's own.
 */
export function assertEngineOwnedWriteAllowed(
  schema: EngineOwnedSchemaLike | undefined | null,
  operation: string,
  context: any,
  write?: { referentialClear?: EngineReferentialClear; data?: unknown },
): void {
  const bucket = schema?.managedBy;
  if (!bucket || !ENGINE_OWNED_BUCKETS.has(bucket)) return;

  const need = WRITE_OP_AFFORDANCE[operation];
  if (!need) return; // read / non-write op

  if (!isUserContextWrite(context)) return; // isSystem or context-less → bypass

  const affordances = resolveCrudAffordances(schema as any);
  if (affordances[need]) return; // userActions opened it → writable set

  if (isAdmittedReferentialClear(bucket, operation, write?.referentialClear, write?.data)) return;

  if (bucket === 'synced') {
    throw new PermissionDeniedError(
      `[Security] Access denied: '${schema?.name ?? 'object'}' is synced ` +
        `(managedBy:'synced', ADR-0153) — direct ${operation} via the data API is disabled. ` +
        `Its rows are copied from their source by a pull, which would keep or overwrite the change; ` +
        `change the source through a declared action instead, and the next pull brings it home.`,
      { operation, object: schema?.name, managedBy: bucket },
    );
  }

  throw new PermissionDeniedError(
    `[Security] Access denied: '${schema?.name ?? 'object'}' is engine-owned ` +
      `(managedBy:'${bucket}', ADR-0103) — direct ${operation} via the data API is disabled. ` +
      `These rows are written only by their owning platform service; interact via the ` +
      `object's domain actions instead.`,
    { operation, object: schema?.name, managedBy: bucket },
  );
}
