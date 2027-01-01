// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25223 cut 8] The addressed-write readers of `SecurityPlugin`, moved out of
 * `security-plugin.ts`:
 *
 * - `addressedByIdWriteId` and `addressedPredicateWrite`, which say whether an
 *   UPDATE or DELETE is the by-id or the predicate write the caller addressed,
 *   read from the engine's own dispatch predicates (#21771, #21829).
 * - `readableRowsScopeForPredicateWrite`, the read door's answer for the
 *   caller's own predicate, as the id scope a predicate write's matched set is
 *   narrowed to (#21829).
 * - `extractSingleId`, the single scalar id an update or delete names.
 * - `readRowById`, the by-id row read every provenance and pre-image gate
 *   shares, whose `null` means absent and only absent (#7505).
 *
 * `isMalformedId` ([#47118]) is no moved body: it was written here later, and its
 * docblock is its contract. The rest of this header speaks of the moved ones.
 *
 * A MOVE, not a redesign. Each moved function below is the body of the
 * `SecurityPlugin` method of the same name as it stood, re-indented one level
 * and otherwise unedited: the same exclusions, the same engine dispatch
 * verdicts, the same read under the caller's context with the same cap and
 * the same refusal above it, the same fail-closed errors when no engine is
 * wired, and a store fault still propagates as raised.
 *
 * ## How the moved bodies reach the class
 *
 * The shape cuts 1 to 7 used (`security-plugin-object-inputs.ts`, whose header
 * carries the reasoning). The class keeps all five private methods — the
 * published `dist/*.d.ts` lists each one's name, docblock and position. Three
 * of the bodies read no member (`addressedByIdWriteId`,
 * `addressedPredicateWrite`, `extractSingleId`), so their methods call their
 * functions directly, as cut 1's `extractTargetField` does. The other two read
 * `ql` alone, and each method's body is a literal of that one
 * {@link AddressedWritesHost} member plus a `.call`. Every caller still reaches
 * these methods through the plugin, so a test double or spy set on the plugin
 * is still the one the gates reach. Two of the methods were async and their
 * functions still are; each of those methods now returns its function's
 * promise.
 *
 * `ql` is not declared `readonly` (`start()` assigns it after construction),
 * so it goes as a GETTER, by the rule cut 1 set, and each read happens when the
 * body makes it.
 *
 * ## What stays in `security-plugin.ts`, and how it is read
 *
 * Three members of the same family stay in the class whole, because each body
 * is no longer than its stub would be: `declaresControlledByParent`,
 * `callerCannotReadAddressedRow` and `getCallerPreImage`. `extractSingleId`
 * has no docblock of its own: its docblock is the first of the two that sit
 * above `declaresControlledByParent`'s, and it stays there.
 *
 * Four module-level values the predicate write's read question reads stay
 * there too, and are imported here by value. `readUnlessRefused`, the
 * three-way classification of a caller-context read, is exported for this
 * module: `absentUnderCallerRead` and `unreadableUnderCallerRead` there ask it
 * too. `PREDICATE_WRITE_READABLE_ID_CAP`, `predicateWriteReadableCapError` and
 * `copyOfCallerPredicate` were exported by cut 3, for the predicate-write
 * master set in `security-plugin-cbp-write-gate.ts`, which imports them from
 * there. Each is read only inside a function body, at call time, never while
 * either module evaluates, so the two-way import is safe under ESM, and the
 * published bundle holds one module.
 *
 * The imports only these bodies read moved here: the engine's delete dispatch
 * predicate and its input type from `@objectstack/metadata-core`, and the
 * operation-private key strip from `@objectstack/core`. The update dispatch
 * predicate and its data type are imported from `@objectstack/metadata-core`,
 * as `security-plugin.ts` imports them.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */

import type { SecurityPlugin } from './security-plugin.js';
import {
  copyOfCallerPredicate,
  PREDICATE_WRITE_READABLE_ID_CAP,
  predicateWriteReadableCapError,
  readUnlessRefused,
  unreadableUnderCallerRead,
} from './security-plugin.js';
import { askedByAWrite, recordNotFoundError, withoutOperationPrivateKeys } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import { declaredHttpStatus } from '@objectstack/types';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';
import {
  resolveEngineDeleteDispatch,
  resolveEngineUpdateDispatch,
  type EngineDeleteDispatchInput,
  type EngineUpdateDispatchData,
} from '@objectstack/metadata-core';

/**
 * The `SecurityPlugin` member the functions below read — the one, and no
 * other; each function's `this` is the `Pick` of the members IT reads. It is
 * typed AS the class member (an indexed access on the class), so a change to
 * its signature on the class is a change here too. See the module header for
 * why it is a getter.
 */
export interface AddressedWritesHost {
  readonly ql: SecurityPlugin['ql'];
}

/** The body of `SecurityPlugin#addressedByIdWriteId`; the method's docblock there is its contract. */
export function addressedByIdWriteId(
  opCtx: any,
  nested: boolean,
  referentialFieldClear: boolean,
): unknown {
  if (nested || referentialFieldClear) return undefined;
  if (opCtx.operation === 'update') {
    const data = opCtx.data;
    if (data == null || typeof data !== 'object') return undefined;
    const route = resolveEngineUpdateDispatch(data as EngineUpdateDispatchData, opCtx.options);
    return route.kind === 'by-id' ? route.id : undefined;
  }
  // [#30237] `purge` is a delete (`rlsOperationForVerb`): the permanent
  // delete addresses its row by `where.id` exactly as a delete does, while
  // `purge(entryId)` / `empty(object)` carry no `where` and resolve no row.
  if (rlsOperationForVerb(opCtx.operation) === 'delete') {
    const route = resolveEngineDeleteDispatch(opCtx.options as EngineDeleteDispatchInput | undefined);
    return route.kind === 'by-id' ? route.id : undefined;
  }
  return undefined;
}

/** The body of `SecurityPlugin#addressedPredicateWrite`; the method's docblock there is its contract. */
export function addressedPredicateWrite(
  opCtx: any,
  nested: boolean,
  referentialFieldClear: boolean,
): boolean {
  if (nested || referentialFieldClear) return false;
  if (opCtx.operation === 'update') {
    const data = opCtx.data;
    if (data == null || typeof data !== 'object') return false;
    return resolveEngineUpdateDispatch(data as EngineUpdateDispatchData, opCtx.options).kind === 'multi';
  }
  if (rlsOperationForVerb(opCtx.operation) === 'delete') {
    return resolveEngineDeleteDispatch(opCtx.options as EngineDeleteDispatchInput | undefined).kind === 'multi';
  }
  return false;
}

/** The body of `SecurityPlugin#readableRowsScopeForPredicateWrite`; the method's docblock there is its contract. */
export async function readableRowsScopeForPredicateWrite(
  this: Pick<AddressedWritesHost, 'ql'>,
  opCtx: any,
): Promise<Record<string, unknown>> {
  if (typeof this.ql?.find !== 'function') {
    // The read question cannot be asked, and a write that cannot be narrowed
    // must not run un-narrowed. Unreachable in a real deployment — `start()`
    // registers no security middleware at all without a query engine — but a
    // non-conforming engine double fails closed rather than writing wide.
    throw new Error(
      `[Security] Cannot narrow the predicate ${opCtx.operation} on '${opCtx.object}' to the rows the ` +
        `caller can read: no query engine is available to ask.`,
    );
  }
  const callerWhere = (opCtx.options as { where?: unknown } | undefined)?.where;
  // [ruling 6429330267] The list decides which rows are written, so it is asked
  // on the write's behalf: a row read by a right to read alone is not on it.
  const answer = await readUnlessRefused(() => askedByAWrite(() =>
    this.ql.find(opCtx.object, {
      ...(callerWhere != null ? { where: copyOfCallerPredicate(callerWhere) } : {}),
      fields: ['id'],
      limit: PREDICATE_WRITE_READABLE_ID_CAP + 1,
      // [#7145] The caller's envelope minus the operation-private keys: the
      // write's own stamps (`__writeScope`, …) are not inputs to a read, and
      // a copy keeps the read's stamps off the write's context.
      context: withoutOperationPrivateKeys((opCtx.context ?? {}) as Record<string, unknown>),
    }),
  ));
  // [#21829, ruling B] A caller the read door refuses writes none of the
  // object's records: the read door's refusal is the predicate write's answer,
  // before the write runs. The by-id leg refuses the same caller too (step
  // 2.7).
  if (answer.refused) throw answer.error;
  const rows: unknown[] = Array.isArray(answer.value) ? answer.value : [];
  if (rows.length > PREDICATE_WRITE_READABLE_ID_CAP) {
    throw predicateWriteReadableCapError(opCtx.object, opCtx.operation);
  }
  const ids = rows
    .map((r) => (r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined))
    .filter((id) => id !== undefined && id !== null);
  return { id: { $in: ids } };
}

/**
 * The body of `SecurityPlugin#extractSingleId`. Its contract is the docblock
 * there that sits above `declaresControlledByParent`'s.
 */
export function extractSingleId(
  opCtx: any,
): string | number | bigint | null {
  const isScalar = (v: unknown): v is string | number | bigint =>
    v !== null && (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint');
  const data = opCtx?.data;
  if (data && typeof data === 'object' && !Array.isArray(data) && isScalar(data.id)) {
    return data.id;
  }
  const where = opCtx?.options?.where;
  if (where && typeof where === 'object' && 'id' in where && isScalar((where as any).id)) {
    return (where as any).id;
  }
  return null;
}

/**
 * [#21771 · ruling 6429330267] What a by-id write is answered once the read
 * asked on its behalf (`SecurityPlugin#getCallerPreImage`) returned no row: not
 * found, as for an id no row carries, or `refusal` to a caller whose plain read
 * (`read`) does return the row, since nothing is disclosed to them. ⛔ It only
 * words a refusal that already stands: no write is decided on the plain read.
 */
export async function refusalOfUnreadableRow(
  read: () => Promise<unknown>,
  opCtx: any,
  id: unknown,
  refusal: unknown,
): Promise<unknown> {
  return (await unreadableUnderCallerRead(read))
    ? recordNotFoundError(opCtx.object, id as string | number, opCtx.context)
    : refusal;
}

/**
 * [#47118] Whether the caller's own by-id read was refused (`refusal`) over an id
 * that no record of the object can have, such as `abc` for a uuid key. The write
 * is then answered that refusal, as a read of the id is.
 *
 * The refusal alone does not say whether the id or a row-level policy is at
 * fault, and a policy's stays the record-level 403 ([#40773]). So the id is asked
 * once more by itself, as the platform, where the write runs. Only whether that
 * read is refused is used, never a row: it follows from the id and the key's
 * type, so it is the same whether a record exists or not. A store fault
 * propagates as raised (#7505).
 *
 * Inside an open transaction on PostgreSQL that can be a 500: the server refuses
 * a malformed uuid after the statement was sent, which ends the transaction, and
 * with it this second read. Nothing is written.
 */
export async function isMalformedId(
  this: Pick<AddressedWritesHost, 'ql'>,
  opCtx: any,
  id: unknown,
  refusal: unknown,
): Promise<boolean> {
  if (!isInvalidFilter(refusal)) return false;
  const transaction = opCtx.context?.transaction;
  const alone = await readUnlessRefused(() => this.ql.findOne(opCtx.object, {
    where: { id },
    fields: ['id'],
    context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) },
  }));
  return alone.refused && isInvalidFilter(alone.error);
}

const isInvalidFilter = (error: unknown): boolean =>
  (error as { code?: unknown } | null | undefined)?.code === StandardErrorCode.enum.INVALID_FILTER && declaredHttpStatus(error) === 400;

/** The body of `SecurityPlugin#readRowById`; the method's docblock there is its contract. */
export async function readRowById(
  this: Pick<AddressedWritesHost, 'ql'>,
  object: string,
  id: unknown,
  context: any,
): Promise<Record<string, unknown> | null> {
  // Not a read at all: there is no id to look one up by. Every call site
  // already screens this; the guard is defence, and `null` is honest here
  // because nothing was ever asked of the store.
  if (id == null) return null;
  if (typeof this.ql?.findOne !== 'function') {
    // The third collapsed fact, and it is not absence either: the probe
    // could not run. Unreachable in a real deployment — `start()` registers
    // no security middleware at all without a query engine, so no gate can
    // reach this line — but a non-conforming engine double must fail closed
    // rather than manufacture a 404 for a row nobody looked for.
    throw new Error(
      `[Security] Cannot verify record '${String(id)}' on '${object}': no query engine is available to read it.`,
    );
  }
  const row = await this.ql.findOne(object, { where: { id }, context });
  return row && typeof row === 'object' ? (row as Record<string, unknown>) : null;
}
