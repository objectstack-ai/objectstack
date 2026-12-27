// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46080] The order a write works out the values it computes in.
 *
 * Three kinds of stored value are the engine's to compute: a field with an
 * `expression`, a home amount with its rate (`home-amount-projection.ts`) and
 * a base quantity with its factor (`base-quantity-projection.ts`). Each may
 * read another. The write paths ran all expressions, then all conversions, so
 * `fee = record.amount_home * 2` was computed from the home amount of the save
 * before: null on a create, and one save behind after every edit.
 *
 * {@link planComputedSteps} puts each value after what it reads:
 *
 * 1. `first`: the expressions that read no converted value, in declaration
 *    order, as ever;
 * 2. `rounds`: some conversions, then the expressions that read them, as often
 *    as the declarations chain (`net`, `net_home`, `tax`, `tax_home`, `total`);
 * 3. `finish`: the conversions of the last round: no expression waits for them.
 *
 * `first` and `rounds` run before the write reports the values it replaced
 * (`stored_expression`) and refuses them under `strictReadonlyWrites`, because
 * the values to compare with are known only then. `finish` runs after, where
 * every conversion ran before. An object on which no expression reads a
 * converted value has no `rounds`: all its conversions are in `finish`, and its
 * write is what it was, step by step. On any other object a conversion runs in
 * the earliest round it can, so one that nothing reads may run in the first.
 *
 * An expression that reads the conversion of its own result (`amount` reads
 * `amount_home`) has no such order. It keeps the one it always had: it reads
 * the value the row holds before this write, and the conversion follows it.
 * Expressions that read each other are treated the same way today.
 *
 * Every round converts through the write's one serving, so a rate, a parent
 * row or an organization's setting is read once however many rounds there are.
 */

import { formulaReadOrder } from '@objectstack/formula';
import { baseQuantitiesTouched, baseQuantityOutputs, planBaseQuantities } from './base-quantity-projection.js';
import type { BaseQuantityPlanEntry } from './base-quantity-projection.js';
import { storedExpressionsReading } from './engine-top-level.js';
import type { FormulaPlanEntry } from './engine-top-level.js';
import { homeAmountOutputs, homeAmountsTouched, planHomeAmounts } from './home-amount-projection.js';
import type { HomeAmountPlanEntry } from './home-amount-projection.js';

/** The conversions an object declares. */
export interface Conversions {
  readonly homeAmounts: readonly HomeAmountPlanEntry[];
  readonly baseQuantities: readonly BaseQuantityPlanEntry[];
}

/** Conversions, and the expressions that can be computed once they are made. */
export interface ComputedRound extends Conversions {
  /** Each after the expressions of this round it reads. */
  readonly expressions: FormulaPlanEntry[];
}

/** See the module docblock. */
export interface ComputedSteps {
  readonly first: FormulaPlanEntry[];
  readonly rounds: readonly ComputedRound[];
  readonly finish: Conversions;
}

/** Every conversion `schema` declares. */
export const planConversions = (schema: unknown): Conversions => ({
  homeAmounts: planHomeAmounts(schema), baseQuantities: planBaseQuantities(schema),
});

/** Order what a write of `schema` computes. `expressions` is its `planStoredExpressions`. */
export function planComputedSteps(expressions: FormulaPlanEntry[], schema: unknown): ComputedSteps {
  const declared = planConversions(schema);
  const outputs = new Set([...homeAmountOutputs(declared.homeAmounts), ...baseQuantityOutputs(declared.baseQuantities)]);
  // An expression outside this list reads no converted value, directly or through another one.
  const readers = storedExpressionsReading(expressions, outputs);
  if (readers.length === 0) return { first: expressions, rounds: [], finish: declared };

  const named = (names: string[]): Record<string, true> => Object.fromEntries(names.map((name) => [name, true]));
  const nodes = [
    ...readers.map((entry) => ({
      entry, converts: false, writes: [entry.name],
      reads: (names: string[]) => storedExpressionsReading([entry], new Set(names)).length > 0,
    })),
    ...declared.homeAmounts.map((entry) => ({
      entry, converts: true, writes: homeAmountOutputs([entry]),
      reads: (names: string[]) => homeAmountsTouched([entry], named(names)).length > 0,
    })),
    ...declared.baseQuantities.map((entry) => ({
      entry, converts: true, writes: baseQuantityOutputs([entry]),
      reads: (names: string[]) => baseQuantitiesTouched([entry], named(names)).length > 0,
    })),
  ];
  const needs = nodes.map((node, i) => nodes.flatMap((other, j) => (i !== j && node.reads(other.writes) ? [j] : [])));
  const reach = nodes.map((_, i) => {
    const seen = new Set<number>();
    const open = [...needs[i]!];
    for (let next = open.pop(); next !== undefined; next = open.pop()) if (!seen.has(next)) { seen.add(next); open.push(...needs[next]!); }
    return seen;
  });
  /** On one cycle: neither can come after the other. */
  const readEachOther = (i: number, j: number): boolean => reach[i]!.has(j) && reach[j]!.has(i);

  // The round each belongs to: a conversion runs in the round of the last expression it reads, an
  // expression one after the last conversion it reads. No cycle holds a step that counts up, so this ends.
  const round = nodes.map(() => 0);
  for (let moved = true; moved;) {
    moved = false;
    nodes.forEach((node, i) => {
      for (const j of needs[i]!) {
        const after = !node.converts && nodes[j]!.converts;
        if (after && readEachOther(i, j)) continue;
        const least = round[j]! + (after ? 1 : 0);
        if (least > round[i]!) { round[i] = least; moved = true; }
      }
    });
  }
  const roundOf = new Map<unknown, number>(nodes.map(({ entry }, i) => [entry, round[i]!] as const));
  const inReadOrder = (at: number): FormulaPlanEntry[] => {
    const own = readers.flatMap((_, i) => (round[i] === at ? [i] : []));
    const reads = own.map((i) => [readers[i]!.name, own.filter((j) => needs[i]!.includes(j) && !readEachOther(i, j)).map((j) => readers[j]!.name)] as const);
    const byName = new Map(own.map((i) => [readers[i]!.name, readers[i]!] as const));
    return formulaReadOrder(new Map(reads)).order.map((name) => byName.get(name)!);
  };
  const all: ComputedRound[] = Array.from({ length: Math.max(...round) + 1 }, (_, at) => ({
    homeAmounts: declared.homeAmounts.filter((entry) => roundOf.get(entry) === at),
    baseQuantities: declared.baseQuantities.filter((entry) => roundOf.get(entry) === at),
    expressions: inReadOrder(at + 1),
  }));
  const rounds = all.filter(({ expressions: waiting }) => waiting.length > 0);
  return {
    first: expressions.filter((entry) => (roundOf.get(entry) ?? 0) === 0),
    rounds,
    finish: all.find(({ expressions: waiting }) => waiting.length === 0) ?? { homeAmounts: [], baseQuantities: [] },
  };
}

/**
 * `names` with every field a write of them computes again: an expression that
 * reads one, a conversion one is an input of, and what follows from those.
 */
export function fieldsMovedBy(names: Iterable<string>, expressions: FormulaPlanEntry[], conversions: Conversions): Set<string> {
  const moved = new Set(names);
  for (let size = -1; size !== moved.size;) {
    size = moved.size;
    for (const { name } of storedExpressionsReading(expressions, moved)) moved.add(name);
    const payload = Object.fromEntries([...moved].map((name) => [name, true]));
    homeAmountOutputs(homeAmountsTouched(conversions.homeAmounts, payload)).forEach((name) => moved.add(name));
    baseQuantityOutputs(baseQuantitiesTouched(conversions.baseQuantities, payload)).forEach((name) => moved.add(name));
  }
  return moved;
}
