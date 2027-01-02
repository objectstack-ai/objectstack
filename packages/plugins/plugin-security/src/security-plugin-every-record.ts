// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `canReadEveryRecord`: does a caller read every record of an object that the
 * organization wall leaves them? `ISecurityService.canReadEveryRecord` is the
 * contract; this module is its one implementation.
 *
 * It answers from the layers `getReadFilter` composes, asked one by one instead
 * of composed, because the composed filter cannot tell the wall (Layer 0, which
 * is expected) from a rule that keeps records back. ⛔ No layer is derived here:
 * each is the method the read door itself asks.
 *
 *  1. the object-level read, by a grant (`canReadObject` with `byGrant`);
 *  2. the row rules: Layer 0 does not deny, and Layer 1 composes to nothing;
 *  3. the sharing scope is empty;
 *  4. no middleware is registered for the object by name. Such a gate narrows a
 *     read by its own rule, which no layer above knows, so the answer is no,
 *     also where the engine cannot say. A caller who is the platform
 *     administrator the wall's exemption asks for is answered by 1 to 3 alone;
 *  5. a `controlled_by_parent` object is read through its master, so the same
 *     answer is asked of the master, up the chain. The read door always writes a
 *     filter for such an object, whoever asks, so the filter's presence says
 *     nothing.
 *
 * An on-behalf-of caller reads what both principals read, so both legs answer
 * every step.
 */

import type { SecurityPlugin } from './security-plugin.js';
import type { PermissionSet } from '@objectstack/spec/security';
import { delegatedOrganizationRefusal } from './explain-engine.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';
import { delegatedSharingReadFilter } from './security-plugin-read-filter.js';

/**
 * The `SecurityPlugin` members {@link canReadEveryRecord} reads, each typed AS
 * the class member, as the sibling modules type theirs.
 */
export interface EveryRecordHost {
  readonly companyDepth: SecurityPlugin['companyDepth'];
  readonly logger: SecurityPlugin['logger'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  canReadEveryRecord: SecurityPlugin['canReadEveryRecord'];
  canReadObject: SecurityPlugin['canReadObject'];
  computeLayeredRlsFilter: SecurityPlugin['computeLayeredRlsFilter'];
  controlledByParentChainRefusal: SecurityPlugin['controlledByParentChainRefusal'];
  declaresControlledByParent: SecurityPlugin['declaresControlledByParent'];
  detailCompanyPart: SecurityPlugin['detailCompanyPart'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  resolveCbpRelation: SecurityPlugin['resolveCbpRelation'];
  resolveDelegatorForContext: SecurityPlugin['resolveDelegatorForContext'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  resolveSharingReadFilter: SecurityPlugin['resolveSharingReadFilter'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
}

/** One principal of the read: its context and the sets it holds. */
interface ReadLeg {
  readonly context: any;
  readonly sets: PermissionSet[];
}

/** The body of `SecurityPlugin#canReadEveryRecord`; the contract member's docblock is its contract. */
export async function canReadEveryRecord(
  this: EveryRecordHost,
  object: string,
  context?: any,
): Promise<boolean> {
  const objectName = String(object ?? '');
  if (!objectName) return false;
  if (context?.isSystem) return true;
  try {
    // 1. Refuses a caller with no principal or no set, an object it cannot
    //    resolve, and an on-behalf-of link the read door refuses.
    if (!(await this.canReadObject(objectName, context, { byGrant: true }))) return false;

    const own: ReadLeg = { context, sets: await this.resolvePermissionSetsForContext(context) };
    let delegator: ReadLeg | null = null;
    if (context?.onBehalfOf?.userId) {
      const resolved = await this.resolveDelegatorForContext(context);
      if (resolved.kind !== 'resolved') return false;
      if (delegatedOrganizationRefusal(context, resolved.context, this.tenancyPosture) !== undefined) return false;
      delegator = { context: resolved.context, sets: await this.resolvePermissionSetsForContext(resolved.context) };
      if (delegator.sets.length === 0) return false;
    }
    const legs = delegator ? [own, delegator] : [own];

    // 2. The row rules, layer by layer; and 4. an object with a gate of its own.
    const mayBeGated = this.ql?.hasObjectMiddleware?.(objectName) !== false;
    for (const leg of legs) {
      const layers = await this.computeLayeredRlsFilter(leg.sets, objectName, 'find', leg.context);
      if (layers.tenantLayer0Verdict.kind === 'deny' || layers.layer0 === RLS_DENY_FILTER) return false;
      if (layers.layer1 !== null) return false;
      if (mayBeGated && !layers.callerIsPlatformAdmin) return false;
    }

    // 3. Record sharing, both of the read door's calls for an on-behalf-of read.
    const sharing = delegator
      ? await delegatedSharingReadFilter.call(this, objectName, own, delegator)
      : await this.resolveSharingReadFilter(objectName, context);
    if (sharing !== null) return false;

    // 5. A detail object is read through its master.
    if (!this.declaresControlledByParent(objectName)) return true;
    const relation = this.resolveCbpRelation(objectName);
    // No master, a chain that turns in a circle or one past the depth bound:
    // the read door returns no record.
    if (!relation || this.controlledByParentChainRefusal(objectName, relation) !== null) return false;
    // [#48183] A detail held to its own company keeps the other companies' rows back.
    for (const leg of legs) {
      if ((await this.detailCompanyPart(objectName, leg.context, leg.sets)) !== null) return false;
    }
    // A record under no master (an optional reference left empty) is read by a
    // holder of View All on the detail, and by its owner alone otherwise.
    if (relation.optional && !legs.every((leg) => this.permissionEvaluator.hasSuperuserReadBypass(objectName, leg.sets))) {
      return false;
    }
    return await this.canReadEveryRecord(relation.master, context);
  } catch (e) {
    this.logger.error?.(
      `[security] canReadEveryRecord could not resolve the read of '${objectName}' ` +
        `(user ${context?.userId ?? 'unknown'}) — answering no (fail-closed)`,
      e instanceof Error ? e : new Error(String(e)),
    );
    return false;
  }
}
