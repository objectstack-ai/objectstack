// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46073] What `validateExpression` answered for an expression, kept for the
 * life of the process.
 *
 * A boot registers every flow twice, a reload judges every flow again, and a
 * host may start many kernels in one process. Each registration must judge the
 * whole flow, but `validateExpression` is a pure function of the role, the
 * expression and the schema hint, so an expression judged against the same
 * schema has the same answer. Everything the caller does with an answer (the
 * refusal, its place, the log line) stays with the caller, on every
 * registration.
 */

import { validateExpression } from '@objectstack/formula';

type Role = Parameters<typeof validateExpression>[0];
type Hint = NonNullable<Parameters<typeof validateExpression>[2]>;
type Verdict = ReturnType<typeof validateExpression>;

/** An expression as a flow stores it: the bare text, or its envelope. */
export type StoredExpression = string | { dialect?: string; source?: string };

/** Schemas held, and expressions held per schema; the oldest goes first. */
const HINT_LIMIT = 256;
const EXPRESSION_LIMIT = 1024;

/** Schema hint (as text) → role and expression (as text) → the answer. */
const verdicts = new Map<string, Map<string, Verdict>>();

function dropOldest(map: Map<string, unknown>, limit: number): void {
    if (map.size > limit) map.delete(map.keys().next().value as string);
}

/** The key of an expression, or `undefined` for a value that is not one (its text would not tell it apart). */
function expressionKey(role: Role, raw: StoredExpression): string | undefined {
    if (typeof raw === 'string') return JSON.stringify([role, raw]);
    if (typeof raw?.source !== 'string') return undefined;
    if (raw.dialect !== undefined && typeof raw.dialect !== 'string') return undefined;
    return JSON.stringify([role, raw.source, raw.dialect ?? null]);
}

/**
 * `validateExpression` for one schema hint, answered from what this process
 * already judged where it can be. The answer is shared: read it, never write it.
 */
export function expressionJudge(hint?: Hint): (role: Role, raw: StoredExpression) => Readonly<Verdict> {
    let held: Map<string, Verdict> | undefined;
    return (role, raw) => {
        const key = expressionKey(role, raw);
        if (key === undefined) return validateExpression(role, raw, hint);
        if (!held) {
            const hintKey = hint ? JSON.stringify(hint) : '';
            held = verdicts.get(hintKey) ?? new Map();
            // Least-recently-used order: a schema read again moves to the young end.
            verdicts.delete(hintKey);
            verdicts.set(hintKey, held);
            dropOldest(verdicts, HINT_LIMIT);
        }
        let verdict = held.get(key);
        if (!verdict) {
            verdict = validateExpression(role, raw, hint);
            held.set(key, verdict);
            dropOldest(held, EXPRESSION_LIMIT);
        }
        return verdict;
    };
}

/** Forget every answer. Tests only: an answer never goes stale. */
export function resetExpressionVerdictsForTests(): void {
    verdicts.clear();
}
