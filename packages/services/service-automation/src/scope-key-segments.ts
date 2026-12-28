// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule every builder in this package follows when it turns a flat dotted
 * key (`step.result`) into a nested object path: **no key reaches a
 * prototype, and the containers the builder creates have none.**
 *
 * Two halves, both required:
 *
 *  1. **Every container the builder creates has no prototype**
 *     (`Object.create(null)`), the root included.
 *  2. **A key with a segment in {@link SCOPE_KEY_SKIPPED_SEGMENTS} is skipped**:
 *     the builder binds or writes nothing for it. Half 1 alone does not cover a
 *     walk that descends into a value the run already holds (a variable whose
 *     value is a plain object, such as `record`): that object keeps its
 *     prototype, and `__proto__` is the one segment that names it.
 *
 * And a third, for a walk that meets a value the run holds:
 *
 *  3. **No key writes into a value the run holds.** When a dotted key's head
 *     names one (a declared variable's object, the trigger record), the
 *     walk descends into a copy it owns ({@link bindPath}),
 *     so the scope reads the write and the held value keeps what it was.
 *
 * And a fourth, for a walk that meets a list:
 *
 *  4. **A part of a name is a position in a list only inside the list or right
 *     after its end** ({@link isListPosition}). A name with any other part at a
 *     list (a position further on, a word, `length`) binds nothing, so a
 *     list in the scope is as long as the values bound in it. Names are bound
 *     in the order the run first assigned them, and each is judged against the
 *     list as it then is. An index an authored path spells `[N]` follows the
 *     same rule (`setAtPath`, `./dry-run.ts`).
 *
 * `@objectstack/plugin-approvals` builds the names of an approver expression by
 * the same four rules in its own walk (`nestVariables`, `approval-node.ts`),
 * because it does not depend on this package. One table of cases in its
 * `approval-node.test.ts` runs both walks: change a rule here and there together.
 *
 * **Why `__proto__` alone here.** `constructor` and `prototype` cannot reach a
 * prototype under these two halves: in a container the builder made they are
 * ordinary own keys, and the walk only descends into a slot holding an object
 * (`typeof === 'object'`), so an inherited `constructor` (a function) is never
 * walked into, and a plain object has no `prototype` slot to walk. The scope
 * still binds them, because a run is handed keys no door judges (a trigger
 * record's own field names), and a field named `prototype` is read as
 * `record.prototype` or `vars["prototype"]`. What an author or a resume caller
 * may NAME is the doors' rule below ({@link RESERVED_VARIABLE_KEY_SEGMENTS}).
 *
 * **Skipped, not refused.** A refusal (a throw) would fail every evaluation of
 * the run, including predicates and values that never read the key, so one
 * key a caller put in the run would stop it. Skipping confines the effect to
 * the readers of that exact key, and no CEL spelling reads a variable named
 * `__proto__`. The run's variable map itself is untouched: the key stays in the
 * run's state; only the scope an expression reads leaves it out. A name rule 4
 * does not admit is skipped for the same reason.
 */
export const SCOPE_KEY_SKIPPED_SEGMENTS: ReadonlySet<string> = new Set(['__proto__']);

/**
 * The last part of the variable the engine keeps a waiting step's answers
 * under, `STEP.$answered` (`./step-answers.ts`). The engine reads it by that
 * whole name. The scopes built here (conditions, computed values, text slots)
 * leave it out, so it goes nowhere the flow sends the value of a step.
 */
export const ANSWERED_SEGMENT = '$answered';

/**
 * Whether a split key binds nothing in a scope: one of its segments is one
 * {@link SCOPE_KEY_SKIPPED_SEGMENTS} names, or {@link ANSWERED_SEGMENT}.
 */
export function isSkippedScopeKey(segments: readonly string[]): boolean {
    return segments.some((segment) => segment === ANSWERED_SEGMENT || SCOPE_KEY_SKIPPED_SEGMENTS.has(segment));
}

/**
 * Variable names the flow engine owns: `$runId`, `$flowName`, `$flowLabel`,
 * `$record`, `$error`, `$parentRunId`, `$parentMapNode`, `$parentOutputVariable`,
 * and the node-scoped `<nodeId>.$mapState` / `$mapItemDone` / `$mapItemOutput` /
 * `$answered`. Authors never write here.
 */
export function isEngineVariable(name: string): boolean {
    return name.startsWith('$') || name.includes('.$');
}

/**
 * Whether a name is one the engine keeps about a step (`STEP.$…`). A start
 * binds no variable under such a name, whoever hands it over; a column of the
 * trigger's record is read through `record`.
 */
export function isStepRecordName(name: string): boolean {
    return name.includes('.$');
}

/** A scope container with no prototype — what every builder here creates. */
export function scopeContainer(): Record<string, unknown> {
    return Object.create(null) as Record<string, unknown>;
}

/** Whether `value` is an object of names: no list, no `Date`, no other class. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * The segments no flow variable key may have — as its whole name or as any
 * dot-separated part of it — at the two doors that take a key from outside the
 * engine:
 *
 *  - **the authoring door** (`registerFlow`, and the stored pass that previews
 *    it): a declared variable's `name`, an `assignment` node's targets in each
 *    of their shapes, a node's `outputVariable` / `iteratorVariable` /
 *    `indexVariable` / `errorVariable`, and a `screen` field's `name`;
 *  - **the resume door** (`resume`): each key of a signal's `output` and
 *    `variables` (a screen's submitted `inputs`), refused before anything reads
 *    the submitted values, so a refused signal folds nothing and the pause stays
 *    live.
 *
 * A superset of {@link SCOPE_KEY_SKIPPED_SEGMENTS}: the scope builder skips the
 * one segment that names a prototype; the doors refuse all three names that
 * spell one, so no key a flow names or a caller sends is one.
 */
export const RESERVED_VARIABLE_KEY_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** The sentence both doors open their refusal with. */
export const RESERVED_VARIABLE_KEY_REFUSAL =
    'A flow variable key may not use `__proto__`, `constructor` or `prototype` as its name or as any dot-separated part of it.';

/** Whether a key, split on `.`, has a segment {@link RESERVED_VARIABLE_KEY_SEGMENTS} names. */
export function hasReservedVariableKeySegment(key: string): boolean {
    return key.split('.').some((segment) => RESERVED_VARIABLE_KEY_SEGMENTS.has(segment));
}

/**
 * The copy the CEL scope walk descends into when a dotted key's head names a
 * value the run holds (rule 3 above): one level, so a deeper descent copies
 * the next level the same way. A list stays a list; any other object becomes a
 * prototype-free container holding the same own keys.
 */
export function copyForScopeDescent(value: object): Record<string, unknown> {
    if (Array.isArray(value)) return value.slice() as unknown as Record<string, unknown>;
    return Object.assign(scopeContainer(), value);
}

/**
 * Whether `segment` is a position in `list` (rule 4 above): the plain decimal
 * spelling of a position the list has, or of the one right after its end.
 */
export function isListPosition(list: readonly unknown[], segment: string): boolean {
    const position = Number(segment);
    return String(position) === segment && Number.isInteger(position) && position >= 0 && position <= list.length;
}

/**
 * Bind `value` at the path `segments` below `root`, as every builder here does:
 * a value on the way that `owned` does not list is replaced by a copy
 * ({@link copyForScopeDescent}), and one that is no object by a container, so
 * what is bound last is what the path reads. A list on the way stays a list, and
 * a path with a part that is no position in it ({@link isListPosition}) binds
 * nothing.
 */
export function bindPath(root: Record<string, unknown>, segments: readonly string[], value: unknown, owned: WeakSet<object>): void {
    let cursor = root;
    for (let i = 0; i < segments.length; i++) {
        if (Array.isArray(cursor) && !isListPosition(cursor, segments[i]!)) return;
        if (i === segments.length - 1) break;
        const next = cursor[segments[i]!];
        if (typeof next !== 'object' || next === null) {
            const container = scopeContainer();
            owned.add(container);
            cursor[segments[i]!] = container;
        } else if (!owned.has(next)) {
            const copy = copyForScopeDescent(next);
            owned.add(copy);
            cursor[segments[i]!] = copy;
        }
        cursor = cursor[segments[i]!] as Record<string, unknown>;
    }
    cursor[segments[segments.length - 1]!] = value;
}

/**
 * Thrown by {@link copyHeldValue} for a value that contains itself: a copy at
 * every depth of such a value has no end, so it is refused by name instead of
 * recursing until the stack overflows (an overflow reads as any other failure
 * of the caller, an unreachable store included).
 */
export class HeldValueCycleError extends Error {
    constructor() {
        super('A flow run value contains itself (a list or object that holds itself at some depth), so the run cannot take its own copy of it.');
        this.name = 'HeldValueCycleError';
    }
}

/**
 * A run's own copy of a value it is seeded with from somewhere it must not
 * write back to (a flow variable's declared default, the trigger record, a
 * paused run's held variables): arrays and plain objects (`Object.prototype`
 * or `null` prototype) copied at every depth, every other value — a string, a
 * number, a `Date`, a class instance — as it is, the rule `copyLiteral`
 * (`./builtin/value-slot-map.ts`) follows for a node's config. Each key is
 * DEFINED on the copy, never assigned, so an own key named `__proto__` stays
 * an own key. A value that contains itself throws {@link HeldValueCycleError}
 * (a value reached twice without containing itself is copied twice).
 */
export function copyHeldValue(value: unknown): unknown {
    return copyHeldValueWithin(value, new WeakMap<object, true>());
}

function copyHeldValueWithin(value: unknown, open: WeakMap<object, true>): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (!Array.isArray(value)) {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) return value;
    }
    if (open.has(value)) throw new HeldValueCycleError();
    open.set(value, true);
    try {
        if (Array.isArray(value)) return value.map((entry) => copyHeldValueWithin(entry, open));
        const out: Record<string, unknown> = Object.getPrototypeOf(value) === null ? scopeContainer() : {};
        for (const [key, entry] of Object.entries(value)) {
            Object.defineProperty(out, key, { value: copyHeldValueWithin(entry, open), enumerable: true, writable: true, configurable: true });
        }
        return out;
    } finally {
        open.delete(value);
    }
}
