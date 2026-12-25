// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43730] A write that would make a record its own ancestor through a `tree`
 * field is refused.
 *
 * A `tree` field is a self-reference (its `reference` names the declaring
 * object or nothing), and nothing on the write side judged it: "set A's parent
 * to C" where C sits below A, or is A, was stored. No top-level record reaches
 * the records of such a loop, so every reader that descends from the top stops
 * showing them. `sys_business_unit`, whose parent is a plain lookup, has the
 * same rule in `@objectstack/plugin-sharing`
 * (`business-unit-parent-cycle-guard.ts`).
 *
 * ## The rule
 *
 * Walk up from the PROPOSED parent. Reaching a record this write gives that
 * parent means the write closes a loop: refused with one `invalid_value` on
 * the field, in the `VALIDATION_FAILED` envelope. Its own parent is the walk's
 * first step. A plain `lookup` to the same object is not judged: it may loop
 * on purpose.
 *
 *  - The walk ends, and the write passes, at a record with no parent, at one
 *    that is not stored, and at a loop stored ABOVE the proposed parent that
 *    does not hold a record of this write.
 *  - Past {@link TREE_PARENT_MAX_DEPTH} records the write is refused, because
 *    it cannot be judged. A read that fails fails the write, with its own
 *    error: a check that could not read the chain never answers "no loop".
 *  - The chain is read elevated inside the caller's organization, as the
 *    reference check reads a `tree` target (`engine-referential-integrity.ts`).
 *    The refusal names only the value the caller sent.
 *
 * ## Which writes
 *
 * Every write, a system write included: a seed or a flow stores a loop as well
 * as a person does. Each is judged on the payload the driver is about to
 * store, after the `before*` hooks.
 *
 *  - An update is judged only for the records whose stored parent it CHANGES.
 *    A form saves every field, so a record in a loop stored before this check
 *    can still be renamed, and the write that moves it out is judged normally.
 *  - A predicate update gives every matched record one parent, so one walk
 *    judges it: it closes a loop exactly when the chain reaches one of them.
 *  - A batch insert is judged row by row in the order given, over the rows it
 *    has already admitted, so new records that name each other are refused
 *    before any is written.
 *  - Separate by-id writes (`updateMany`, `batch`, an import) are each judged
 *    against the tree as the earlier ones left it. An order that passes
 *    through a loop is refused at the row that closes it.
 *
 * Not covered: a loop already stored is not reported, and no lock is taken, so
 * two transactions that each move one of two records can both land.
 */

import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ValidationError, resolveFieldLabel, type FieldValidationError, type ValidationMessageContext } from './validation/record-validator.js';
import type { ObjectQL } from './engine.js';

/**
 * How many records above a write the walk reads before it refuses the write as
 * unjudgeable: far past any hierarchy a person keeps, and a bound on what a
 * corrupt chain can cost one write.
 */
export const TREE_PARENT_MAX_DEPTH = 1000;

/** A record this write gives a parent: its id, and the row as stored before an update. */
export interface TreeWriteTarget {
  readonly id: unknown;
  readonly stored?: Readonly<Record<string, unknown>>;
}

export interface TreeParentGuard {
  /** Whether `data` names a parent at all: a write that names none needs no stored row read. */
  sets(data: Readonly<Record<string, unknown>>): boolean;
  /** Throws a {@link ValidationError} when storing `data` on `targets` would close a loop. */
  judge(data: Readonly<Record<string, unknown>> | null | undefined, targets: ReadonlyArray<TreeWriteTarget>): Promise<void>;
  /** Records an admitted row, so the rows judged after it read the tree as it leaves it. */
  accept(id: unknown, data: Readonly<Record<string, unknown>> | null | undefined): void;
}

/** A stored id as the reference check compares one: a string, or a number as its string form. */
function idOf(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  return typeof value === 'string' && value !== '' ? value : null;
}

type Verdict = 'clear' | 'loop' | 'too-deep';

function refusal(
  field: string,
  def: { label?: string } | undefined,
  verdict: Exclude<Verdict, 'clear'>,
  parent: string,
  targets: ReadonlySet<string>,
  messages: ValidationMessageContext | undefined,
): FieldValidationError {
  const label = resolveFieldLabel(field, def, messages);
  const several = targets.size > 1;
  const advice = `or leave ${label} empty to make ${several ? 'them top-level records' : 'this a top-level record'}.`;
  let message: string;
  if (verdict === 'too-deep') {
    message = `${label} cannot be set to '${parent}': the records above it go more than ${TREE_PARENT_MAX_DEPTH} levels `
      + 'deep, so this change cannot be checked for a loop and is not saved.';
  } else if (targets.has(parent)) {
    message = `${label} cannot be set to '${parent}': ${several ? 'it is one of the records being changed' : 'it is this record itself'}. `
      + `Choose another record, ${advice}`;
  } else {
    message = `${label} cannot be set to '${parent}': that record sits below ${several ? 'one of the records being changed' : 'this one'}, `
      + `so the change would put a record under itself. Choose a record that is not below ${several ? 'them' : 'this one'}, ${advice}`;
  }
  return { field, code: 'invalid_value', message, label, value: parent };
}

/**
 * The check for one write call on `schema`'s object, or `undefined` when the
 * object declares no `tree` field, which then costs nothing. One guard serves
 * all the rows of one call: it reads each record of a chain at most once.
 */
export function treeParentGuard(
  schema: { name?: string; fields?: Record<string, { type?: unknown; label?: string } | undefined> } | null | undefined,
  find: ObjectQL['find'],
  context: ExecutionContext | undefined,
  messages?: ValidationMessageContext,
): TreeParentGuard | undefined {
  const object = schema?.name;
  const treeFields = Object.entries(schema?.fields ?? {}).filter(([, def]) => def?.type === 'tree');
  if (!object || treeFields.length === 0) return undefined;

  // Per field, the parent of each record read or admitted so far.
  const known = new Map<string, Map<string, string | null>>(treeFields.map(([field]) => [field, new Map()]));

  const parentOf = async (field: string, id: string): Promise<string | null> => {
    const parents = known.get(field)!;
    const held = parents.get(id);
    if (held !== undefined) return held;
    const query: EngineQueryOptions = {
      where: { id },
      fields: ['id', field],
      limit: 1,
      context: { ...(context ?? {}), isSystem: true } as ExecutionContext,
    };
    const [row] = await find(object, query);
    const parent = idOf(row?.[field]);
    parents.set(id, parent);
    return parent;
  };

  const walk = async (field: string, proposed: string, targets: ReadonlySet<string>): Promise<Verdict> => {
    const seen = new Set<string>();
    for (let current: string | null = proposed; current !== null; current = await parentOf(field, current)) {
      if (targets.has(current)) return 'loop';
      if (seen.has(current)) return 'clear';
      if (seen.size >= TREE_PARENT_MAX_DEPTH) return 'too-deep';
      seen.add(current);
    }
    return 'clear';
  };

  return {
    sets: (data) => treeFields.some(([field]) => idOf(data[field]) !== null),
    async judge(data, targets) {
      const refused: FieldValidationError[] = [];
      for (const [field, def] of treeFields) {
        const proposed = idOf(data?.[field]);
        if (proposed === null) continue;
        const moved = new Set<string>();
        for (const target of targets) {
          // A new record with no id yet is no record's parent, so it closes no loop.
          const id = idOf(target.id);
          if (id !== null && idOf(target.stored?.[field]) !== proposed) moved.add(id);
        }
        if (moved.size === 0) continue;
        const verdict = await walk(field, proposed, moved);
        if (verdict !== 'clear') refused.push(refusal(field, def, verdict, proposed, moved, messages));
      }
      if (refused.length > 0) throw new ValidationError(refused);
    },
    accept(id, data) {
      const key = idOf(id);
      if (key === null || !data) return;
      for (const [field] of treeFields) {
        if (Object.prototype.hasOwnProperty.call(data, field)) known.get(field)!.set(key, idOf(data[field]));
      }
    },
  };
}
