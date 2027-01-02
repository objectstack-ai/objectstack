// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25223 cut 10] `SecurityPlugin#explainAccessForCaller`, moved out of
 * `security-plugin.ts`: the `security/explain` answer for a caller — who may
 * explain whom, the explained user's context built and vetted against the
 * caller's organization, and the evaluation through the explain engine with
 * the same internals the middleware uses and with the CALLER as the asker of
 * the record's read.
 *
 * A MOVE, not a redesign. The function below is the body of the method of the
 * same name as it stood, re-indented one level and otherwise unedited: the
 * same target check, the same context build, the same internals handed to
 * the engine in the same order.
 *
 * ## How the moved body reaches the class
 *
 * The shape cuts 1 to 9 used (`security-plugin-object-inputs.ts`, whose header
 * carries the reasoning). The class keeps the public method — the published
 * `dist/*.d.ts` lists its name, docblock and position — and its body is one
 * literal of exactly the {@link ExplainAccessHost} members it reads, plus a
 * `.call`. A method is handed over as a closure that calls it on the plugin
 * at call time, so a test double or spy set on the plugin is still the one
 * the body reaches: the explanation still asks the plugin's set resolution,
 * RLS filters, sharing read filter, write-depth stash, floor decision,
 * controlled-by-parent check, field folds, posture reader and by-id read, and
 * the `security/explain` route and every other caller still reach the method
 * through the plugin. The method was async and the function still is; the
 * method now returns its function's promise.
 *
 * Each field was classified on its own declaration, by the rule cut 1 set.
 * `baselinePermissionSets` is declared `readonly` and goes by VALUE.
 * `delegatedAdminGate`, `permissionEvaluator`, `ql`, `resolveKernelService`
 * and `tenancyPosture` are not (`start()` assigns four of them after
 * construction, and tests replace `permissionEvaluator` on a constructed
 * plugin), so they go as GETTERS, and each read happens when the body makes
 * it. The delegated-admin gate and the evaluator are objects whose own
 * methods the body calls, so no receiver changes. `resolveKernelService` is a
 * function-valued field the body calls through the host, so its receiver is
 * the host and no longer the plugin; the one function ever assigned to it is
 * the arrow function `start()` assigns, which reads no `this`, so the call
 * answers as it did.
 *
 * ## What stays in `security-plugin.ts`, and how it is read
 *
 * Three module-level functions this body reads stay there, exported, and are
 * imported here by value: `requiredCapsForOperation`, which the middleware
 * and the object admissions read too, and the two classifications of a
 * caller-context by-id read, `absentUnderCallerRead` — shared with the write
 * path's step 2.7 — and `unreadableUnderCallerRead`, which is defined and
 * documented beside it (this cut exports both, and changes nothing else in
 * either). Each is read only inside the function body, at call time, never
 * while either module evaluates, so the two-way import is safe under ESM, and
 * the published bundle holds one module. `PermissionSet` and the explain
 * decision types are imported from `@objectstack/spec/security`, the write
 * operation type from `@objectstack/spec/contracts`, `PermissionDeniedError`
 * from `errors.js`, the organization vetting from `@objectstack/core`, and
 * the context build, the explain engine, the delegator's resolution, its
 * organization check and the sharing-depth intersection from
 * `explain-engine.js`, as `security-plugin.ts` imported them; no body that
 * stays there reads the context build, the explain engine, the organization
 * vetting or the explain operation type, so that file no longer imports them.
 *
 * The system-context page anchors the explanation's elevation read on this
 * module's `explainAccessForCaller`, which is where the read now sits, and the
 * delegated-organization pin counts the delegator resolution here.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */
import { askedByAWrite, isExternalAudienceContext, resolveUserAuthzGrants, vetOrganizationClaim, withOwnCompanyDefaultWithheld, withOwnCompanyDefaultWithheldFromTransfer, withoutOperationPrivateKeys } from '@objectstack/core';
import { fixedInnerReadOf } from '@objectstack/spec/data';
import { OWNERSHIP_QUEUE_SERVICE, type AuthoredRowWriteOperation, type IOwnershipQueueService, type RecordDepth } from '@objectstack/spec/contracts';
import { resolveCeilingDepth, resolveRecordDepth, type HierarchyDepthSupport } from './record-depth.js';
import type { ExplainDecision, ExplainOperation, PermissionSet } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { absentUnderCallerRead, readUnlessRefused, requiredCapsForOperation, unreadableUnderCallerRead } from './security-plugin.js';
import { ExplainUserNotFoundError, PermissionDeniedError } from './errors.js';
import { SHARING_RULES_SERVICE } from './access-upgrade-report.js';
import { explainStory, type ExplainStoryHost } from './explain-company.js';
import type { UnitShareAnswer, UnitShareRow } from './explain-unit-shares.js';
import { withEngineTimezone } from './engine-context-timezone.js';
import {
  declaresAllRecords, externalGrantHolder, externalGrantPatch, grantRowPolicySpeaks, type GrantHolder,
} from './external-owd-grant-stamp.js';
import { delegatedSharingReadFilter } from './security-plugin-read-filter.js';
import { delegatedUnitReadAdmission } from './delegated-admin-gate.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';
import { resolveModifyAllRecordAccess } from './security-plugin-sharing-verdicts.js';
import { computedFieldsNotServedWhole, foldComputedFieldReads } from './field-masker.js';
import {
  buildContextForUser,
  delegatedOrganizationRefusal,
  explainAccessForAsker,
  explainRecordsForAsker,
  readSysUserRow,
  resolveDelegatorContext,
} from './explain-engine.js';

/**
 * The `SecurityPlugin` members the functions below read — every one of them,
 * and no other; each function's `this` is the `Pick` of the members IT reads.
 * Each is typed AS the class member (an indexed access on the class), so a
 * change to a member's signature on the class is a change here too, and naming
 * a member the class does not have is a compile error. See the module header
 * for which members are getters.
 */
export interface ExplainAccessHost {
  readonly companyDepth: SecurityPlugin['companyDepth'];
  readonly baselinePermissionSets: SecurityPlugin['baselinePermissionSets'];
  readonly logger: SecurityPlugin['logger'];
  readonly delegatedAdminGate: SecurityPlugin['delegatedAdminGate'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  readonly resolveKernelService: SecurityPlugin['resolveKernelService'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
  canReadObject: SecurityPlugin['canReadObject'];
  checkControlledByParentWrite: SecurityPlugin['checkControlledByParentWrite'];
  collectRLSPolicies: SecurityPlugin['collectRLSPolicies'];
  computeLayeredRlsFilter: SecurityPlugin['computeLayeredRlsFilter'];
  computeQueryGuardFieldPerms: SecurityPlugin['computeQueryGuardFieldPerms'];
  computeReadPartialMaskRules: SecurityPlugin['computeReadPartialMaskRules'];
  computeRlsFilter: SecurityPlugin['computeRlsFilter'];
  foldFieldRequiredPermissions: SecurityPlugin['foldFieldRequiredPermissions'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  pendingApproverUngrantedRead: SecurityPlugin['pendingApproverUngrantedRead'];
  readRowById: SecurityPlugin['readRowById'];
  resolveHopWithheldFields: SecurityPlugin['resolveHopWithheldFields'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  resolvePreImageFloorDrop: SecurityPlugin['resolvePreImageFloorDrop'];
  resolveSharingReadFilter: SecurityPlugin['resolveSharingReadFilter'];
  resolveSharingWriteVerdict: SecurityPlugin['resolveSharingWriteVerdict'];
  resolveWriteScopeForSharing: SecurityPlugin['resolveWriteScopeForSharing'];
}

/**
 * The layered computation's options, as the class declares them: the
 * `RlsFilterOptions` interface stays in `security-plugin.ts`, and the moved
 * body names it exactly as it did.
 */
type RlsFilterOptions = NonNullable<Parameters<SecurityPlugin['computeLayeredRlsFilter']>[4]>;

/**
 * [ADR-0090 D6/D12] Whether `callerContext` may describe ANOTHER user's access:
 * the one caller gate of the explain family, asked by `explain` and by
 * `describeEffectiveAccess` (`security-plugin-effective-access.ts`) alike, so
 * the two cannot disagree about who may read whom.
 *
 * A system caller may. Otherwise the caller holds `manage_users`, or — [ADR-0090
 * D12, amended 2026-10-17] — is the organization administrator of an
 * organization `userId` is a member of (the members whose assignments it
 * creates and removes), or [D12] holds a delegated `adminScope` covering
 * `userId`. Each check fails closed on any error, and each reads the
 * organization the caller's sets were resolved in, never another. It answers
 * `false` for an id no user has, as for one the caller may not manage — and,
 * where only a delegated scope could admit the caller, for a user the caller
 * cannot read: a delegated scope covers no user the caller's own read does
 * not return (`DelegatedAdminGate.scopesCoverUser`), so the delegated answer
 * about such a user does not depend on its existence or memberships. What
 * each caller does about a user that does not exist is decided after it.
 */
export async function mayDescribeAnotherUser(
  this: Pick<ExplainAccessHost, 'delegatedAdminGate' | 'permissionEvaluator' | 'resolvePermissionSetsForContext'>,
  userId: string,
  callerContext?: any,
): Promise<boolean> {
  return (await describableAmong.call(this, [userId], callerContext)).has(userId);
}

/**
 * {@link mayDescribeAnotherUser} for several people at once: those of `userIds`
 * the caller may describe. The caller's own sets and scopes are resolved once
 * for all, and each read names every person.
 */
export async function describableAmong(
  this: Pick<ExplainAccessHost, 'delegatedAdminGate' | 'permissionEvaluator' | 'resolvePermissionSetsForContext'>,
  userIds: readonly string[],
  callerContext?: any,
): Promise<Set<string>> {
  if (callerContext?.isSystem === true) return new Set(userIds);
  const callerSets = await this.resolvePermissionSetsForContext(callerContext).catch(() => []);
  if (this.permissionEvaluator.getSystemPermissions(callerSets).has('manage_users')) return new Set(userIds);
  const gate = this.delegatedAdminGate;
  if (!gate) return new Set();
  const covered = await gate.organizationAdminCoversUsers(callerSets, userIds, callerContext).catch(() => new Set<string>());
  const others = userIds.filter((id) => !covered.has(id));
  if (others.length === 0) return covered;
  const delegated = await gate.scopesCoverUsers(callerSets, others, callerContext).catch(() => new Set<string>());
  return new Set([...covered, ...delegated]);
}

/** The members of the security plugin the explain answer reads. */
type ExplainCallerHost = Pick<ExplainAccessHost, 'companyDepth' | 'baselinePermissionSets' | 'canReadObject' | 'checkControlledByParentWrite' | 'collectRLSPolicies' | 'computeLayeredRlsFilter' | 'computeQueryGuardFieldPerms' | 'computeReadPartialMaskRules' | 'computeRlsFilter' | 'delegatedAdminGate' | 'foldFieldRequiredPermissions' | 'getObjectSecurityMeta' | 'logger' | 'pendingApproverUngrantedRead' | 'permissionEvaluator' | 'ql' | 'readRowById' | 'resolveHopWithheldFields' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveSharingReadFilter' | 'resolveSharingWriteVerdict' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>;

/**
 * The `security/explain` answer for a caller: the body both explain doors
 * share ({@link explainForCallerSettledOnce}) asked for the one operation the
 * request names, its answer or its refusal.
 */
export async function explainAccessForCaller(
  this: ExplainCallerHost,
  request: { object: string; operation: string; userId?: string; recordId?: string; recordIds?: readonly string[] },
  callerContext?: any,
): Promise<ExplainDecision> {
  const [answer] = await explainForCallerSettledOnce.call(this, request, callerContext, [request?.operation ?? 'read']);
  if (answer.status === 'rejected') throw answer.reason;
  return answer.value;
}

/**
 * [#42434] The explain answer for several operations of one object (and one
 * record) in one call — the security service's `explainOperations`. The
 * caller's admission and the explained context are settled ONCE, fresh, as
 * for one operation (the force-fresh resolution of #11971 is read once per
 * call, never served from the grants cache), and each operation is then
 * evaluated as the singular call evaluates it. `answers[i]` answers
 * `operations[i]`; a refusal of the call itself (the caller may not explain
 * the user named, a malformed request) rejects the whole call.
 */
export async function explainOperationsForCaller(
  this: ExplainCallerHost,
  request: { object: string; operations: readonly string[]; userId?: string; recordId?: string },
  callerContext?: any,
): Promise<PromiseSettledResult<ExplainDecision>[]> {
  const operations = request?.operations;
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('[Security] explainOperations: request.operations must name at least one operation.');
  }
  // One record or none: the many-records form (`recordIds`) is `explain`'s
  // alone, and an untyped caller that sends it is refused, not answered in it.
  if ((request as { recordIds?: unknown }).recordIds !== undefined) {
    throw new Error('[Security] explainOperations: recordIds is not accepted — explain one record as recordId, or many records of one operation through explain with recordIds.');
  }
  const { operations: _operations, ...singular } = request;
  return explainForCallerSettledOnce.call(this, { ...singular, operation: String(operations[0]) }, callerContext, operations);
}

/**
 * The body both entry points share: settle the caller and the explained
 * context once, then evaluate each of `operationsAsked`, each settled on its
 * own.
 */
async function explainForCallerSettledOnce(
  this: ExplainCallerHost,
  request: { object: string; operation: string; userId?: string; recordId?: string; recordIds?: readonly string[] },
  callerContext: any,
  operationsAsked: readonly string[],
): Promise<PromiseSettledResult<ExplainDecision>[]> {
  const operations = operationsAsked.map((op) => String(op ?? 'read') as ExplainOperation);
  const operation = operations.length === 1 ? operations[0] : operations;
  const object = String(request?.object ?? '');
  if (!object) throw new Error('[Security] explain: request.object is required');
  const recordId = request?.recordId != null && request.recordId !== '' ? String(request.recordId) : undefined;
  // [#29112] The batch form's ids (`ExplainRequest.recordIds`, #8326): the
  // object-level answer plus `records[i]`, the singular verdict of
  // `recordIds[i]`. The caller's admission and the explained context below are
  // settled once for the whole batch, and the explain engine runs its
  // object-level pass once ({@link explainRecordsForAsker}). The wire schema
  // owns the cap and the mutual exclusion; a caller reaching this service past
  // it is refused the same mixed request here.
  const recordIds = Array.isArray(request?.recordIds) ? request.recordIds.map((id) => String(id)) : undefined;
  if (recordIds && recordId !== undefined) {
    throw new Error('[Security] explain: recordId and recordIds are mutually exclusive — send one record as recordId, or the batch as recordIds, never both.');
  }

  let targetContext = callerContext ?? {};
  // [#27442] Any `userId` that is not omitted, the empty string included, goes
  // through the other-user arm: an empty id names nobody, so it is refused
  // there like an unknown one, never folded into explaining the caller.
  const explainsAnotherUser = request.userId !== undefined && request.userId !== callerContext?.userId;
  if (request.userId !== undefined && explainsAnotherUser) {
    if (!(await mayDescribeAnotherUser.call(this, request.userId, callerContext))) {
      throw new PermissionDeniedError(
        `[Security] Access denied: explaining another user's access requires the 'manage_users' ` +
          `capability, organization administration of an organization that user is a member of, ` +
          `or a delegated adminScope covering that user (ADR-0090 D6/D12).`,
        { object, operation, targetUserId: request.userId },
      );
    }
    // [#26641] ...and only a user who exists is explained. The resolver
    // synthesises the baseline anchor and sets for ANY id, so an id no
    // `sys_user` row has was explained as a baseline member, `allowed: true`.
    // Asked here, after the caller is admitted and never before, so a caller
    // who may not explain others learns nothing about which ids exist; read
    // through the delegator path's own existence read (`readSysUserRow`).
    if (!(await readSysUserRow(this.ql, request.userId))) {
      throw new ExplainUserNotFoundError(request.userId);
    }
    // [#20515] Resolved in the CALLER's organization — the one the explain
    // right above was checked in. Grants scoped to any other organization do
    // not apply there, and with no active organization only global grants do.
    const callerTenantId = typeof callerContext?.tenantId === 'string' && callerContext.tenantId !== ''
      ? callerContext.tenantId
      : undefined;
    // [#20580] ...but only while the explained user could be resolved in it.
    // Explaining them in the caller's organization is a CLAIM on it made for
    // them, and enforcement vets a claim before it resolves anything: a
    // member removed from that organization, whose session still names it,
    // has the claim dropped and resolves with NO active organization — so none
    // of that organization's grants apply. Under every posture since ADR-0093
    // D8.1 was amended; the posture argument is no longer read.
    // `vetOrganizationClaim` is that check (the session arm of
    // `resolveAuthzContext`), asked of the same membership set; the explainer
    // spells no membership rule of its own.
    const nowMs = Date.now();
    let explained = await buildContextForUser(this.ql, request.userId, nowMs, callerTenantId);
    const explainedTenantId = vetOrganizationClaim(callerTenantId, explained.accessible_org_ids ?? [], this.tenancyPosture);
    if (explainedTenantId !== callerTenantId) {
      explained = await buildContextForUser(this.ql, request.userId, nowMs, explainedTenantId);
    }
    // [#20604] ...and the organization the user is resolved in is the one
    // their requests run in: enforcement's context for them carries it as
    // `tenantId`, which the tenant wall, the organization-scoped
    // permission-set catalogue and the engine all read. `buildContextForUser`
    // returns none of its own, so it is set here from the SAME vetted value,
    // as `resolveDelegatorContext` sets a delegator's. Without it a current
    // member was explained with NO organization: denied a tenant object
    // their own find reads under `isolated`, and without a permission set
    // their organization authored.
    if (explainedTenantId !== undefined) explained.tenantId = explainedTenantId;
    // [ADR-0053 D-D1 item 14] ...and that organization's zone, which the
    // request already carries for the caller's: a bare day in a rule is
    // explained at the instant enforcement bounds it. Resolved in no
    // organization, the user is not in the zone of the caller's; their own
    // requests run in the deployment's, which the engine's step gives below.
    if (explainedTenantId === callerTenantId && callerContext?.timezone != null) explained.timezone = callerContext.timezone;
    // [ADR-0151 D5 · O4] ...and explained as the kind of principal they are.
    // The resolver stamps only an AI service account (`'agent'`); a person,
    // whose own requests every door stamps `'human'`, read no kind here, so
    // the same person explained by themselves and by an administrator read
    // two different principals. The row exists (asked above), so a resolution
    // that names no kind is a person's.
    if (explained.principalKind === undefined) explained.principalKind = 'human';
    targetContext = await withEngineTimezone(this.ql, explained);
  } else if (
    callerContext?.principalKind === 'human'
    && callerContext.isSystem !== true
    && !callerContext.onBehalfOf?.userId
    && typeof callerContext.userId === 'string' && callerContext.userId !== ''
  ) {
    // [#25799] A self-explanation runs on the request's own context, and the
    // request envelope does not carry the resolver's split of a set's two
    // channels (`directPermissions`): its field set is closed. So a HUMAN
    // caller is resolved once more through the resolver itself, in the
    // organization the request runs in, and only that split is attached; the
    // context's grants stay the request's. An agent, a guest and a system
    // caller keep the context as it arrived. A resolution that fails, or
    // answers no split, is said as such (`directPermissionsUnread`), never
    // guessed.
    const tenantId = typeof callerContext.tenantId === 'string' && callerContext.tenantId !== '' ? callerContext.tenantId : undefined;
    const split = await resolveUserAuthzGrants(this.ql, callerContext.userId, { tenantId, nowMs: Date.now(), bypassGrantsCache: true })
      .then((g) => (Array.isArray(g?.directPermissions) ? g.directPermissions : undefined), () => undefined);
    targetContext = split ? { ...callerContext, directPermissions: split } : { ...callerContext, directPermissionsUnread: true };
  }

  // [C2 / ADR-0095] The optional `sharing` service backs the record-grained
  // sharing attribution. Resolved lazily; absent (no plugin-sharing) → the
  // record path still works, the sharing layer simply reports not_evaluated.
  // [#29112] Resolved per record the deps are built for ({@link depsFor}).
  const recordServices = (rid: string | undefined) => {
    const sharing = rid ? (this.resolveKernelService?.('sharing') as any) : undefined;
    // [ADR-0142 D3] The ownership-queue service, for the record's queue story.
    const queueSvc = rid
      ? (this.resolveKernelService?.(OWNERSHIP_QUEUE_SERVICE) as Pick<IOwnershipQueueService, 'isMember'> | undefined)
      : undefined;
    const ownershipQueues = queueSvc && typeof queueSvc.isMember === 'function' ? queueSvc : undefined;
    return { sharing, ownershipQueues };
  };

  // [#19963] A record-grained WRITE verdict is computed from the by-id write
  // path's own inputs, so `record.visible` for `update` / `delete` is the
  // answer the by-id PATCH / DELETE gives:
  //  - Layer 1 carries the pre-image gate's floor decision (step 2.7,
  //    {@link resolvePreImageFloorDrop}).
  //  - [ADR-0055] It also carries step 2.7's coverage vouch,
  //    `masterGateCoversThisWrite`, on step 2.7's own condition (not on behalf
  //    of anyone), for an `update` and a `delete` alike: explain asks the
  //    master gate for every by-id write of a record that exists
  //    ({@link checkControlledByParentWrite}, wired below), so a
  //    `controlled_by_parent` record's ownership floor (`owner_only_writes`,
  //    `owner_only_deletes`) is handed over to that check here exactly as the
  //    write path hands it over.
  //  - plugin-sharing's per-record gate is asked with `__writeScope` stamped
  //    as the middleware stamps it (step 2.6), always overwritten, so an
  //    `org` / unit writer is not judged owner-only.
  //  - [#5493 / ADR-0105 D3] A refusal of that gate is deferred as the
  //    middleware defers it: to an app-authored row-level policy that admits
  //    the row for the gate's verb (`probeAuthoredRowWrite`, wired below).
  // [#19986] The READ verdict's twin: plugin-sharing's read filter is asked
  // with `__readScope` stamped as step 2.6 stamps it for a find, so
  // `record.visible` for `read` is what the caller's find returns.
  // [#24646] On the on-behalf-of path the per-record WRITE gate is asked as
  // the by-id write asks it ({@link delegatedWriteGate}): once for the
  // delegated principal at its agent-leg depth, then, if that admits, once
  // for the delegator at the delegator's own depth. The delegator's own
  // write filter, which step 2.7 ANDs into the pre-image re-read, is composed
  // by the engine, as the gate composes it: the delegator's own record
  // composition (`computeLayeredRlsFilter` below, asked with the delegator's
  // sets and context), so its floor decision is the one the delegator's own
  // by-id write gets. [#46791] No second composition with the floor standing
  // is ANDed beside it. The decision for the delegated context's own half
  // still says no floor comes off, as the gate's does. The delegated
  // READ depths are not modelled on explain's record
  // path: the read filter is asked with the delegated context as it stands.
  const actsOnBehalfOf = (c: any): boolean => !!c?.onBehalfOf?.userId;
  const recordWriteFloorOptions = async (
    recordId: string | undefined,
    sets: PermissionSet[],
    o: string,
    engineOp: string,
    c: any,
  ): Promise<RlsFilterOptions | undefined> => {
    // [#22550] `engineOp` here is the operation explain composes the verb's
    // row-level security for (`rlsOperationForVerb`, the 2.7 gate's own
    // mapping), so a transfer arrives as `update` and meets the floor
    // decision and the vouch step 2.7 makes for it, on the mapped verb.
    if (!recordId || (engineOp !== 'update' && engineOp !== 'delete')) return undefined;
    // Fail toward the floor: an unanswerable decision keeps it standing,
    // which is what the gate's own verdict does on a failed probe.
    const dropPlatformOwnershipFloor = await this.resolvePreImageFloorDrop(
      engineOp, o, recordId, c, sets, actsOnBehalfOf(c),
    ).catch(() => false);
    // Step 2.7's vouch is `!delegatorSets` for every verb it runs on; the
    // floor itself comes off only where `masterGateCoversOperation` says the
    // master gate covers the verb (`update`, `delete`).
    const masterGateCoversThisWrite = !actsOnBehalfOf(c);
    // [#40216] The holder's record-access answer step 2.7 asks beside it.
    const modifyAllRecordAccess = dropPlatformOwnershipFloor && !actsOnBehalfOf(c)
      ? await resolveModifyAllRecordAccess
          .call(this, engineOp, o, recordId, c, sets, (await this.getObjectSecurityMeta(o)).isPrivate)
          .catch(() => false)
      : false;
    return { dropPlatformOwnershipFloor, masterGateCoversThisWrite, modifyAllRecordAccess };
  };
  // Step 2.6's other stamp on a by-id write, on EVERY object: whether a grant's
  // row rule speaks for an external member, so the object's own model stands.
  // Whose grants answer is step 2.6's own choice (`externalGrantHolder`), and
  // `depths` are the write's own depths ({@link declaresAllRecords}).
  const rowRuleStamp = async (
    o: string, c: any, op: 'update' | 'delete', depths: ReadonlyArray<RecordDepth | undefined>, delegator?: GrantHolder,
  ): Promise<Record<string, unknown>> => {
    if (!isExternalAudienceContext(c)) return {};
    const meta = await this.getObjectSecurityMeta(o);
    const own: GrantHolder = { sets: await this.resolvePermissionSetsForContext(c), context: c };
    const { sets, context: holder } = externalGrantHolder(meta, own, delegator);
    return externalGrantPatch(
      c, o, 'write', (rlsOp) => this.collectRLSPolicies(sets, o, rlsOp, (holder?.positions ?? []) as string[], holder), op,
      declaresAllRecords(meta, this.permissionEvaluator, 'write', o, sets, depths),
    );
  };
  const withWriteScope = async (o: string, c: any, op: 'update' | 'delete'): Promise<any> => {
    if (actsOnBehalfOf(c)) return c;
    const depth = await this.resolveWriteScopeForSharing(o, c);
    return { ...c, __writeScope: depth, ...(await rowRuleStamp(o, c, op, [depth])) };
  };
  /**
   * [#24646 / ADR-0090 D10] The two contexts the by-id write path hands
   * plugin-sharing's per-record gate for an on-behalf-of principal, built as
   * the write path builds them:
   *
   * - `agent`: the delegated context with step 2.6's two stamps, the
   *   agent-leg write depth ({@link intersectDelegatedScope} of the ceiling's
   *   DECLARED depth and the delegator's effective one) as `__writeScope`, and
   *   the delegator's effective depth as `__delegatorWriteScope`;
   * - `delegator`: what the sharing middleware's second gate call hands the
   *   service, that same context as the delegator (`userId` the delegator's,
   *   no delegation link) at the delegator's depth.
   *
   * A delegation link naming no user (`missing`) answers `null`: the write
   * path refuses such a principal before any gate runs, and so does every
   * gate built on this. [#25107] So does a delegator who is not a member of
   * the organization the write runs in, on a walled posture: the prologue
   * refuses it there ({@link delegatedOrganizationRefusal}).
   */
  const delegatedWriteContexts = async (o: string, c: any, op: 'update' | 'delete'): Promise<{ agent: any; delegator: any } | null> => {
    const del = await resolveDelegatorContext(this.ql, c);
    if (del.kind !== 'resolved') return null;
    if (delegatedOrganizationRefusal(c, del.context, this.tenancyPosture) !== undefined) return null;
    const [sets, delegatorSets, meta] = await Promise.all([
      this.resolvePermissionSetsForContext(c),
      this.resolvePermissionSetsForContext(del.context),
      this.getObjectSecurityMeta(o),
    ]);
    const delegatorDepth = await resolveRecordDepth(this, 'write', o, del.context, delegatorSets, { isPrivate: meta.isPrivate });
    const agentDepth = await resolveCeilingDepth(this, 'write', o, c, sets, { isPrivate: meta.isPrivate });
    const agent = {
      ...c,
      __writeScope: agentDepth,
      __delegatorWriteScope: delegatorDepth,
      ...(await rowRuleStamp(o, c, op, [agentDepth, delegatorDepth], { sets: delegatorSets, context: del.context })),
    };
    return { agent, delegator: { ...agent, userId: c.onBehalfOf.userId, onBehalfOf: undefined, __writeScope: delegatorDepth } };
  };
  /**
   * [#24646] A per-record write gate of the sharing service, asked as the
   * by-id write asks it: for an ordinary principal once, at its own write
   * depth; for an on-behalf-of principal as the agent and then, only if that
   * admits, as the delegator — the sharing middleware's two calls, in its
   * order ({@link delegatedWriteContexts}).
   */
  const delegatedWriteGate = (op: 'update' | 'delete', gate: (o: string, rid: string, c: any) => Promise<boolean>) =>
    async (o: string, rid: string, c: any): Promise<boolean> => {
      if (!actsOnBehalfOf(c)) return gate(o, rid, await withWriteScope(o, c, op));
      const legs = await delegatedWriteContexts(o, c, op);
      if (!legs) return false;
      if (!(await gate(o, rid, legs.agent))) return false;
      return gate(o, rid, legs.delegator);
    };
  // {@link resolveSharingReadFilter} IS the read-depth stamp step 2.6 makes
  // (the same two inputs to the same evaluator call); the analytics path
  // already asks it. The caller's own key is cleared first, so the depth
  // is always the computed one — never one the context brought — even
  // where resolution fails and the helper stamps nothing (`own`, the safe
  // direction).
  const readFilterWithReadScope = (o: string, c: any): Promise<unknown | null> =>
    this.resolveSharingReadFilter(o, { ...c, __readScope: undefined });
  // An agent acting for an external member, on an object without an owner: the
  // read door's own two calls, whose stamps the bare delegated context lacks.
  // `null` hands every other delegated read back to the call below it.
  const delegatedUnownedReadFilter = async (o: string, c: any): Promise<{ filter: unknown | null } | null> => {
    if (!isExternalAudienceContext(c) || !(await this.getObjectSecurityMeta(o)).unownedBusinessObject) return null;
    const del = await resolveDelegatorContext(this.ql, c);
    if (del.kind !== 'resolved') return null;
    if (delegatedOrganizationRefusal(c, del.context, this.tenancyPosture) !== undefined) return { filter: { id: '__deny_all__' } };
    const [sets, delegatorSets] = await Promise.all([
      this.resolvePermissionSetsForContext(c),
      this.resolvePermissionSetsForContext(del.context),
    ]);
    return { filter: await delegatedSharingReadFilter.call(this, o, { sets, context: c }, { sets: delegatorSets, context: del.context }) };
  };

  // [ADR-0170 D4] One reader for the whole explanation, a batch included: it
  // reads the explained person's units once, and is dropped with it. The name
  // is `UNIT_GRANTS_SERVICE` in plugin-sharing, which registers it.
  let unitGrants: { read(request: { object: string; userId?: string; rows: readonly UnitShareRow[]; askedBy: unknown }): Promise<Array<UnitShareAnswer | null>> } | undefined;

  /** The record as the asker reads it, kept from the one read `asker.cannotRead` makes. */
  let askerRow: Record<string, unknown> | null | undefined;

  /**
   * [#29112] The engine's deps for one explanation: of the record `rid`, or
   * object-level when `rid` is `undefined`. Only the record-grained members
   * read `rid`; the object-level pass reads none of them, so every bag answers
   * it the same.
   */
  const depsFor = (rid: string | undefined): Parameters<typeof explainAccessForAsker>[0] => {
    const { sharing, ownershipQueues } = recordServices(rid);
    return {
      ql: this.ql,
      // [Ruling of record 7288570890, option C] Whether plugin-sharing answers
      // delete at all: the owd_baseline layer reads an owned public_read_write
      // object's delete as owner-scoped only where it does, with or without a
      // record id.
      sharingServiceWired: this.resolveKernelService?.('sharing') != null,
      resolveSets: (c: any) => this.resolvePermissionSetsForContext(c),
      evaluator: this.permissionEvaluator,
      companyDepth: this.companyDepth,
      getObjectSecurityMeta: (o: string) => this.getObjectSecurityMeta(o),
      requiredCaps: (meta: any, engineOp: string) => requiredCapsForOperation(meta, engineOp),
      computeRlsFilter: (sets, o, engineOp, c, opts) => this.computeRlsFilter(sets as any, o, engineOp, c, opts),
      // [#42596] The collection the read door compiles Layer 1 from, so the
      // rls layer names the sets whose row rules narrow the read.
      collectRowRules: (sets, o, engineOp, c) => this.collectRLSPolicies(sets as any, o, engineOp, (c?.positions ?? []) as string[], c),
      getFieldMask: (sets, o, fieldRequired) => {
        let fp = this.permissionEvaluator.getFieldPermissions(o, sets as any);
        fp = this.foldFieldRequiredPermissions(fp, fieldRequired, sets as any);
        return fp as any;
      },
      // [#9127] The partial-mask dimension of the SAME field-mask decision,
      // read straight off the enforcement composition (`maskResults`' own
      // `partialRules` argument) rather than re-derived — explain reports the
      // three states, it does not compute them.
      getPartialMaskRules: async (sets, o, delSets) => {
        const meta = await this.getObjectSecurityMeta(o);
        const basePerms = this.permissionEvaluator.getFieldPermissions(o, sets as any);
        const delBasePerms = delSets
          ? this.permissionEvaluator.getFieldPermissions(o, delSets as any)
          : null;
        return this.computeReadPartialMaskRules(meta, sets as any, delSets as any, basePerms, delBasePerms);
      },
      // The computed fields step 4 deletes for what they are computed from,
      // from the enforcement composition itself.
      getComputedFieldsWithheld: async (o, mask, partial, c) => {
        const meta = await this.getObjectSecurityMeta(o);
        const hop = await this.resolveHopWithheldFields(meta, c, { fallbackOnEmptySets: false });
        return foldComputedFieldReads(mask as Record<string, { readable: boolean; editable: boolean }>, meta.computedFieldInputs, Object.keys(partial), hop).withheld;
      },
      // The computed fields the step 2.5 write gate refuses in a payload
      // (`computeForbiddenFieldWrites`' second arm): the gate's own predicate
      // over the gate's own query-guard map, never a re-derivation.
      getComputedFieldsNotServedWhole: async (sets, o, delSets, c) => {
        const meta = await this.getObjectSecurityMeta(o);
        const hop = await this.resolveHopWithheldFields(meta, c, { fallbackOnEmptySets: false });
        return computedFieldsNotServedWhole(
          meta.computedFieldInputs,
          this.computeQueryGuardFieldPerms(o, meta, sets as any, delSets as any, hop),
        );
      },
      baselinePermissionSets: this.baselinePermissionSets,
      // [Ruling of record 6355206139] The EXTERNAL OWD seam's question, asked
      // through the SAME collection the middleware's step 2.6 stamp asks.
      externalGrantSpeaks: (sets, o, opClass, dataOp, c) =>
        grantRowPolicySpeaks(
          (op) => this.collectRLSPolicies(sets as any, o, op, (c?.positions ?? []) as string[], c),
          opClass,
          rlsOperationForVerb(dataOp),
        ),
      // [#25107] The prologue's posture, for its organization-membership
      // refusal of a delegated context ({@link delegatedOrganizationRefusal}).
      tenancyPosture: this.tenancyPosture,
      // [ADR-0090 D12, ruling of record 6663849489] The read door's admission
      // beside the grant, asked through the door's own judgment.
      delegatedUnitReadScope: (sets, o, engineOp, c, delSets) =>
        delegatedUnitReadAdmission(this.delegatedAdminGate, o, engineOp, c, sets as any, delSets as any),
      // [#39485 · ruling 7402324742] The second admission beside the grant —
      // the pending approver's read — asked through the same judgment the
      // read door, `canReadObject` and `getReadFilter` ask.
      pendingApproverReadScope: (o, engineOp, c, delSets) =>
        this.pendingApproverUngrantedRead(o, engineOp, c, delSets as any),
      // ── record-grained deps (only consulted when recordId is present) ──
      computeLayeredRlsFilter: async (sets, o, engineOp, c, opts) =>
        this.computeLayeredRlsFilter(
          sets as any, o, engineOp, c, { ...await recordWriteFloorOptions(rid, sets as any, o, engineOp, c), ...opts },
        ),
      fetchRecord: async (o: string, rid: string) => {
        try {
          const finder = this.ql?.findOne
            ? this.ql.findOne(o, { where: { id: rid }, context: { isSystem: true } })
            : this.ql?.find?.(o, { where: { id: rid }, limit: 1, context: { isSystem: true } });
          const res = await finder;
          const row = Array.isArray(res) ? res[0] : res;
          return row ?? null;
        } catch {
          return null;
        }
      },
      ...(sharing && typeof sharing.buildReadFilter === 'function'
        ? {
            sharingReadFilter: async (o: string, c: any) => {
              if (!actsOnBehalfOf(c)) return readFilterWithReadScope(o, c);
              const unowned = await delegatedUnownedReadFilter(o, c);
              return unowned ? unowned.filter : sharing.buildReadFilter(o, c);
            },
          }
        : {}),
      // [ADR-0155 D4, Q2 as ruled] A share-grant leaf in that filter, resolved
      // at the record: one indexed read under the leaf's own fixed predicate
      // (`fixedInnerReadOf`), keyed by the record ids the pass judges, under
      // system authority: the read `checkEdit` makes for one. ⛔ No predicate
      // restated here, and no tenant scope on it (ADR-0155 ① ruled A).
      resolveFixedReadLeaf: async (leaf, ids) => {
        const read = fixedInnerReadOf(leaf);
        const where: Record<string, unknown> = { ...read.equals };
        for (const [column, values] of Object.entries(read.memberOf)) where[column] = { $in: [...values] };
        where[read.column] = { $in: [...ids] };
        const rows = await this.ql.find(read.table, { where, fields: [read.column], context: { isSystem: true } });
        return new Set((Array.isArray(rows) ? rows : []).map((row: Record<string, unknown>) => String(row[read.column])));
      },
      // [ADR-0139 D7] A primary-record arm in that filter, resolved at the
      // record: one read of the parent object by id under the EXPLAINED
      // context, so the parent's own sharing, RLS and object permissions
      // decide, as the engine composes them into the read. ⛔ No scope restated.
      //
      // The object-level admission is asked first, as the engine asks it
      // before it composes the leaf (ADR-0139 D2 step 1): a principal with no
      // read of the parent object gets the EMPTY set there, not a refusal, and
      // the row is still served to its creator, its assignee or a share
      // holder. The find below would be refused at the object gate instead,
      // and explain would report a fault on a read that does not fail. An
      // admission that throws is the empty set too, as the engine answers it
      // (`$in: []`, fail-closed); a fault of the find stays the fault it is.
      resolveReadableParentRecord: async (parentObject, ids, c) => {
        const context = withoutOperationPrivateKeys((c ?? {}) as Record<string, unknown>);
        let admitted = false;
        try {
          admitted = (await this.canReadObject(parentObject, context)) === true;
        } catch {
          admitted = false;
        }
        if (!admitted) return new Set<string>();
        const rows = await this.ql.find(parentObject, {
          where: { id: { $in: [...ids] } },
          fields: ['id'],
          limit: ids.length,
          context,
        });
        return new Set((Array.isArray(rows) ? rows : []).map((row: Record<string, unknown>) => String(row.id)));
      },
      fixedReadLeafRefusalLog: this.logger,
      // [#26188 · ADR-0057] Asked by the depth layer's record cell: with no
      // resolver mounted a hierarchy read depth is evaluated as 'own', and the
      // cell names that instead of the depth. The kernel's own answer, read
      // per explain; no reader of the service, no answer.
      ...(this.resolveKernelService
        ? { hierarchyResolverMounted: () => this.resolveKernelService?.('hierarchy-scope-resolver') != null }
        : {}),
      // The reason of the answer about one record, and [ADR-0117 D7] the
      // companies behind it: those from the row the asker reads, which is kept
      // only where they explain ANOTHER person.
      ...(rid && !recordIds
        ? { explainStory: (story) => explainStory({
            ql: this.ql, permissionEvaluator: this.permissionEvaluator, companyDepth: this.companyDepth, askerContext: callerContext, askerRow,
            // The rules an app declares have no row to read: the sharing service answers them.
            sharingRules: this.resolveKernelService?.(SHARING_RULES_SERVICE) as ExplainStoryHost['sharingRules'],
            i18n: this.resolveKernelService?.('i18n') as ExplainStoryHost['i18n'],
          }, story) }
        : {}),
      // [ADR-0090 Addendum] How a hierarchy depth is applied: asked of the
      // service that applies it, never read off the resolver a second time here.
      hierarchyDepthSupport: () => (this.resolveKernelService?.('sharing') as
        { hierarchyDepthSupport?: () => HierarchyDepthSupport } | null | undefined)?.hierarchyDepthSupport?.(),
      ...(sharing && typeof sharing.listShares === 'function'
        // [ADR-0111 D5] listShares is now management-gated in the sharing
        // service, but explain's own caller authorization already ran
        // (explaining ANOTHER user requires `manage_users` — D12). Read the
        // stored rows under system context so the record story keeps its
        // share attribution when the EXPLAINED principal isn't a share
        // manager — the exact behaviour this binding had before the gate.
        ? { listRecordShares: (o: string, rid: string) => sharing.listShares(o, rid, { isSystem: true }) }
        : {}),
      // [ADR-0170 D4] …and what a row among them that names a business unit
      // gives the explained person, from the service that enforces it. The
      // units' names are read as the person asking may read them.
      unitShares: async (o, rows, c) => {
        unitGrants ??= this.resolveKernelService?.('unitGrants')?.forOperation();
        return await unitGrants?.read({ object: o, userId: c?.userId, rows, askedBy: callerContext }) ?? [];
      },
      // [ADR-0155 ② ruled R2] Whether share grants count on the object at all:
      // the sharing service's own verdict, asked of it, never restated here.
      ...(sharing && typeof sharing.shareGrantsInertReason === 'function'
        ? { shareGrantsInertReason: (o: string) => sharing.shareGrantsInertReason(o) }
        : {}),
      // [#26180] The pending approval requests that grant the EXPLAINED
      // principal read of the record — the same answer the sharing read filter
      // ORs in, asked with the explained context, so the attribution names the
      // request the filter admitted the row through.
      ...(sharing && typeof sharing.listApprovalReadGrants === 'function'
        ? { listApprovalReadGrants: (o: string, rid: string, c: any) => sharing.listApprovalReadGrants(o, rid, c) }
        : {}),
      // [ADR-0168 D3.1] Whether the default visibility admits the EXPLAINED principal for the record's company.
      ...(sharing && typeof sharing.ownCompanyDefaultAdmits === 'function'
        ? { ownCompanyDefaultAdmits: (o: string, rid: string, c: any, op: 'read' | 'write') => sharing.ownCompanyDefaultAdmits(o, rid, c, op) }
        : {}),
      ...(sharing && typeof sharing.canEdit === 'function'
        ? { canEditRecord: delegatedWriteGate('update', (o, rid, c) => sharing.canEdit(o, rid, c)) }
        : {}),
      // [ADR-0111 D3] The narrower delete gate — an edit share opens update
      // but not delete, so a delete explanation must consult this.
      ...(sharing && typeof sharing.canDelete === 'function'
        ? { canDeleteRecord: delegatedWriteGate('delete', (o, rid, c) => sharing.canDelete(o, rid, c)) }
        : {}),
      // [#5493 / ADR-0105 D3] The by-id write gate's deferral, asked through
      // the sharing service's own probe, the member its middleware asks
      // after the gate above refuses, with the context that gate is asked
      // with. The probe passes through to {@link checkAuthoredRowWrite} and
      // abstains on every failure; a sharing service without it defers
      // nothing, so explain reports the gate's refusal as before. [#24646] An
      // on-behalf-of principal's probe carries the agent leg's stamps, as the
      // middleware's own context does when it asks.
      ...(sharing && typeof sharing.probeAuthoredRowWrite === 'function'
        ? {
            probeAuthoredRowWrite: async (o: string, rid: string, op: AuthoredRowWriteOperation, c: any) => {
              if (!actsOnBehalfOf(c)) return sharing.probeAuthoredRowWrite(o, rid, op, await withWriteScope(o, c, op));
              const legs = await delegatedWriteContexts(o, c, op);
              return legs ? sharing.probeAuthoredRowWrite(o, rid, op, legs.agent) : 'abstain';
            },
          }
        : {}),
      // [#21771] The by-id write path's read question, asked the same way:
      // the caller-context by-id read, every data middleware included.
      recordAbsentToCaller: (o: string, rid: string, c: any) =>
        absentUnderCallerRead(() => this.readRowById(o, rid, c)),
      recordAbsentToWrite: (o: string, rid: string, c: any) =>
        askedByAWrite(() => absentUnderCallerRead(() => this.readRowById(o, rid, c))),
      // [ADR-0055] The master-detail write check a by-id update, delete or
      // transfer meets at step 2.8, served as
      // `ISecurityService.checkControlledByParentWrite` and asked with the
      // EXPLAINED context. The update's answer is each of those verbs' answer
      // (the check judges EDIT of the master whatever the record's verb). Its
      // presence is what licenses the `masterGateCoversThisWrite` vouch
      // above: the two go together.
      checkControlledByParentWrite: (o: string, rid: string, c: any) =>
        this.checkControlledByParentWrite(o, rid, c),
      // [ADR-0142 D3/D4] The queue story's two questions, asked of the same
      // authorities the doors ask: the queue service's holder check (the
      // access path's queue basis), and the tri-state sharing write verdict
      // the ownership gate's claim admission reads.
      ...(ownershipQueues ? { queueMember: (u: string, q: string, org: string | null) => ownershipQueues.isMember(u, q, org) } : {}),
      // A default visibility opens no change of owner, so the claim is asked without it, as at the gate.
      // Acting on somebody's behalf, both principals must be positively admitted, as there.
      claimVerdict: async (o: string, rid: string, c: any) => {
        const asked = (who: any) => this.resolveSharingWriteVerdict('update', o, rid, withOwnCompanyDefaultWithheld(who ?? {}));
        const own = await asked(c);
        if (own !== 'allow' || !actsOnBehalfOf(c)) return own;
        const del = await resolveDelegatorContext(this.ql, c);
        if (del.kind !== 'resolved' || delegatedOrganizationRefusal(c, del.context, this.tenancyPosture) !== undefined) return 'deny';
        return asked(del.context);
      },
    };
  };

  // The asker: the caller, whose read of the record decides whether this
  // explanation discloses that the record exists. Explaining another user,
  // the engine asks `cannotRead`, the read with a refusal counted as "cannot
  // read" (ruling C). [Ruling of record 6787890900] On a self-explanation it
  // asks `self.readOf`, the same read classified three ways, so a refused
  // read is answered for every record id alike, with the refusal as its
  // decider. A self-explanation is told by the request (no other user named),
  // never by the explained context's identity: a person's context is copied
  // above to carry the resolver's split.
  const asker = {
    context: callerContext,
    cannotRead: (o: string, rid: string) => unreadableUnderCallerRead(async () => (askerRow = await this.readRowById(o, rid, callerContext))),
    ...(explainsAnotherUser
      ? {}
      : {
          self: {
            readOf: async (o: string, rid: string) => {
              const answer = await readUnlessRefused(() => this.readRowById(o, rid, callerContext));
              return answer.refused ? 'refused' as const : answer.value == null ? 'no_row' as const : 'row' as const;
            },
          },
        }),
  };
  // [#42434] Each operation is evaluated as the singular call evaluates it,
  // against the context settled once above, and settled on its own.
  // [ADR-0168 D3.1] A transfer is asked as the write door asks it: without what own company opens to a colleague.
  const contextOf = (op: ExplainOperation) => (op === 'transfer' ? withOwnCompanyDefaultWithheldFromTransfer(targetContext) : targetContext);
  const evaluate = (op: ExplainOperation): Promise<ExplainDecision> => recordIds
    ? explainRecordsForAsker(depsFor(undefined), (rid) => depsFor(rid), { object, operation: op, context: contextOf(op) }, recordIds, asker)
    : explainAccessForAsker(depsFor(recordId), { object, operation: op, context: contextOf(op), recordId }, asker);
  return Promise.allSettled(operations.map(evaluate));
}
