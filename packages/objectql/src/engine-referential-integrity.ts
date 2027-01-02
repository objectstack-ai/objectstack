// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 10] Two referential-integrity bodies of `ObjectQL`, moved out
 * of `engine.ts` whole: `assertReferencesResolve` (the write path's #4441
 * reference check: a caller-supplied id in a reference field must name a row
 * of its target) and `masterDetailHeadersCallerReads` (#22519: which
 * master-detail headers the caller's own read door returns), with
 * `isEmptyReferenceValue`, the module helper only the first of them calls.
 *
 * A MOVE, not a redesign. Each exported function below is the body of the
 * `ObjectQL` method of the same name as it stood, re-indented one level and
 * otherwise unedited: the same system-caller exit, the same `readonly` and
 * caller-supplied skips, the same master-detail branch, the same one-`find`
 * read door and the same warning when that read fails. Each method's
 * docblock stays on the method in `engine.ts`, which is still the contract.
 * `isEmptyReferenceValue` moves with its docblock, byte for byte, and is not
 * exported. [#28881] Since the move, the system-caller exit keeps the check for
 * a flow run's elevated write (the method's docblock, Scope).
 *
 * What stays in the class: `referenceExists`, `resolveMasterDetailParent` and
 * `resolveMasterDetailParents`, which read the private static
 * `referenceCheckContext` and hold an erased query-options site; the bodies
 * that call a module helper `engine.ts` still needs elsewhere
 * (`settleMasterDetailLanding`, `resolvePreviewParents`,
 * `resolvePredicateRelated`, `resolveOneHopRelated`); and
 * `callerReadableReferenceExists`, `materializeParentHeader` and
 * `masterDeclaredFields`, whose bodies are no longer than the host literal
 * moving them would cost.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts`, applied per method as
 * `engine-compatibility-api.ts` applies it. The class keeps both methods with
 * name, modifiers, signature, docblock and position, and each body is one
 * literal of exactly the {@link ReferentialIntegrityHost} members that method
 * reads, plus a `.call`. The one field a body reads (`logger`) goes as a
 * GETTER, so the read happens when the body makes it, as it did. The methods
 * they call (`find`, `callerReadableReferenceExists`, `referenceExists`) go as
 * late-bound closures over the instance, so a double or spy set on the engine
 * is still the one a call reaches.
 *
 * This module imports the engine only as a TYPE, so there is no module cycle
 * at run time, and nothing re-exports it, so the published surface does not
 * move.
 *
 * [#30053 codemod] A PRIVATE method's docblock has since moved here,
 * onto its function (`--hand-docs`, split by #30415),
 * and the class keeps none for it; a public or protected method's docblock
 * stays on the class, the contract, and its function keeps the placeholder.
 */

import { referenceTargetOf, resolveInjectedColumnProvenance, type EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { askedByAWrite, isUserBanInForce, isVouchedReference, keepsFlowWriteReferenceCheck, USER_BAN_FIELDS } from '@objectstack/core';
import { declaresServerFault } from '@objectstack/types';
import { DatasourceUnavailableError } from './driver-connect-errors.js';
import { ValidationError, buildFieldError } from './validation/record-validator.js';
import { staticReadonlyInsertSubject } from './validation/rule-validator.js';
import { servedAsStored } from './engine-top-level.js';
import { treeParentGuard } from './tree-parent-cycle.js';
import { carriesOwningCompany } from './owning-company-stamp.js';
import type { ObjectQL } from './engine.js';

/**
 * The `ObjectQL` members the functions below read — every one of them, and no
 * other; each function's `this` is the `Pick` of the members IT reads. Each is
 * typed AS the class member (an indexed access on the class), so a change to a
 * member's type on the class is a change here too, and naming a member the
 * class does not have is a compile error. See the module header for which
 * member is a getter.
 */
export interface ReferentialIntegrityHost {
  readonly logger: ObjectQL['logger'];
  find: ObjectQL['find'];
  callerReadableReferenceExists: ObjectQL['callerReadableReferenceExists'];
  callerReadableReferenceRow: ObjectQL['callerReadableReferenceRow'];
  referenceExists: ObjectQL['referenceExists'];
  referenceRow: ObjectQL['referenceRow'];
}

/**
 * [#42785] Did a read fail with a fault its thrower declared to be the
 * server's? Either the declared envelope (`declaresServerFault`), or the
 * engine's own {@link DatasourceUnavailableError} (503), named by class, which
 * is what a plugin driver's server fault arrives as.
 */
export function isDeclaredReadFault(err: unknown): boolean {
  return declaresServerFault(err) || err instanceof DatasourceUnavailableError;
}

/**
 * [#42785] The caller's read of a referenced record failed with a declared
 * fault of the server's ({@link isDeclaredReadFault}), so nothing was learned
 * about the record.
 *
 * Thrown only by {@link masterDetailHeadersCallerReads}, only to a caller that
 * asked for it (`faults: 'throw'`), and only as far as
 * {@link assertReferencesResolve}, which re-raises `fault` itself. A class of
 * its own so that check can tell it from a failed EXISTENCE probe, which still
 * fails open.
 */
export class ReferenceReadFault extends Error {
  constructor(readonly fault: unknown) {
    super('the caller\'s read of the referenced record failed');
    this.name = 'ReferenceReadFault';
  }
}

/**
 * The caller is an assistant, and its read of a referenced record was refused
 * because the object is marked private, by the assistant's ceiling alone: the
 * person it acts for could read the object. The security layer judged that and
 * marked its refusal (`details.reason`, `agent-private-object.ts` in
 * `@objectstack/plugin-security`); `message` is its sentence. Refused before
 * any row was read, so it says nothing about the record the write named.
 *
 * Thrown where {@link ReferenceReadFault} is, and as far. The record is still
 * one the caller does not read, so the write is refused as it was; only the
 * sentence differs.
 */
export class ReferenceReadClosedToAssistant extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ReferenceReadClosedToAssistant';
  }
}

/** The security layer's sentence on a refusal it marked `agent_private_object`, or `undefined`. */
function closedToAssistantReason(err: unknown): string | undefined {
  const refusal = err as { message?: unknown; details?: { reason?: unknown } | null } | null | undefined;
  return refusal?.details?.reason === 'agent_private_object' && typeof refusal.message === 'string' ? refusal.message : undefined;
}

/**
 * [#4441] "The caller did not name a record here."
 *
 * `null` / `undefined` / `''` mean NO LINK — exactly what
 * `deleteBehavior: 'set_null'` writes — and an empty array is the multi-value
 * spelling of the same thing. None of them is an id to resolve.
 */
function isEmptyReferenceValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true;
  if (Array.isArray(v)) return v.length === 0 || v.every((e) => e === null || e === undefined || e === '');
  return false;
}

/**
 * [#29029] The reference types whose target a non-system write may name only
 * when the caller's own read door returns it: `master_detail` (#22519),
 * `lookup` and `user` (ruling records 6573561091 and 6663849489), and `tree`,
 * whose parent is held to the writer's own read as every other reference is
 * (maintainer's ruling of 2026-12-28). A target the caller cannot read answers
 * `reference_not_found`, exactly as a target that exists nowhere.
 */
const CALLER_READ_REFERENCE_TYPES: ReadonlySet<string> = new Set(['master_detail', 'lookup', 'user', 'tree']);

/**
 * [#46116] The reference types a stored computed field reads through as the
 * link stands, on a write that is not a system write (ADR-0079, addendum of
 * 2026-12-27; the loader is `resolveOneHopRelated`). Every write that set such
 * a link was held to its writer's own read, by the reference check above.
 *
 * `tree` is not among them: its parent is held to the writer's own read from
 * the maintainer's ruling of 2026-12-28 on, so a parent that was stored
 * earlier may be one its writer's read does not return. A hop through a type
 * this set does not name reads only the rows the writer's own read returns,
 * so a type added later is read that way until it is named here.
 */
const READ_AS_THE_LINK_STANDS: ReadonlySet<string> = new Set(['master_detail', 'lookup', 'user']);

/** Whether a stored computed field reads a hop through a reference of `type` as the link stands ({@link READ_AS_THE_LINK_STANDS}). */
export function storedHopReadsLinkAsItStands(type: unknown): boolean {
  return typeof type === 'string' && READ_AS_THE_LINK_STANDS.has(type) && CALLER_READ_REFERENCE_TYPES.has(type);
}

/**
 * [#29029] Whether this write's reference check ({@link assertReferencesResolve})
 * runs BEFORE the record's validation rules. A write that is not a system
 * write: yes — a reference its caller cannot read answers
 * `reference_not_found`, whatever a rule would answer. A system write keeps
 * the order it had, the rules first and then the check, so its answer is the
 * one it gave before (ruling of record 6663849489). The one predicate every
 * write door and the validate preview read, so the order cannot differ
 * between them.
 */
export function referencesCheckedBeforeRules(context: unknown): boolean {
  return !(context as { isSystem?: unknown } | null | undefined)?.isSystem;
}

/** One reference value a write names, as {@link referencesTheCallerNames} answers it. */
interface NamedReference {
  name: string;
  def: any;
  target: string;
  value: unknown;
  /** Whether the caller's own read door is asked for it. */
  callerReads: boolean;
}

/**
 * The reference values of `data` that are the caller's to answer for, one by
 * one: which fields, which values and through which door. The one place that
 * decides it, read by {@link assertReferencesResolve} and by
 * {@link NamedReferenceReads}, so the two cannot name different values. The
 * exit for a system write is the caller's, before this is asked.
 */
function* referencesTheCallerNames(
  schema: any,
  data: Record<string, unknown>,
  supplied: Record<string, unknown> | null | undefined,
  context: any,
  update: boolean,
  wallJudgesOrganization: boolean,
): Generator<NamedReference> {
  const fields = schema?.fields;
  if (!fields) return;
  const systemWrite = Boolean(context?.isSystem);

  for (const name of Object.keys(fields)) {
    // [#4441, narrowing kept by #4743] A `readonly` field is never the
    // caller's to answer for — BY CONSTRUCTION, not by exemption.
    //
    // This check answers for exactly one thing: "the reference the CALLER
    // named". `stripReadonlyFields` removes a non-system caller's value from
    // a readonly field before the write — on BOTH write paths since #14147
    // moved the create-side strip into this engine and deleted the boundary
    // copy it used to live in. So a value still sitting in one at
    // this point was minted by the PLATFORM — outside this check's own stated
    // scope, whatever it happens to hold. That argument stands on its own and
    // depends on no particular field: deleting the `continue` would start
    // rejecting the platform's own writes, which is why it is recorded here
    // (AGENTS.md PD #13) rather than left to be re-derived.
    //
    // Historical note, kept because it is how the narrowing was FOUND (the
    // dogfood gate, not reasoning) and because the audit next door re-scoped
    // itself on its removal: `sys_metadata_history.recorded_by` is a
    // `Field.lookup('sys_user', { readonly: true })` that the metadata
    // repository once filled with `actor ?? 'system'` — a SENTINEL STRING,
    // not a user id, on a write carrying no `isSystem`; checking it rejected
    // ordinary metadata authoring (package create / publish / clone). #4556
    // replaced that sentinel with NULL, so no platform write puts a non-id in
    // a reference column any more. The narrowing survives it unchanged
    // because it never rested on it — but #4551's blanket audit skip did, and
    // #4743/#5719 duly re-scoped that one (see `inspectDanglingReferences`).
    //
    // This does NOT weaken #4441: the fields the issue names —
    // `sys_position_permission_set.permission_set_id` and
    // `showcase_task.project` — are ordinary author-facing lookups with no
    // `readonly`, and both stay enforced (pinned in the unit suite).
    //
    // The one readonly value the strip does NOT remove from a non-system
    // caller is the platform tenant column on a create of an object the
    // create-side strip does not judge (`staticReadonlyInsertSubject`): a
    // `sys_` object or a platform-internal `managedBy` bucket. There the
    // value is the caller's and is stored as sent, so it is judged like any
    // lookup the caller names ({@link suppliedTenantColumnKeptOnCreate}).
    //
    // [ADR-0117] The other one is the owning company on a create, which the
    // create-side strip leaves to the caller: judged like any lookup too
    // ({@link suppliedOwningCompanyKeptOnCreate}).
    if (fields[name]?.readonly === true
      && !suppliedTenantColumnKeptOnCreate(schema, name, data, supplied, systemWrite, wallJudgesOrganization)
      && !suppliedOwningCompanyKeptOnCreate(schema, name, data, supplied, systemWrite, update)) continue;
    // Only a value the CALLER actually supplied is theirs to answer for.
    //
    // Key presence is not enough: a form serializes an unpicked control as
    // an explicit `null`, and `applyFieldDefaults` then fills it from
    // `defaultValue` — including the `current_user` token (#2706). The key is
    // in the payload, but the ID that lands is the PLATFORM's, so validating
    // it would report a server-derived value as the caller's bad reference
    // (and reject a perfectly ordinary insert against a driver that has no
    // `sys_user` row for the acting principal).
    //
    // So the value read for the check comes from the post-normalization
    // `data` (multi-value strings are already split by then), while WHETHER
    // to check is decided by the caller's own raw value being non-empty.
    if (!supplied || isEmptyReferenceValue((supplied as Record<string, unknown>)[name])) continue;
    if (!(name in data)) continue;
    const def = fields[name];
    const target = referenceTargetOf(def);
    if (!target) continue;
    const raw = (data as Record<string, unknown>)[name];
    const values = Array.isArray(raw) ? raw : [raw];
    for (const v of values) {
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'object') continue;
      // [#22519, #29029] A master-detail header, a lookup target, a user and a
      // tree parent must also be one the caller can read — except the one value a service
      // verb vouches for on its own write: a record the same call authorized
      // and created (`vouchForReference`, @objectstack/core). Its existence is
      // still probed; nothing else on the write is admitted by it.
      const callerReads = CALLER_READ_REFERENCE_TYPES.has(def?.type)
        && !isVouchedReference(context, schema?.name, name, v);
      yield { name, def, target, value: v, callerReads };
    }
  }
}

/**
 * [#29062, #29029] Of `refused`, the values this write ADDS: every one but a
 * value that each row the write lands on already stores, as this caller may
 * read those rows ({@link storedReferencesCallerReads}). An insert has no
 * stored rows, so every value stays.
 */
async function referencesTheWriteAdds<T extends { name: string; value: unknown }>(
  host: Pick<ReferentialIntegrityHost, 'find' | 'logger'>,
  schema: any,
  refused: ReadonlyArray<T>,
  storedRows: StoredReferenceRows | undefined,
  context: any,
): Promise<T[]> {
  const storedAsStored = storedRows ? (await storedRows() ?? []).filter(isRow) : [];
  const stored = storedAsStored.length === 0
    ? storedAsStored
    : await storedReferencesCallerReads.call(host, schema?.name, storedAsStored, [...new Set(refused.map((r) => r.name))], context);
  return refused
    .filter((r) => stored.length === 0 || !stored.every((row) => storedReferenceIds(row[r.name]).has(String(r.value))));
}

/**
 * [#4441] Referential integrity on the WRITE path: a `lookup` (or any
 * reference-typed field) may not be given an id that exists in no row of the
 * object it declares.
 *
 * The field metadata is unambiguous — `{"type":"lookup","required":true,
 * "reference":"sys_permission_set"}` — and the DELETE side already reasons
 * about the edge (`deleteBehavior: 'set_null'`). Only the insert side never
 * checked, so `POST /data/sys_position_permission_set
 * {"permission_set_id":"ps_does_not_exist_at_all"}` created the row.
 *
 * On the RBAC link tables that is a security-surface record that resolves to
 * nothing: an administrator auditing permissions sees a binding whose target
 * cannot be inspected, and the audience-anchor gate had to resolve that very
 * set to evaluate the grant — so a dangling row was an unevaluable gate input,
 * not merely an untidy one. (That gate and `sys_position_permission_set` are
 * retired since C3 stage 8; the check stands for the link tables that remain.)
 *
 * ## Scope, deliberately narrow
 *
 * - **Caller-supplied keys only.** Server stamps (`owner_id`,
 *   `organization_id`, `created_by`/`updated_by`) are lookups too; they are
 *   written by hooks and middleware, not by the request, and re-validating
 *   them here would turn a platform stamp into a caller-facing rejection.
 *   The one platform column a caller's value can still reach the row in is
 *   the tenant column on a create the readonly strip does not judge (a
 *   `sys_` object, a platform-internal `managedBy` bucket): that value is the
 *   caller's, and where no organization wall judged it (`wallJudgesOrganization`)
 *   it is checked like any lookup the caller names
 *   ({@link suppliedTenantColumnKeptOnCreate}).
 * - **Non-system writes only**, like every other write-path guard in this
 *   engine (`stripReadonlyFields` — which since #14147 runs on the create
 *   path as well as the update one — and `stripRuntimeOwnedFields`). Seed
 *   replay,
 *   package install and boot-time provisioning legitimately write rows in an
 *   order that resolves only once the batch completes; failing them closed
 *   would turn an ordering detail into a boot failure. This leaves a real
 *   residual — an `isSystem` caller can still write a dangling reference —
 *   which is recorded on the issue rather than silently accepted.
 *   [#28881] ⛔ Except a flow run's elevated write (`runAs: 'system'`):
 *   its context carries the flow-write mark (`keepsFlowWriteReferenceCheck`,
 *   `@objectstack/core`, set by `resolveRunDataContext` in
 *   service-automation) and is checked like a user write. Its elevation is
 *   for authorization (other people's rows, past RLS and FLS), never for a
 *   link to a row that does not exist, and it keeps every authorization
 *   exemption `isSystem` gives it. A write it sets off (a hook's `ctx.api`,
 *   its `sudo()`, a cascade leg) spreads that context and is checked as
 *   the flow's own.
 * - **Empty values are not references.** `null` / `undefined` / `''` mean
 *   "no link", which is what `deleteBehavior: 'set_null'` produces.
 * - **Already-expanded objects are skipped.** A read round-trip can hand back
 *   `{id, name, …}` in the slot; that is not an id write.
 * - **A value the row already stores is not the write's (#29062).** The
 *   check judges only the references a write ADDS. An update's `storedRows`
 *   (the by-id prior row; a predicate update's matched rows) forgive a
 *   refused value, or a multi-valued member, that every one of those rows
 *   already holds: an edit form carries the whole record back, and a stored
 *   id that has since stopped resolving (the delete walk leaves a `user`
 *   value in place, `DELETE_SEMANTICS_REFERENCE_TYPES`) is not the editor's
 *   to answer for. A value new to any of the rows is refused as before, and
 *   an insert has no stored rows, so every value it supplies is judged.
 *   [#29029] The stored rows are compared as the caller may read them
 *   ({@link storedReferencesCallerReads}): a column the caller cannot read
 *   holds no stored value for it, so it forgives nothing, and the answer is
 *   the same whatever the column holds. A system write compares them as
 *   stored, as before.
 *
 * ## Why the existence probe bypasses RLS — and why it keeps the tenant wall
 *
 * Existence is a fact about the database, not about the caller's ROW-LEVEL
 * visibility — the same distinction the #4435 existence probe turns on. So
 * the existence probe ({@link referenceExists}) is elevated: `isSystem`
 * bypasses RBAC, RLS and FLS. Whether a NON-system caller may name the row is
 * the separate question the next section answers, and it is asked first, of
 * the caller's own read door, for every reference type.
 *
 * That argument is about visibility, never about TENANCY, and the elevation
 * is therefore `sudo()`-shaped — `{ ...context, isSystem: true }`, see
 * {@link referenceExists} — not a bare `{ isSystem: true }` (#19808). The
 * bare spelling carried no `tenantId`, so the probe spanned every
 * organization: an org-bound caller could store a reference to another
 * organization's row, and could tell "exists in another organization" (the
 * write committed) from "exists nowhere" (refused) — a cross-tenant existence
 * oracle. With the caller's context spread first, `buildDriverOptions`
 * forwards its `tenantId` to the driver, a row stamped with another
 * organization is not found, and both cases answer the same
 * `reference_not_found`. The tenancy exemptions stay where they are decided:
 * `buildDriverOptions` withholds `tenantId` for a `tenancy.enabled: false`
 * (platform-global) object and for a federated one, so a reference to either
 * still resolves from an org-bound caller. A row with no organization is no
 * tenant's (ADR-0131 D1): the driver's scope is the organization equality,
 * with no `IS NULL` arm, so an org-bound caller's probe does not find one.
 *
 * ## A non-system caller may name only a row its own read door returns (#22519, #29029)
 *
 * A `master_detail`, `lookup`, `user` or `tree` value a non-system caller supplies
 * must name a row the caller's own read door returns; a write naming a row
 * the caller cannot read answers exactly what a write naming a row that
 * exists nowhere answers: `reference_not_found`. So for each of them the
 * caller's read door is asked first ({@link callerReadableReferenceExists}),
 * then the elevated, tenant-kept existence probe for a row it returned. A
 * multi-valued field is judged per member: one unreadable member refuses the
 * write. Nothing upstream of this check settles it: ADR-0055 §3 gates a
 * detail write on its header (master edit) only for a `controlled_by_parent`
 * detail, and nothing gates a lookup on its target, so an elevated probe
 * alone would let a caller bind its row to a row it has no access to, and
 * tell "exists" apart from "exists nowhere". #22519 (ruling A) set the rule
 * for `master_detail`; ruling records 6573561091 and 6663849489 extended it
 * to `lookup` and `user` as the default, with no field-level opt-out, and the
 * maintainer's ruling of 2026-12-28 to `tree`. A system caller keeps the
 * exemption above (its read door returns every row), and a value the row
 * already stores is not judged again (#29062).
 *
 * One value is not the caller's choice: a reference a service verb vouches for
 * on its own write (`vouchForReference`, `@objectstack/core`), naming a record
 * the same call authorized and created — the file-attachments writer's
 * `sys_attachment.file_id`, inserted as the caller after its own attach check.
 * For exactly that object, field and id the caller's read door is not asked;
 * the elevated, tenant-kept existence probe still is. Every other value, field
 * and object on the write is judged as above, and the mark comes from no
 * request: it is a symbol-keyed context property no body, query or stored row
 * can spell.
 *
 * Fails OPEN when the target cannot be checked (unregistered object, no
 * driver, a probe that throws): an integrity check that cannot run must not
 * invent a rejection, and the alternative — refusing every write to an object
 * whose target lives on an unreachable datasource — converts a connectivity
 * problem into data loss. A caller's read door that fails is the exception:
 * it did not return the row, so the row is missing for that caller, for a
 * `master_detail`, `lookup`, `user` or `tree` value alike
 * (see {@link masterDetailHeadersCallerReads}).
 *
 * [#42785] Except a read that failed with a DECLARED server fault, the form in
 * which a driver reports that the database refused the statement. The write is
 * still refused, never admitted, but with that fault: "no such record" would
 * send the caller looking for a record that may well exist. An access refusal,
 * or any error that declares no server fault, still answers
 * `reference_not_found`, so an unreadable record stays indistinguishable from
 * an absent one.
 *
 * One access refusal keeps that answer and changes its words: the one only an
 * assistant's ceiling gave ({@link ReferenceReadClosedToAssistant}). It closes
 * the whole object, so every id of it is answered with the same sentence.
 */
export async function assertReferencesResolve(
  this: Pick<ReferentialIntegrityHost, 'logger' | 'find' | 'callerReadableReferenceExists' | 'callerReadableReferenceRow' | 'referenceExists' | 'referenceRow'>,
  schema: any,
  data: Record<string, unknown> | null | undefined,
  supplied: Record<string, unknown> | null | undefined,
  context: any,
  msgCtx?: { locale?: string; translate?: any; objectName?: string },
  storedRows?: StoredReferenceRows,
  wallJudgesOrganization?: boolean,
  treeLoops?: () => Promise<void>,
): Promise<void> {
  // [#43730] An update's new `tree` parent must not put a record under itself.
  // Judged at every exit below that refuses no `tree` value, the system exit
  // included, because a system write is judged too. An insert has no stored
  // rows and is judged by its own batch (`engine-insert.ts`); the update
  // preview hands in its own judgement, over the rows it accepted before.
  const judgeTreeLoops = treeLoops ?? (async () => {
    if (!storedRows) return;
    const treeParents = treeParentGuard(schema, (object, query) => this.find(object, query), context, msgCtx as any);
    if (!treeParents || !data || !treeParents.sets(data)) return;
    const rows = (await storedRows() ?? []).filter(isRow);
    await treeParents.judge(data, rows.map((stored) => ({ id: stored.id, stored })));
  });
  // [#28881] A system caller is exempt, except a flow run's elevated write:
  // its elevation is for authorization, and it keeps this check (see
  // `keepsFlowWriteReferenceCheck`, @objectstack/core).
  const systemWrite = Boolean(context?.isSystem);
  if (systemWrite && !keepsFlowWriteReferenceCheck(context)) return judgeTreeLoops();
  const fields = schema?.fields;
  if (!fields || !data) return;

  const refused: Array<{ name: string; def: any; value: unknown; target: string; code?: 'reference_user_banned'; fault?: unknown; closedReason?: string }> = [];
  for (const { name, def, target, value: v, callerReads } of referencesTheCallerNames(schema, data, supplied, context, storedRows !== undefined, wallJudgesOrganization === true)) {
    if (def?.type !== 'master_detail' && target === BAN_CHECKED_USER_OBJECT) {
      // [#30205] One probe answers both: the row's existence and its ban.
      // [#29029] The caller's read door comes first: a user it does not
      // return answers as one that exists nowhere, and its ban is not read.
      let row: Awaited<ReturnType<typeof this.referenceRow>>;
      try {
        row = callerReads
          ? await this.callerReadableReferenceRow(target, v, context, USER_BAN_FIELDS)
          : await this.referenceRow(target, v, context, USER_BAN_FIELDS);
      } catch (err) {
        if (err instanceof ReferenceReadFault) {
          refused.push({ name, def, value: v, target, fault: err.fault });
          continue;
        }
        if (err instanceof ReferenceReadClosedToAssistant) {
          refused.push({ name, def, value: v, target, closedReason: err.message });
          continue;
        }
        // Fails open like the existence probe: a check that cannot run refuses nothing.
        this.logger?.warn?.('the reference check could not read the referenced user — neither its existence nor its ban was checked', {
          object: target, field: name, error: err instanceof Error ? err.message : String(err),
        });
        row = null;
      }
      if (row === false) refused.push({ name, def, value: v, target });
      // adr0112-ok: D6 — a field-addressed FieldErrorCode; this entry becomes `{ field, code }` below
      else if (row !== null && isUserBanInForce(row)) refused.push({ name, def, value: v, target, code: 'reference_user_banned' });
      continue;
    }
    let resolved: boolean | null;
    try {
      resolved = callerReads
        ? await this.callerReadableReferenceExists(target, v, context)
        : await this.referenceExists(target, v, context);
    } catch (err) {
      if (err instanceof ReferenceReadClosedToAssistant) {
        refused.push({ name, def, value: v, target, closedReason: err.message });
        continue;
      }
      if (!(err instanceof ReferenceReadFault)) throw err;
      refused.push({ name, def, value: v, target, fault: err.fault });
      continue;
    }
    if (resolved === false) refused.push({ name, def, value: v, target });
  }
  if (refused.length === 0) return judgeTreeLoops();
  // [#29062] A refused value every row this write lands on already stores
  // is not a reference the write ADDS, so it is not this caller's to answer
  // for. The stored rows are read only now, once a probe has refused.
  // [#29029] …and only as this caller may read them
  // ({@link storedReferencesCallerReads}): the update's reference forgiveness
  // compares only stored values the caller may read, so a column it cannot
  // read forgives nothing, and its value is refused like any other.
  const standing = await referencesTheWriteAdds(this, schema, refused, storedRows, context);
  // A parent refused here, or one whose read failed, is not judged for a loop.
  if (!standing.some((r) => r.def?.type === 'tree')) await judgeTreeLoops();
  // [#42785] A value whose read failed is not known to be missing: the fault
  // answers for the write, after the forgiveness above, so a write that only
  // repeats a stored reference is not refused for a target it cannot read.
  const unread = standing.find((r) => r.fault !== undefined);
  if (unread) throw unread.fault;
  const failures = standing
    .map((r) => buildFieldError(
      {
        field: r.name,
        code: r.code ?? 'reference_not_found',
        def: r.def,
        value: String(r.value),
        constraint: { target: r.target },
        ...(r.closedReason !== undefined
          ? { messageKey: 'reference_closed_to_assistant', messageParams: { reason: r.closedReason } }
          : {}),
      },
      msgCtx as any,
    ));
  if (failures.length > 0) throw new ValidationError(failures);
}

/**
 * Whether `name` is the platform tenant column holding a value a non-system
 * caller supplied that no readonly strip removed: the one `readonly` value
 * {@link assertReferencesResolve} checks as the caller's reference.
 *
 * All six must hold:
 *
 *  1. `name` is `organization_id` and the object's column is the platform's
 *     (`TENANT_SCOPE_FIELD_DEF`, injected), never an author's own declaration:
 *     an authored `organization_id` keeps whatever its declaration says, and
 *     an authored lookup without `readonly` is checked already. And a column
 *     with storage behind it: a federated object's injected column has none
 *     (`injected-unprovisioned`), so nothing a write names there is stored.
 *  2. The write is not a system write. A system write is exempt from this
 *     check, and a flow run's elevated write, the one system write the check
 *     judges, runs none of the readonly strips: its readonly values stay the
 *     platform's to stamp, as for every object.
 *  3. The create-side strip does not judge the column on this object
 *     ({@link staticReadonlyInsertSubject} answers no subject holding it: the
 *     reserved `sys_` namespace and the platform-internal `managedBy`
 *     buckets, whose own field-write governance the strip does not
 *     pre-empt). Where it does judge it (an app object), a caller's value was
 *     taken, or spared for the organization wall's own verdict, and is not
 *     this check's.
 *  4. The value is on the row. The update-side strip judges every object,
 *     `sys_` included, so a non-system update's supplied value is gone by
 *     now; only a create leaves one.
 *  5. The row holds the very value the caller supplied. A `beforeInsert`
 *     hook that wrote over it stamped the platform's value, which is not the
 *     caller's to answer for, as the readonly skip says.
 *  6. The organization wall has not judged this write's organization
 *     (`wallJudgesOrganization`: the wall's own seam declares it,
 *     `PostHookWriteImageCheck.judgesOrganization`, read by the write and by
 *     its preview). Where the wall is composed with its parts (`isolated`,
 *     `group`) it has already refused every value outside the caller's
 *     organizations, and under `group` it admits any accessible one
 *     (ADR-0105 D5), including one the caller's read door on
 *     `sys_organization` does not return (its row scope serves the active
 *     organization only). That admitted value is the wall's to answer for.
 *     So this check covers what no wall judges: the `single` posture, and a
 *     caller the wall lets cross (the platform operator's seam, which judges
 *     no organization), where it is answered through that caller's own read
 *     door.
 *
 * Checked as the lookup it is (`TENANT_SCOPE_FIELD_DEF` references
 * `sys_organization`): the caller's read door first, then the elevated,
 * tenant-kept existence probe, so an organization that does not exist and
 * one the caller cannot read answer the same `reference_not_found`. An
 * unregistered `sys_organization` fails open, as every target does. The
 * create strip's exclusion is kept as it was: the value is judged, never
 * taken and replaced by the active organization (ADR-0105 D5).
 */
function suppliedTenantColumnKeptOnCreate(
  schema: any,
  name: string,
  data: Record<string, unknown>,
  supplied: Record<string, unknown> | null | undefined,
  systemWrite: boolean,
  wallJudgesOrganization: boolean,
): boolean {
  if (name !== SystemFieldName.ORGANIZATION_ID) return false;
  if (systemWrite) return false;
  if (wallJudgesOrganization) return false;
  if (resolveInjectedColumnProvenance(schema, name) !== 'injected-provisioned') return false;
  const subject = staticReadonlyInsertSubject(schema);
  if (subject && Object.prototype.hasOwnProperty.call(subject.fields, name)) return false;
  if (!supplied || !Object.prototype.hasOwnProperty.call(data, name)) return false;
  const kept = data[name];
  const sent = supplied[name];
  if (kept === null || kept === undefined || typeof kept === 'object') return false;
  if (sent === null || sent === undefined || typeof sent === 'object') return false;
  return String(kept) === String(sent);
}

/**
 * [ADR-0117] Whether `name` is the platform's owning company column holding the
 * value a non-system caller supplied on a create. The create-side strip leaves
 * it on the row ({@link carriesOwningCompany}), so it is the caller's to answer
 * for: a unit that does not exist and one the caller cannot read answer the same
 * `reference_not_found`, before the write says anything about the unit's kind
 * or place (`owning-company-stamp.ts`). On an update the strip has taken the
 * caller's value. A row holding another value than the caller's was written by
 * a hook, which is not the caller's to answer for.
 */
export function suppliedOwningCompanyKeptOnCreate(
  schema: unknown,
  name: string,
  data: Record<string, unknown>,
  supplied: Record<string, unknown> | null | undefined,
  systemWrite: boolean,
  update: boolean,
): boolean {
  if (name !== SystemFieldName.OWNING_COMPANY_ID || systemWrite || update) return false;
  return carriesOwningCompany(schema) && data[name] === supplied?.[name];
}

/**
 * [#30205] The user object whose rows a reference check also asks about a ban.
 *
 * Banning a user leaves the row in place, so the existence probe resolves a
 * banned user like any other, and a write could hand new work to someone who
 * cannot sign in to do it (`POST /data/OBJECT` with `assignee` set to the
 * banned user answered 201). The check refuses that with
 * `reference_user_banned`, on the same terms as `reference_not_found`: only a
 * caller-supplied value, only a value the write ADDS (a row that already holds
 * the banned user stays editable, and is handed over by the transfer
 * instead), never a system write the reference check exempts.
 *
 * The ban columns ride the existence probe's own read (`referenceRow`), so the
 * check costs no read of its own and is read the way the probe reads:
 * elevated inside the caller's tenant, because a ban is a fact about the
 * user, not about what the caller may read. A probe that cannot run refuses
 * nothing, as before, and logs a warning. The caller's read door is asked
 * before the probe, as for every reference value (#29029): a user
 * the caller cannot read answers `reference_not_found`, and its ban is not read.
 */
const BAN_CHECKED_USER_OBJECT = 'sys_user';

/**
 * [#29062] The rows a write lands on, as stored before it, read on demand by
 * {@link assertReferencesResolve}: the by-id update's prior row, or the
 * matched rows of a predicate update. Absent (an insert), every value the
 * caller supplied is the write's own.
 */
export type StoredReferenceRows = () => Promise<ReadonlyArray<Record<string, unknown> | null | undefined> | null>;

function isRow(row: unknown): row is Record<string, unknown> {
  return row !== null && typeof row === 'object';
}

/**
 * [#29029] The stored rows an update's reference forgiveness compares against,
 * as THIS caller may read them: for each of `rows`, only the `fields` the
 * caller's own read door serves for that row exactly as stored
 * ({@link servedAsStored}). One `find` for the batch, under the caller's own
 * context, so every enforcement layer in the middleware chain (RBAC, RLS,
 * sharing, field-level security) answers it, as it answers
 * {@link masterDetailHeadersCallerReads}.
 *
 * A column the caller cannot read — hidden, masked or rewritten for it — is
 * absent from the row returned here, so it holds no stored id and forgives
 * nothing: the value the write names is judged like any other, and the
 * answer does not depend on what the column holds. A row the read door does
 * not return, or a read that fails, keeps no column either; ⛔ never the row
 * as stored. A caller who can read the column keeps the forgiveness: an
 * unchanged stored reference is still accepted.
 *
 * A SYSTEM caller (a flow run's elevated write, the one system write the
 * reference check judges) is answered with `rows` unchanged, as before.
 */
export async function storedReferencesCallerReads(
  this: Pick<ReferentialIntegrityHost, 'find' | 'logger'>,
  object: unknown,
  rows: ReadonlyArray<Record<string, unknown>>,
  fields: ReadonlyArray<string>,
  context: ExecutionContext | undefined,
): Promise<ReadonlyArray<Record<string, unknown>>> {
  if (context?.isSystem) return rows;
  const ids = new Map<string, unknown>();
  for (const row of rows) {
    const id = row.id;
    if (typeof id === 'string' || typeof id === 'number') ids.set(String(id), id);
  }
  const served = new Map<string, Record<string, unknown>>();
  if (typeof object === 'string' && object && ids.size > 0) {
    const values = [...ids.values()];
    try {
      const found = await this.find(object, {
        where: { id: values.length === 1 ? values[0] : { $in: values } },
        fields: ['id', ...fields],
        context,
      } as EngineQueryOptions) as Array<Record<string, unknown>>;
      for (const row of Array.isArray(found) ? found : []) {
        if (isRow(row) && row.id != null && ids.has(String(row.id))) served.set(String(row.id), row);
      }
    } catch (err) {
      this.logger?.warn?.('the caller\'s read of the stored record failed — its stored references forgive nothing', {
        object, error: err,
      });
    }
  }
  return rows.map((row) => {
    const view = row.id != null ? served.get(String(row.id)) : undefined;
    const kept: Record<string, unknown> = {};
    if (!view) return kept;
    for (const field of fields) {
      if (Object.prototype.hasOwnProperty.call(view, field) && Object.prototype.hasOwnProperty.call(row, field)
        && servedAsStored(view[field], row[field])) {
        kept[field] = row[field];
      }
    }
    return kept;
  });
}

/** The ids a stored reference value holds: each member of a multi-valued one, or the one scalar. */
function storedReferenceIds(value: unknown): ReadonlySet<string> {
  const members = Array.isArray(value) ? value : [value];
  const ids = new Set<string>();
  for (const m of members) if (typeof m === 'string' || typeof m === 'number') ids.add(String(m));
  return ids;
}

/**
 * The payload whose references {@link assertReferencesResolve} judges, for the
 * engine's own referential write to one link that holds several records
 * (`OperationContext.referentialClear`): of that link, only the members
 * `stored` does not hold. The clear writes the remaining members back and a
 * restore's re-link writes them beside the restored one, and neither asks a
 * right on the holder (ruling record 8033782226), so those members are not
 * asked of the caller's read either. A member that was not stored, and every
 * other field, is judged as on any update.
 */
export function referencesBesideStoredMembers(
  data: Record<string, unknown>,
  stored: Readonly<Record<string, unknown>> | null | undefined,
  field: string | undefined,
): Record<string, unknown> {
  const members = field === undefined ? undefined : data[field];
  if (field === undefined || !Array.isArray(members)) return data;
  const held = storedReferenceIds(stored?.[field]);
  return { ...data, [field]: members.filter((member) => !held.has(String(member))) };
}

/**
 * [#22519] Read 1 of the write's master-detail header read: which of `ids`
 * the caller's READ DOOR returns — one `find` for the whole batch, under the
 * caller's own context, so every enforcement layer in the middleware chain
 * (RBAC, RLS, sharing, row scope) answers it, as it answers the preview's
 * first read ({@link resolvePreviewParents}). Projected to `id`: what the
 * header HOLDS is read 2's question, never this one's.
 *
 * A header it does not return binds as a header that exists nowhere binds:
 * the reference check answers `reference_not_found` for it
 * ({@link callerReadableReferenceExists}), and the write's header resolution
 * leaves `parent` unbound for it ({@link resolveMasterDetailParent},
 * {@link resolveMasterDetailParents}). A read that fails — a refusal of the
 * read itself included — returned no header, so every header binds as
 * missing, as the preview binds them and as the write's own failed header
 * read does; ⛔ never as readable. [#42785] The reference check alone asks for
 * `faults: 'throw'`: a DECLARED server fault is then thrown as a
 * {@link ReferenceReadFault} instead of being answered as a missing record,
 * and a refusal only an assistant's ceiling gave as a
 * {@link ReferenceReadClosedToAssistant}, which carries the reason.
 *
 * A SYSTEM caller (seed replay, boot) has no read door to ask: every id goes
 * straight to read 2, and its write resolves exactly as before.
 *
 * [#46524] `shown` asks the same read for one more column and is filled, by id,
 * with what the door served in it. A column the door withholds is not refused
 * and has no entry, and neither has any id of a system caller.
 */
export async function masterDetailHeadersCallerReads(
  this: Pick<ReferentialIntegrityHost, 'find' | 'logger'>,
  master: string,
  ids: ReadonlyArray<unknown>,
  context: ExecutionContext | undefined,
  faults: 'as-missing' | 'throw' = 'as-missing',
  shown?: { readonly field: string; readonly values: Map<string, unknown> },
): Promise<ReadonlySet<string>> {
  const asked = new Map<string, unknown>();
  for (const id of ids) if (id != null) asked.set(String(id), id);
  if (context?.isSystem || asked.size === 0) return new Set(asked.keys());
  // One id is asked by equality, the predicate shape the elevated probe
  // already sends; a batch by `$in`, as read 2 of the batch reads it.
  const values = [...asked.values()];
  try {
    const rows = await this.find(master, {
      where: { id: values.length === 1 ? values[0] : { $in: values } },
      fields: shown ? ['id', shown.field] : ['id'],
      context,
    } as EngineQueryOptions) as Array<Record<string, unknown>>;
    const served = new Set<string>();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.id == null || !asked.has(String(row.id))) continue;
      served.add(String(row.id));
      if (shown && row[shown.field] !== undefined) shown.values.set(String(row.id), row[shown.field]);
    }
    return served;
  } catch (err) {
    if (faults === 'throw' && isDeclaredReadFault(err)) throw new ReferenceReadFault(err);
    this.logger?.warn?.('the caller\'s read of the referenced record failed — it answers as a record that does not exist', {
      object: master, error: err,
    });
    const closed = faults === 'throw' ? closedToAssistantReason(err) : undefined;
    if (closed !== undefined) throw new ReferenceReadClosedToAssistant(closed);
    return new Set();
  }
}

/**
 * [#46116] Where a row stands in the first of `arrays` that holds it, by
 * identity: `-1` for a row none holds. An array is read only when the ones
 * before it do not hold the row, so a later one may not exist yet.
 */
export function rowPositions(...arrays: ReadonlyArray<() => ReadonlyArray<unknown>>): (row: unknown) => number {
  const positions = new WeakMap<ReadonlyArray<unknown>, Map<unknown, number>>();
  return (row) => {
    for (const arrayOf of arrays) {
      const array = arrayOf();
      let known = positions.get(array);
      if (!known || known.size !== array.length) positions.set(array, known = new Map(array.map((one, i) => [one, i])));
      const at = known.get(row);
      if (at !== undefined) return at;
    }
    return -1;
  };
}

/**
 * [#46116] One write, as its reference check is handed it: the payload, the
 * values the caller sent, and the rows it lands on (none for a create).
 */
export interface WriteOfReferences {
  data: Record<string, unknown> | null | undefined;
  supplied: Record<string, unknown> | null | undefined;
  storedRows?: StoredReferenceRows;
  wallJudgesOrganization?: boolean;
}

/** By reference field: the ids a stored computed field's hop reads as records that do not exist. */
export type ReferencesReadAsMissing = ReadonlyMap<string, ReadonlySet<string>>;

/** [#46116] Per row a write computes over: {@link ReferencesReadAsMissing}, set by {@link NamedReferenceReads.over}. */
const readAsMissing = new WeakMap<object, ReferencesReadAsMissing>();

/** [#46116] The linked records `row`'s write reads as records that do not exist; `undefined` where it reads every link as it stands. */
export function referencesReadAsMissing(row: object | null | undefined): ReferencesReadAsMissing | undefined {
  return row ? readAsMissing.get(row) : undefined;
}

/**
 * [#46116] Which linked records the stored computed fields of ONE write read
 * (ADR-0079, addendum of 2026-12-27, item 7).
 *
 * A stored computed field reads its one hop with the platform's rights. A
 * link the write itself sets counts only when its writer may read the linked
 * record: a record the writer's own read does not return is read as a record
 * that does not exist, so the field computes what it computes for an id that
 * names nothing, and the write is answered the same for both. A link that
 * already stands is read as it stands, and so is every link of a system write.
 *
 * "Sets" is the reference check's own word for it, never a second reading of
 * the payload: {@link referencesTheCallerNames} names the values, the
 * writer's own read is the check's (`masterDetailHeadersCallerReads`, asked
 * for `id` alone, so a field the writer may not read changes nothing), and a
 * value every row the write lands on already stores is left out by
 * {@link referencesTheWriteAdds}. So a default, a hook's value for a field
 * the caller left empty, a `readonly` stamp and a vouched reference are read
 * as they stand, as the check does not judge them; a hook's value for a
 * field the caller did send is the caller's, as it is for the check.
 *
 * One of these lives as long as its write. A record is asked of the writer's
 * read once, however many times the write computes.
 */
export class NamedReferenceReads {
  /** By target and id: whether the writer's own read returned the record. */
  private readonly returned = new Map<string, boolean>();

  constructor(
    private readonly host: Pick<ReferentialIntegrityHost, 'find' | 'logger'>,
    private readonly schema: any,
    private readonly context: any,
  ) {}

  /**
   * Note, on each of `records`, the linked records its write reads as missing,
   * and hand `records` back. `writeOf(k)` is the write `records[k]` belongs
   * to; rows of one write hand back the same object. `plan` names the
   * reference fields that are read at all: no other is asked about.
   */
  async over<T extends object>(
    plan: ReadonlyArray<{ hops?: ReadonlyMap<string, unknown> }>,
    records: ReadonlyArray<T>,
    writeOf: (index: number) => WriteOfReferences | undefined,
  ): Promise<ReadonlyArray<T>> {
    if (this.context?.isSystem) return records;
    const hops = new Set<string>();
    for (const entry of plan) for (const field of entry.hops?.keys() ?? []) hops.add(field);
    if (hops.size === 0) return records;

    const named = new Map<WriteOfReferences, NamedReference[]>();
    const writes = records.map((_, k) => writeOf(k));
    for (const write of writes) {
      if (!write?.data || named.has(write)) continue;
      const names: NamedReference[] = [];
      for (const one of referencesTheCallerNames(
        this.schema, write.data, write.supplied, this.context, write.storedRows !== undefined, write.wallJudgesOrganization === true,
      )) {
        // A type outside the set is bound by the loader itself, row by row.
        if (one.callerReads && hops.has(one.name) && storedHopReadsLinkAsItStands(one.def?.type)) names.push(one);
      }
      named.set(write, names);
    }
    await this.ask([...named.values()].flat());

    const missing = new Map<WriteOfReferences, ReferencesReadAsMissing | undefined>();
    for (const [write, names] of named) {
      const unread = names.filter((one) => this.returned.get(keyOf(one)) === false);
      const added = unread.length === 0
        ? unread
        : await referencesTheWriteAdds(this.host, this.schema, unread, write.storedRows, this.context);
      const byField = new Map<string, Set<string>>();
      for (const one of added) {
        if (!byField.has(one.name)) byField.set(one.name, new Set());
        byField.get(one.name)!.add(String(one.value));
      }
      missing.set(write, byField.size > 0 ? byField : undefined);
    }
    records.forEach((record, k) => {
      const write = writes[k];
      const reads = write && missing.get(write);
      if (reads) readAsMissing.set(record, reads);
    });
    return records;
  }

  /** Ask the writer's own read about the records not asked yet: one read per target object. */
  private async ask(names: ReadonlyArray<NamedReference>): Promise<void> {
    const asked = new Map<string, Map<string, unknown>>();
    for (const one of names) {
      if (this.returned.has(keyOf(one))) continue;
      if (!asked.has(one.target)) asked.set(one.target, new Map());
      asked.get(one.target)!.set(String(one.value), one.value);
    }
    for (const [target, ids] of asked) {
      let served: ReadonlySet<string>;
      try {
        // Asked on the write's behalf, as the check asks it.
        served = await askedByAWrite(() => masterDetailHeadersCallerReads.call(this.host, target, [...ids.values()], this.context, 'throw'));
      } catch (err) {
        // [#42785] A declared server fault is the write's answer, as it is the check's.
        if (!(err instanceof ReferenceReadClosedToAssistant)) throw err instanceof ReferenceReadFault ? err.fault : err;
        served = new Set();
      }
      for (const id of ids.keys()) this.returned.set(keyOf({ target, value: id }), served.has(id));
    }
  }
}

function keyOf(one: { target: string; value: unknown }): string {
  return `${one.target}\u0000${String(one.value)}`;
}
