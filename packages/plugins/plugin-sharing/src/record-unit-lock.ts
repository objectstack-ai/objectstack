// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] The lock of an object, by which a save that puts a row of a rule on a
 * record and a write of that rule are one after the other. The rule is one that takes
 * its business unit from the record (`record-unit-rule.ts`).
 *
 * A save takes it shared, before it reads the object's rules, and a rule write takes it
 * alone, before it removes anything. So of the two one has ended when the other reads,
 * and when both are stored the record has no row that the stored rule does not give.
 *
 * ⛔ What is read or removed under the lock is a statement of its own, sent after it: one
 * statement for both would answer from before the wait. And at read committed alone:
 * above it, the later statement still answers from the snapshot the transaction began
 * with, so nothing is written there.
 *
 * A pass takes no part: it holds the row that orders the rule, which the rule write holds
 * first, and the record's.
 */

import { TransactionUnsupportedError } from '@objectstack/objectql';
import type { DriverObjectLockMode } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { resolveSandboxTimeoutMs } from '@objectstack/types';
import { objectLockOf, type RecordUnitEngine } from './record-unit-object.js';
import { SHARE_TABLE } from './unit-rule-pass.js';

/** How long the save of a record that carries the field waits for the lock. */
export const UPDATE_WAIT_MS = 10_000;

/** How long all the other writes of one call, or of one batch, ask for it together. */
export const FOLLOW_WAIT_MS = 2_000;

/** The longest one run of a script body lasts by default, and the most its own `timeoutMs` may ask for (`hook-body.zod.ts`). */
const LONGEST_BODY_MS = 30_000;

/** What a run cut off at that limit may still take to end its transaction. */
const BESIDE_THE_BODY_MS = 30_000;

/**
 * How long a write of a rule waits: longer than one run of a script body can keep a
 * transaction open by the limits in force, so that a long save cannot make the change
 * fail at every try.
 */
export function ruleWriteWaitMs(): number {
  const limits = (['hook', 'action', 'wallCeiling'] as const).map((kind) => resolveSandboxTimeoutMs(kind, LONGEST_BODY_MS));
  return Math.max(LONGEST_BODY_MS, ...limits) + BESIDE_THE_BODY_MS;
}

const AT_READ_COMMITTED: ReadonlySet<string> = new Set(['read_committed', 'read_uncommitted']);

/**
 * Take the lock of `object` in the open transaction of `context`, which then holds it to
 * its end. `false`: not had, which only `waitMs: 0` answers. A wait past `waitMs` throws
 * the driver's `LOCK_CONFLICT`, and a transaction above read committed
 * `ERR_TRANSACTION_UNSUPPORTED`. `write` says what asks, for that sentence.
 */
export async function takeObjectLock(
  engine: RecordUnitEngine, object: string, context: ExecutionContext,
  { mode, waitMs, write }: { mode: DriverObjectLockMode; waitMs: number; write: string },
): Promise<boolean> {
  const take = objectLockOf(engine, object);
  // No rule on the object is served then, so nothing puts a row on its records.
  if (!take) return true;
  const answer = await take({ mode, waitMs, transaction: (context as { transaction?: unknown }).transaction });
  if (answer.lock === 'not-had') return false;
  if (answer.lock === 'held' && !AT_READ_COMMITTED.has(answer.isolationLevel)) {
    const spelled = answer.isolationLevel.replace('_', ' ');
    throw new TransactionUnsupportedError(
      engine.getDriverForObject?.(SHARE_TABLE)?.name ?? 'default',
      `${write} was refused and nothing of it is stored: its transaction runs at ${spelled}, and it needs read committed. `
        + `Above that level a sharing rule on '${object}' and a save of its records do not see what the other has just stored. `
        + 'Send it in a transaction at read committed, or in none.',
    );
  }
  return true;
}
