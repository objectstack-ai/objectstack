// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What ONE principal's by-id write of ONE row is held to at the pre-image gate
 * (step 2.7 of the authz middleware), once that principal's floor decision is
 * made: the write-class filter the stored row must satisfy, and the options its
 * post-image check (step 3.6) composes with.
 *
 * One function, asked by both principals of the gate. The caller asks it for
 * their own write. On an on-behalf-of write ([ADR-0090 D10]) the gate asks it
 * again for the person the caller acts for, with THAT person's sets, context
 * and floor decision, so what the person's half of the intersection allows is
 * what their own direct request would be given, by construction and not by a
 * second model of it (#46791, on ruling of record 5578140650: the ceiling only
 * subtracts, and what it subtracts is written down).
 */

import type { PermissionSet } from '@objectstack/spec/security';
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
import type { SecurityPlugin } from './security-plugin.js';
import { readUnlessRefused } from './security-plugin.js';
import { resolveModifyAllRecordAccessBasis } from './security-plugin-sharing-verdicts.js';

type RlsFilterOptions = NonNullable<Parameters<SecurityPlugin['computeLayeredRlsFilter']>[4]>;

/** The `SecurityPlugin` members read here, each typed as the class member. */
export interface ByIdWriteCompositionHost {
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  collectRLSPolicies: SecurityPlugin['collectRLSPolicies'];
  computeRlsFilter: SecurityPlugin['computeRlsFilter'];
  resolveSharingWriteVerdict: SecurityPlugin['resolveSharingWriteVerdict'];
}

/** The write judged, the same for every principal asked. */
export interface ByIdWriteQuestion {
  readonly object: string;
  readonly rlsOperation: string;
  readonly recordId: string | number | bigint;
  readonly isPrivate: boolean | undefined;
  /** Does the write name the row's owner, queue or company (`asksForTransfer`)? */
  readonly asksForTransfer: boolean;
  /** Runs a read the platform makes on the write's behalf. */
  readonly read: <T>(run: () => Promise<T>) => Promise<T>;
}

export interface ByIdWriteComposition {
  /** The filter the stored row must satisfy; `null` binds nothing. */
  readonly filter: Record<string, unknown> | null;
  /** What the post-image check composes with. */
  readonly options: RlsFilterOptions;
  /**
   * [#40216] The row is admitted for a Modify All holder by record access
   * ALONE (an `edit` share, the queue): the transfer the bit implies does not
   * reach it, an explicit `allowTransfer` does.
   */
  readonly recordAccessAlone: boolean;
}

/** The composition of `question` for one principal; see the module doc. */
export async function composeByIdWrite(
  host: ByIdWriteCompositionHost,
  question: ByIdWriteQuestion,
  permissionSets: PermissionSet[],
  context: any,
  floor: Pick<RlsFilterOptions, 'dropPlatformOwnershipFloor' | 'masterGateCoversThisWrite'>,
): Promise<ByIdWriteComposition> {
  const { object, rlsOperation, recordId, isPrivate } = question;
  // [#40216] A Modify All holder's update the bypass `allow` replaced the
  // floor for: does record access alone admit it, as it admits a member
  // without the bit? Asked only where the answer can move the composition
  // (`modify-all-holder-record-access.ts`).
  //
  // [#40217, ruling of record 7879726543] A row the holder OWNS is admitted
  // below by the owner term, as before, and only its post-image reads this
  // answer: no stand-in check, as for a plain owner, so the holder may hand it
  // to someone else under the transfer the bit implies.
  const basis = floor.dropPlatformOwnershipFloor
    ? await resolveModifyAllRecordAccessBasis.call(
        host, rlsOperation, object, String(recordId), context, permissionSets, isPrivate,
      )
    : null;
  const modifyAllRecordAccess = basis === 'granted';
  const filterWith = (recordAccess: boolean) =>
    host.computeRlsFilter(permissionSets, object, rlsOperation, context, { ...floor, modifyAllRecordAccess: recordAccess });
  const filter = await filterWith(modifyAllRecordAccess);
  const options: RlsFilterOptions = { ...floor, modifyAllRecordAccess: basis !== null };
  // [#40216] Admitted by an `edit` share or the queue alone? Asked only where
  // the write asks for the transfer grant, which is where the answer is read.
  if (!modifyAllRecordAccess || !question.asksForTransfer) return { filter, options, recordAccessAlone: false };
  const withoutRecordAccess = await filterWith(false);
  const otherwise = withoutRecordAccess
    ? await readUnlessRefused(() => question.read(() =>
        host.ql.findOne(object, {
          where: { $and: [{ id: recordId }, markFilterSubtreeProvenance({ $and: [withoutRecordAccess] }, 'policy')] },
          context,
        }),
      ))
    : { refused: false, value: true };
  const recordAccessAlone = otherwise.refused || !otherwise.value;
  // A row the composition admits anyway, written with the transfer the bit
  // implies (no explicit `allowTransfer`): the holder's own composition decides
  // it, post-image check included, exactly as before record access was asked.
  // Record access does not also drop the check on a write that moves the row's
  // owner or queue.
  if (!recordAccessAlone && !host.permissionEvaluator.hasExplicitTransferGrant(object, permissionSets, { isPrivate })) {
    return { filter, options: { ...options, modifyAllRecordAccess: false }, recordAccessAlone };
  }
  return { filter, options, recordAccessAlone };
}
