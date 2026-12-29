// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25223 cut 10] The record-sharing verdicts of `SecurityPlugin`, moved out
 * of `security-plugin.ts`:
 *
 * - `resolveSharingReadFilter`, the owner/share half of the read scope,
 *   resolved through the late-bound `sharing` service with the read depth the
 *   middleware would stash, and THROWING on a resolution failure so its
 *   callers fail closed.
 * - `resolveSharingCanEdit`, the same service's gate for a single-record
 *   write, failing closed (`false`) when the probe throws.
 * - `resolveWriteScopeForSharing`, the write-depth stash both write probes
 *   hand the service, resolved for the probed object.
 * - `resolveSharingWriteVerdict`, the tri-state write verdict for a single
 *   row, `abstain` where nothing was consulted and `deny` where the probe
 *   throws.
 * - `resolvePreImageFloorDrop`, the by-id write pre-image gate's floor
 *   decision, which `security/explain` asks too.
 * - `delegatorOwnWriteFloorOptions`, the composition knobs the delegator's
 *   own direct by-id write would get.
 *
 * One function here is NOT a moved method body: `predicateWriteFloorDropIds`
 * ([#35802]), the predicate write's per-row floor decision, which asks
 * `resolvePreImageFloorDrop` once per row and adds nothing of its own. No
 * class method wraps it; the authz middleware calls it on its own host, which
 * carries the one member it reads.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `SecurityPlugin` method of the same name as it stood, re-indented one level
 * and otherwise unedited: the same service methods asked in the same order,
 * the same fail-closed answers, the same errors logged.
 *
 * ## How the moved bodies reach the class
 *
 * The shape cuts 1 to 9 used (`security-plugin-object-inputs.ts`, whose header
 * carries the reasoning). The class keeps all six private methods — the
 * published `dist/*.d.ts` lists each one's name, docblock and position — and
 * each body is one literal of exactly the {@link SharingVerdictsHost} members
 * that method reads, plus a `.call`. A method is handed over as a closure that
 * calls it on the plugin at call time, so a test double or spy set on the
 * plugin is still the one the body reaches: the verdicts still ask the
 * plugin's set resolution, posture reader and RLS policy collection, and
 * each other through the plugin, and every caller still reaches the six
 * methods through the plugin. All six methods were async and all six
 * functions still are; each method now returns its function's promise.
 *
 * Each field was classified on its own declaration, by the rule cut 1 set.
 * `logger`, `permissionEvaluator` and `resolveKernelService` are not declared
 * `readonly` (`start()` assigns two of them after construction, and tests
 * replace `permissionEvaluator` on a constructed plugin), so they go as
 * GETTERS, and each read happens when the body makes it. The logger and the
 * evaluator are objects whose own methods the bodies call, so no receiver
 * changes. `resolveKernelService` is a function-valued field the bodies call
 * through the host, so its receiver is the host and no longer the plugin; the
 * one function ever assigned to it is the arrow function `start()` assigns,
 * which reads no `this`, so each call answers as it did.
 *
 * ## What stays in `security-plugin.ts`, and how it is read
 *
 * The options interface `RlsFilterOptions` keeps its one declaration there,
 * where the RLS filter and every gate read it; this module names it through
 * the class's own signature (below). `PermissionSet` is imported from
 * `@objectstack/spec/security`, the write verdict type from
 * `@objectstack/spec/contracts`, and the platform-ownership floor predicate
 * from `platform-ownership-policies.js`, as `security-plugin.ts` imports them.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */
import type { RecordDepth, SharingWriteVerdict } from '@objectstack/spec/contracts';
import type { PermissionSet } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { resolveCeilingDepth, resolveRecordDepth } from './record-depth.js';
import { isOwnerAnchorUnprovable } from '@objectstack/spec/data';
import { isPlatformOwnershipFloorPolicy } from './platform-ownership-policies.js';
import { isExternalAudienceContext, withoutOperationPrivateKeys } from '@objectstack/core';
import { declaresAllRecords, externalGrantPatch } from './external-owd-grant-stamp.js';
import { delegatedOrganizationRefusal, resolveDelegatorContext } from './explain-engine.js';
import {
  WRITE_BYPASS_WITHHELD_SCOPE,
  withWriteBypassWithheld,
  writeBypassWithheld,
} from './modify-all-holder-record-access.js';

/**
 * The `SecurityPlugin` members the functions below read — every one of them,
 * and no other; each function's `this` is the `Pick` of the members IT reads.
 * Each is typed AS the class member (an indexed access on the class), so a
 * change to a member's signature on the class is a change here too, and naming
 * a member the class does not have is a compile error. See the module header
 * for which members are getters.
 */
export interface SharingVerdictsHost {
  readonly companyDepth: SecurityPlugin['companyDepth'];
  readonly logger: SecurityPlugin['logger'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  readonly resolveKernelService: SecurityPlugin['resolveKernelService'];
  collectRLSPolicies: SecurityPlugin['collectRLSPolicies'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  resolvePreImageFloorDrop: SecurityPlugin['resolvePreImageFloorDrop'];
  resolveSharingWriteVerdict: SecurityPlugin['resolveSharingWriteVerdict'];
  resolveWriteScopeForSharing: SecurityPlugin['resolveWriteScopeForSharing'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
}

/**
 * The layered computation's options, as the class declares them: the
 * `RlsFilterOptions` interface stays in `security-plugin.ts`, and the moved
 * bodies name it exactly as they did.
 */
type RlsFilterOptions = NonNullable<Parameters<SecurityPlugin['computeLayeredRlsFilter']>[4]>;

/** The body of `SecurityPlugin#resolveSharingReadFilter`; the method's docblock there is its contract. */
export async function resolveSharingReadFilter(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext'>,
  object: string,
  context: any,
  resolvedSets?: PermissionSet[],
  /**
   * [ADR-0090 D10] The depth to stamp instead of the one {@link resolveRecordDepth}
   * answers for `resolvedSets` — what step 2.6 stamps on a DELEGATED read,
   * where the agent leg carries the intersected depth and the delegator leg
   * its own ({@link computeDelegatedReadFilter}). Absent on every
   * non-delegated call, which resolves the depth here as before.
   */
  depth?: RecordDepth,
): Promise<Record<string, unknown> | null> {
  const sharing = this.resolveKernelService?.('sharing') as
    | { buildReadFilter?: (o: string, c: any) => Promise<unknown | null> }
    | undefined;
  if (!sharing || typeof sharing.buildReadFilter !== 'function') return null;
  // Mirror the middleware's ADR-0057 D1 depth stash. `resolveRecordDepth`
  // needs the context, its resolved sets and the object's posture — the inputs
  // the middleware feeds it — so the owner-match widens identically here.
  // [#5386] `resolvedSets` lets an in-middleware caller (the
  // controlled_by_parent derivation) pass the sets it already resolved for
  // THIS identity, instead of re-resolving them from the context.
  let readScope: RecordDepth | undefined = depth;
  let heldSets: PermissionSet[] | undefined = resolvedSets;
  if (readScope === undefined) {
    try {
      const permissionSets = resolvedSets ?? (await this.resolvePermissionSetsForContext(context));
      heldSets = permissionSets;
      if (permissionSets.length > 0) {
        const meta = await this.getObjectSecurityMeta(object);
        readScope = await resolveRecordDepth(this, 'read', object, context, permissionSets, { isPrivate: meta.isPrivate });
      }
    } catch {
      // Depth is a WIDENING input: failing to resolve it leaves the owner-match
      // at its narrowest ('own'), which is the safe direction. The sharing call
      // below still runs — and its own failure still denies.
      readScope = undefined;
    }
  }
  // [Ruling of record 6355206139] …and the EXTERNAL OWD seam's stamp, as step
  // 2.6 makes it, so this filter is floored exactly as the find's is. Sets
  // that cannot be resolved stamp nothing: the floor, the narrow direction.
  if (heldSets === undefined && isExternalAudienceContext(context)) {
    heldSets = await this.resolvePermissionSetsForContext(context).catch(() => [] as PermissionSet[]);
  }
  const sets = heldSets ?? [];
  const grantPatch = isExternalAudienceContext(context)
    ? externalGrantPatch(
        context, object, 'read',
        (op) => this.collectRLSPolicies(sets, object, op, (context?.positions ?? []) as string[], context),
        undefined,
        declaresAllRecords(await this.getObjectSecurityMeta(object), this.permissionEvaluator, 'read', object, sets, [readScope]),
      )
    : {};
  const filter = await sharing.buildReadFilter(object, {
    ...context,
    ...(readScope ? { __readScope: readScope } : {}),
    ...grantPatch,
  });
  return (filter ?? null) as Record<string, unknown> | null;
}

/**
 * [Ruling of record 6355206139] The EXTERNAL OWD seam's write-class stamp for
 * a rebuilt context handed to a sharing write gate (see
 * {@link resolveSharingReadFilter}); `{}` for an internal principal. The
 * agent's half of a delegated write over an object without an owner reads the
 * person's grants, as step 2.6 does (`externalGrantHolder`); a person who does
 * not resolve, or has no part in the operation's organization, grants nothing.
 */
async function externalWriteGrantPatch(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  context: any,
  writeScope: RecordDepth | undefined,
  resolvedSets?: PermissionSet[],
): Promise<Record<string, string | undefined>> {
  if (!isExternalAudienceContext(context)) return {};
  const setsOf = (c: any) => this.resolvePermissionSetsForContext(c).catch(() => [] as PermissionSet[]);
  const meta = await this.getObjectSecurityMeta(object);
  let holder: any = context;
  let sets: PermissionSet[];
  const depths = [writeScope];
  if (meta.unownedBusinessObject && context?.onBehalfOf?.userId) {
    const delegator = await resolveDelegatorContext(this.ql, context);
    const speaks = delegator.kind === 'resolved'
      && delegatedOrganizationRefusal(context, delegator.context, this.tenancyPosture) === undefined;
    holder = speaks ? delegator.context : context;
    sets = speaks ? await setsOf(holder) : [];
    if (!writeBypassWithheld(context)) {
      const agentSets = resolvedSets ?? (await setsOf(context));
      depths[0] = await resolveCeilingDepth(this, 'write', object, context, agentSets, { isPrivate: meta.isPrivate });
    }
    depths.push(sets.length > 0 ? await resolveRecordDepth(this, 'write', object, holder, sets, { isPrivate: meta.isPrivate }) : undefined);
  } else {
    sets = resolvedSets ?? (await setsOf(context));
  }
  return externalGrantPatch(
    context,
    object,
    'write',
    (op) => this.collectRLSPolicies(sets, object, op, (holder?.positions ?? []) as string[], holder),
    rlsOperation,
    declaresAllRecords(meta, this.permissionEvaluator, 'write', object, sets, depths),
  );
}

/** The body of `SecurityPlugin#resolveSharingCanEdit`; the method's docblock there is its contract. */
export async function resolveSharingCanEdit(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  object: string,
  recordId: string,
  context: any,
  resolvedSets?: PermissionSet[],
): Promise<boolean> {
  const sharing = this.resolveKernelService?.('sharing') as
    | { canEdit?: (o: string, id: string, c: any) => Promise<boolean> }
    | undefined;
  if (!sharing || typeof sharing.canEdit !== 'function') return true;
  const writeScope = await this.resolveWriteScopeForSharing(object, context, resolvedSets);
  const grantPatch = await externalWriteGrantPatch.call(this, 'update', object, context, writeScope, resolvedSets);
  try {
    return (
      (await sharing.canEdit(object, recordId, { ...context, __writeScope: writeScope, ...grantPatch })) === true
    );
  } catch (e) {
    this.logger.error?.(
      `[security] controlled_by_parent write gate could not resolve the sharing (OWD) edit ` +
        `check for '${object}' record '${recordId}' (user ${context?.userId ?? 'unknown'}) — ` +
        `denying (fail-closed: a child is writable only where its master is, so a master check that ` +
        `cannot be resolved refuses)`,
      e instanceof Error ? e : new Error(String(e)),
    );
    return false;
  }
}

/** The body of `SecurityPlugin#resolveWriteScopeForSharing`; the method's docblock there is its contract. */
export async function resolveWriteScopeForSharing(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext'>,
  object: string,
  context: any,
  resolvedSets?: PermissionSet[],
): Promise<RecordDepth | undefined> {
  try {
    const permissionSets = resolvedSets ?? (await this.resolvePermissionSetsForContext(context));
    if (permissionSets.length === 0) return undefined;
    const meta = await this.getObjectSecurityMeta(object);
    // [ADR-0090 D10, ruling of record 5578140650] The half of a principal that
    // acts for a person is its ceiling, and a ceiling that declares no depth
    // takes none away: step 2.6 stamps the same answer on the write itself.
    // Every caller that asks for this half asks the person's own beside it
    // (the master gate's two passes, the ownership gate's claim), at the
    // depth the person holds.
    const depth = context?.onBehalfOf?.userId ? resolveCeilingDepth : resolveRecordDepth;
    return await depth(this, 'write', object, context, permissionSets, { isPrivate: meta.isPrivate });
  } catch {
    return undefined;
  }
}

/** The body of `SecurityPlugin#resolveSharingWriteVerdict`; the method's docblock there is its contract. */
export async function resolveSharingWriteVerdict(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  recordId: string,
  context: any,
  resolvedSets?: PermissionSet[],
): Promise<SharingWriteVerdict> {
  const method = rlsOperation === 'delete' ? 'checkDelete' : 'checkEdit';
  const sharing = this.resolveKernelService?.('sharing') as
    | Record<string, ((o: string, id: string, c: any) => Promise<SharingWriteVerdict>) | undefined>
    | undefined;
  const probe = sharing?.[method];
  if (typeof probe !== 'function') return 'abstain';
  // [#40216] A context that withholds the Modify All bypass is asked at the
  // holder's own depth: the `org` the bit manufactures is the bit.
  const writeScope = writeBypassWithheld(context)
    ? WRITE_BYPASS_WITHHELD_SCOPE
    : await this.resolveWriteScopeForSharing(object, context, resolvedSets);
  const grantPatch = await externalWriteGrantPatch.call(this, rlsOperation, object, context, writeScope, resolvedSets);
  try {
    const verdict = await probe.call(sharing, object, recordId, {
      ...context,
      __writeScope: writeScope,
      ...grantPatch,
    });
    return verdict === 'allow' || verdict === 'deny' ? verdict : 'abstain';
  } catch (e) {
    this.logger.error?.(
      `[security] the row-level write gate could not resolve the sharing (${method}) verdict ` +
        `for '${object}' record '${recordId}' (user ${context?.userId ?? 'unknown'}) — keeping ` +
        `the platform ownership floor (fail-closed: only a resolved sharing allow, from Modify All Data ` +
        `or an edit-level share, may replace that floor)`,
      e instanceof Error ? e : new Error(String(e)),
    );
    return 'deny';
  }
}

/** The body of `SecurityPlugin#resolvePreImageFloorDrop`; the method's docblock there is its contract. */
export async function resolvePreImageFloorDrop(
  this: Pick<SharingVerdictsHost, 'collectRLSPolicies' | 'resolveSharingWriteVerdict'>,
  rlsOperation: string,
  object: string,
  recordId: string,
  context: any,
  permissionSets: PermissionSet[],
  delegated: boolean,
  onVerdict?: (verdict: SharingWriteVerdict) => void,
): Promise<boolean> {
  if (delegated) return false;
  const floorApplies = this.collectRLSPolicies(
    permissionSets,
    object,
    rlsOperation,
    (context?.positions ?? []) as string[],
    context,
  ).some(isPlatformOwnershipFloorPolicy);
  if (!floorApplies) return false;
  const verdict = await this.resolveSharingWriteVerdict(rlsOperation, object, recordId, context, permissionSets);
  // [ADR-0142 D4] Handed back to a caller that reads the verdict itself (the
  // ownership gate's claim admission), so it is asked once per write.
  onVerdict?.(verdict);
  return verdict === 'allow';
}

/**
 * How many rows' floor decisions {@link predicateWriteFloorDropIds} asks at
 * once ON THE PER-ROW PATH, the one it keeps for a sharing service that
 * serves no set form. Each decision is one `ISharingService.checkEdit` /
 * `checkDelete` call, which reads the store (the row's owner, its shares, the
 * bypass), so the batch bounds how many of those reads one write keeps in
 * flight. The set form chunks for itself.
 */
const PREDICATE_WRITE_FLOOR_DECISION_BATCH = 25;

/**
 * [#35934] The SET form of {@link resolveSharingWriteVerdict}: the tri-state
 * write verdict for each of `recordIds`, asked of the sharing service's
 * `checkEditMany` / `checkDeleteMany` in ONE call, under the context the
 * per-row resolution hands `checkEdit` / `checkDelete` (the write depth stash
 * and the external OWD grant patch, resolved once for the object). Answers
 * `null` when the service serves no set form for this verb, and the caller
 * asks per row instead, with the same answers.
 *
 * Normalised as the per-row form is: any answer that is neither `allow` nor
 * `deny` is `abstain`. Fail-closed as the per-row form is: a probe that throws,
 * or answers anything but one verdict per record, is a `deny` for every
 * record, logged once.
 */
export async function resolveSharingWriteVerdicts(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  recordIds: readonly string[],
  context: any,
  resolvedSets?: PermissionSet[],
): Promise<SharingWriteVerdict[] | null> {
  const method = rlsOperation === 'delete' ? 'checkDeleteMany' : 'checkEditMany';
  const sharing = this.resolveKernelService?.('sharing') as
    | Record<string, ((o: string, ids: readonly string[], c: any) => Promise<unknown>) | undefined>
    | undefined;
  const probe = sharing?.[method];
  if (typeof probe !== 'function') return null;
  if (recordIds.length === 0) return [];
  // [#40216] As the per-row form: a withheld bypass is asked at `own`.
  const writeScope = writeBypassWithheld(context)
    ? WRITE_BYPASS_WITHHELD_SCOPE
    : await this.resolveWriteScopeForSharing(object, context, resolvedSets);
  const grantPatch = await externalWriteGrantPatch.call(this, rlsOperation, object, context, writeScope, resolvedSets);
  try {
    const verdicts = await probe.call(sharing, object, recordIds, {
      ...context,
      __writeScope: writeScope,
      ...grantPatch,
    });
    if (!Array.isArray(verdicts) || verdicts.length !== recordIds.length) {
      throw new Error(
        `${method} answered ${Array.isArray(verdicts) ? `${verdicts.length} verdicts` : 'no list'} for ${recordIds.length} records`,
      );
    }
    return verdicts.map((verdict): SharingWriteVerdict => (verdict === 'allow' || verdict === 'deny' ? verdict : 'abstain'));
  } catch (e) {
    this.logger.error?.(
      `[security] the row-level write gate could not resolve the sharing (${method}) verdicts ` +
        `for ${recordIds.length} '${object}' records (user ${context?.userId ?? 'unknown'}) — keeping ` +
        `the platform ownership floor on each (fail-closed: only a resolved sharing allow, from Modify All Data ` +
        `or an edit-level share, may replace that floor)`,
      e instanceof Error ? e : new Error(String(e)),
    );
    return recordIds.map(() => 'deny');
  }
}

/**
 * [#35802] The PREDICATE write's per-row floor decision: the ids among
 * `candidateIds` whose by-id write would have its platform ownership floor
 * replaced.
 *
 * The decision for each row is {@link resolvePreImageFloorDrop}'s, as the
 * by-id write pre-image gate (step 2.7) asks it for that row: the same write
 * class, the same sets, the same `delegated` exclusion. So a row is in the
 * answer if and only if a by-id write of it would drop the floor — the floor
 * in play and an `allow` from the declared write authority — and the verb
 * boundary (ADR-0111 D3) comes with it: `delete` asks `checkDelete`, which an
 * `edit` share never answers `allow`.
 *
 * [#35934] Asked as a SET where the sharing service serves one
 * ({@link resolveSharingWriteVerdicts}): nothing in the floor test depends on
 * the row, so it is made once, and the verdicts for every candidate come from
 * one `checkEditMany` / `checkDeleteMany` call, whose reads grow per chunk
 * rather than per row. Where the service serves none, each row is asked
 * {@link resolvePreImageFloorDrop} itself, in batches of
 * {@link PREDICATE_WRITE_FLOOR_DECISION_BATCH}. The answers are the same
 * either way; the set form is the per-row verdict for each id.
 *
 * `candidateIds` is the caller's to bound. The middleware hands over only the
 * rows its predicate matches that the caller can read and the floor does not
 * already admit, so the list is at most `PREDICATE_WRITE_READABLE_ID_CAP` long
 * and the write was refused before this ran when the read was longer. A row
 * whose verdict cannot be resolved is a `deny`, so it keeps its floor.
 */
export async function predicateWriteFloorDropIds(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  candidateIds: readonly (string | number | bigint)[],
  context: any,
  permissionSets: PermissionSet[],
  delegated: boolean,
): Promise<(string | number | bigint)[]> {
  if (delegated) return [];
  const setForm = await predicateWriteFloorDropIdsAsSet.call(this, rlsOperation, object, candidateIds, context, permissionSets);
  if (setForm) return setForm;
  const dropped: (string | number | bigint)[] = [];
  for (let start = 0; start < candidateIds.length; start += PREDICATE_WRITE_FLOOR_DECISION_BATCH) {
    const batch = candidateIds.slice(start, start + PREDICATE_WRITE_FLOOR_DECISION_BATCH);
    const decisions = await Promise.all(
      batch.map((id) =>
        this.resolvePreImageFloorDrop(rlsOperation, object, String(id), context, permissionSets, false),
      ),
    );
    batch.forEach((id, i) => {
      if (decisions[i] === true) dropped.push(id);
    });
  }
  return dropped;
}

/**
 * [#35934] {@link predicateWriteFloorDropIds} through the set form, or `null`
 * when the host cannot ask one (a host without the members, or a sharing
 * service without `checkEditMany` / `checkDeleteMany`). The floor test is
 * {@link resolvePreImageFloorDrop}'s, made once; a row is dropped exactly when
 * its verdict is `allow`, as there.
 */
async function predicateWriteFloorDropIdsAsSet(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  candidateIds: readonly (string | number | bigint)[],
  context: any,
  permissionSets: PermissionSet[],
): Promise<(string | number | bigint)[] | null> {
  const method = rlsOperation === 'delete' ? 'checkDeleteMany' : 'checkEditMany';
  const sharing = this.resolveKernelService?.('sharing') as Record<string, unknown> | undefined;
  if (typeof sharing?.[method] !== 'function') return null;
  const host = this;
  const floorApplies = host.collectRLSPolicies(
    permissionSets,
    object,
    rlsOperation,
    (context?.positions ?? []) as string[],
    context,
  ).some(isPlatformOwnershipFloorPolicy);
  if (!floorApplies) return [];
  const verdicts = await resolveSharingWriteVerdicts.call(
    host,
    rlsOperation,
    object,
    candidateIds.map(String),
    context,
    permissionSets,
  );
  if (!verdicts) return null;
  return candidateIds.filter((_, i) => verdicts[i] === 'allow');
}

/**
 * [#40216] Is the record-access question asked for this caller and write at
 * all (`modify-all-holder-record-access.ts`)? An `update`, by a caller acting
 * for no one else, who holds Modify All on the object, where a policy other
 * than the platform floor stands in the update collection: only there does the
 * composition keep a Modify All holder's row bounded by an authored term, so
 * only there can the answer change it.
 */
export function asksModifyAllRecordAccess(
  host: Pick<SharingVerdictsHost, 'collectRLSPolicies' | 'permissionEvaluator'>,
  rlsOperation: string,
  object: string,
  context: any,
  permissionSets: PermissionSet[],
  isPrivate: boolean | undefined,
): boolean {
  if (rlsOperation !== 'update') return false;
  if (context?.onBehalfOf?.userId) return false;
  if (!host.permissionEvaluator.hasSuperuserWriteBypass(object, permissionSets, { isPrivate })) return false;
  return host
    .collectRLSPolicies(permissionSets, object, rlsOperation, (context?.positions ?? []) as string[], context)
    .some((p) => !isPlatformOwnershipFloorPolicy(p));
}

/**
 * What admits a Modify All holder's update of a row once the bypass is
 * withheld: `owned` (the holder is the record's owner) or `granted` (an `edit`
 * share or the record's queue, on a row the holder does not own).
 */
export type ModifyAllRecordAccessBasis = 'owned' | 'granted';

/**
 * [#40216, #40217] The basis of each of `recordIds`, rows the authority
 * answered `allow` for with the bypass withheld, told by the stored `owner_id`
 * read under the caller's own context (the rows were matched by a read the
 * caller may make). A row whose owner cannot be told has no entry: a read that
 * fails, a row it does not return, and, for `owned`, an object whose owner
 * column its declaration does not prove (`isOwnerAnchorUnprovable`, as the
 * owner term asks). It keeps the composition as it stood, never a
 * wider one.
 */
async function recordAccessBases(
  host: Pick<SharingVerdictsHost, 'ql'>,
  object: string,
  recordIds: readonly (string | number | bigint)[],
  context: any,
): Promise<ReadonlyMap<string, ModifyAllRecordAccessBasis>> {
  const bases = new Map<string, ModifyAllRecordAccessBasis>();
  if (recordIds.length === 0 || !host.ql || context?.userId == null) return bases;
  try {
    const rows = await host.ql.find(object, {
      where: { id: { $in: [...recordIds] } },
      fields: ['id', 'owner_id'],
      limit: recordIds.length + 1,
      context: withoutOperationPrivateKeys((context ?? {}) as Record<string, unknown>),
    } as never);
    const me = String(context.userId);
    const schema: unknown = host.ql.getSchema?.(object);
    const ownerProvable = !!schema && !isOwnerAnchorUnprovable(schema);
    for (const row of Array.isArray(rows) ? (rows as Array<{ id?: unknown; owner_id?: unknown }>) : []) {
      if (!row || row.id == null) continue;
      if (String(row.owner_id ?? '') !== me) bases.set(String(row.id), 'granted');
      else if (ownerProvable) bases.set(String(row.id), 'owned');
    }
  } catch {
    return new Map();
  }
  return bases;
}

/**
 * [#40216, #40217] Does record access, asked with the bypass withheld and at
 * the holder's own depth (`modify-all-holder-record-access.ts`), admit a
 * Modify All holder's by-id update of this row, and on which basis? `null`
 * wherever the question is not asked ({@link asksModifyAllRecordAccess}),
 * wherever the authority does not answer `allow` (a verdict that cannot be
 * resolved is `deny`), and wherever the basis cannot be told
 * ({@link recordAccessBases}).
 *
 * Either basis leaves the defaulted post-image check out, as for a member
 * without the bit. They differ on a change of the row's owner or queue: the
 * transfer the bit implies reaches an `owned` row (ruling of record
 * 7879726543), a `granted` one takes an explicit `allowTransfer`.
 */
export async function resolveModifyAllRecordAccessBasis(
  this: Pick<SharingVerdictsHost, 'collectRLSPolicies' | 'permissionEvaluator' | 'ql' | 'resolveSharingWriteVerdict'>,
  rlsOperation: string,
  object: string,
  recordId: string,
  context: any,
  permissionSets: PermissionSet[],
  isPrivate: boolean | undefined,
): Promise<ModifyAllRecordAccessBasis | null> {
  if (!asksModifyAllRecordAccess(this, rlsOperation, object, context, permissionSets, isPrivate)) return null;
  const verdict = await this.resolveSharingWriteVerdict(
    rlsOperation,
    object,
    recordId,
    withWriteBypassWithheld((context ?? {}) as Record<string, unknown>),
    permissionSets,
  );
  if (verdict !== 'allow') return null;
  return (await recordAccessBases(this, object, [recordId], context)).get(String(recordId)) ?? null;
}

/**
 * [#40216] Does record access admit the holder's update of a row they do NOT
 * own (basis `granted`)? What the row's PRE-image gate asks
 * ({@link RlsFilterOptions.modifyAllRecordAccess}): a row the holder owns is
 * admitted there by the owner term (`modify-all-owner-delete-term.ts`).
 */
export async function resolveModifyAllRecordAccess(
  this: ThisParameterType<typeof resolveModifyAllRecordAccessBasis>,
  ...args: Parameters<typeof resolveModifyAllRecordAccessBasis>
): Promise<boolean> {
  return (await resolveModifyAllRecordAccessBasis.call(this, ...args)) === 'granted';
}

/**
 * [#40216, #40217] The set form of {@link resolveModifyAllRecordAccessBasis}
 * for a predicate write: the ids among `recordIds` record access admits for
 * the holder, per basis. One `checkEditMany` call where the sharing service
 * serves it, otherwise the per-row question in batches of
 * {@link PREDICATE_WRITE_FLOOR_DECISION_BATCH}; the answers are the same.
 */
export async function modifyAllRecordAccessIds(
  this: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveSharingWriteVerdict' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  rlsOperation: string,
  object: string,
  recordIds: readonly (string | number | bigint)[],
  context: any,
  permissionSets: PermissionSet[],
  isPrivate: boolean | undefined,
): Promise<Record<ModifyAllRecordAccessBasis, (string | number | bigint)[]>> {
  if (recordIds.length === 0 || !asksModifyAllRecordAccess(this, rlsOperation, object, context, permissionSets, isPrivate)) {
    return { owned: [], granted: [] };
  }
  const withheld = withWriteBypassWithheld((context ?? {}) as Record<string, unknown>);
  const verdicts = await resolveSharingWriteVerdicts.call(this, rlsOperation, object, recordIds.map(String), withheld, permissionSets);
  const admitted: (string | number | bigint)[] = [];
  if (verdicts) {
    admitted.push(...recordIds.filter((_, i) => verdicts[i] === 'allow'));
  } else {
    for (let start = 0; start < recordIds.length; start += PREDICATE_WRITE_FLOOR_DECISION_BATCH) {
      const batch = recordIds.slice(start, start + PREDICATE_WRITE_FLOOR_DECISION_BATCH);
      const answers = await Promise.all(
        batch.map((id) => this.resolveSharingWriteVerdict(rlsOperation, object, String(id), withheld, permissionSets)),
      );
      batch.forEach((id, i) => {
        if (answers[i] === 'allow') admitted.push(id);
      });
    }
  }
  const bases = await recordAccessBases(this, object, admitted, context);
  const on = (basis: ModifyAllRecordAccessBasis) => admitted.filter((id) => bases.get(String(id)) === basis);
  return { owned: on('owned'), granted: on('granted') };
}

/** The body of `SecurityPlugin#delegatorOwnWriteFloorOptions`; the method's docblock there is its contract. */
export async function delegatorOwnWriteFloorOptions(
  this: Pick<SharingVerdictsHost, 'resolvePreImageFloorDrop'>,
  rlsOperation: string,
  object: string,
  recordId: string,
  delegatorContext: any,
  delegatorSets: PermissionSet[],
  masterGateCoversThisWrite: boolean,
): Promise<RlsFilterOptions> {
  const dropPlatformOwnershipFloor = await this.resolvePreImageFloorDrop(
    rlsOperation,
    object,
    recordId,
    delegatorContext,
    delegatorSets,
    false,
  );
  return { dropPlatformOwnershipFloor, masterGateCoversThisWrite };
}
