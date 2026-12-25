// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44927] Whether the read and write doors skip an object's own row rules
 * (business RLS, Layer 1) for a holder of View All / Modify All: ONE function,
 * asked by the doors that decide it (`security-plugin-rls-filter.ts`) and by
 * the explanation that reports it (`explain-engine.ts`), so an explanation
 * cannot say that the rules are skipped where the door keeps them.
 *
 * [ADR-0066 ①] Holding the bit is not enough. The rules are skipped only on an
 * object whose posture permits it: a private object, one with tenancy off, or
 * one the sign-in library manages. On every other object an authored row rule
 * still narrows a View All holder.
 *
 * A module of its own, with no import from the plugin, so the explain engine
 * reads the decision without loading `security-plugin.ts`.
 */
import type { PermissionSet } from '@objectstack/spec/security';
import type { PermissionEvaluator } from './permission-evaluator.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';

/** The posture facts of `getObjectSecurityMeta` the decision reads; an absent one is `false`. */
export interface SuperuserSkipPosture {
  isPrivate: boolean;
  tenancyDisabled?: boolean;
  isBetterAuthManaged?: boolean;
}

/** The object's half: private, platform-global (tenancy off) or managed by better-auth (ADR-0066 ①). */
export function posturePermits(meta: SuperuserSkipPosture): boolean {
  return meta.isPrivate || meta.tenancyDisabled === true || meta.isBetterAuthManaged === true;
}

/**
 * True where `operation`, asked by a holder of `sets`, runs without the
 * object's own row rules. A write needs Modify All; every other operation is a
 * read and needs View All or Modify All. A lifecycle verb is the write class
 * it is judged as (#30237).
 */
export function rowRulesSkippedForSuperuser(
  evaluator: Pick<PermissionEvaluator, 'hasSuperuserReadBypass' | 'hasSuperuserWriteBypass'>,
  meta: SuperuserSkipPosture,
  object: string,
  operation: string,
  sets: PermissionSet[],
): boolean {
  if (!posturePermits(meta)) return false;
  const rlsOperation = rlsOperationForVerb(operation);
  const isWrite = rlsOperation === 'insert' || rlsOperation === 'update' || rlsOperation === 'delete';
  return isWrite
    ? evaluator.hasSuperuserWriteBypass(object, sets, { isPrivate: meta.isPrivate })
    : evaluator.hasSuperuserReadBypass(object, sets, { isPrivate: meta.isPrivate });
}
