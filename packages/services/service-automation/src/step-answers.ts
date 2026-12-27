// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where the `output` of a resume lands in a run's variables.
 *
 * A caller's `output` is kept under the waiting step's id, and takes only a
 * place nothing else in the run holds. A PLACE is a path, as the scopes read
 * it (`bindPath`, `./scope-key-segments.ts`): `{ 'calc.fee': 1 }` and
 * `{ calc: { fee: 1 } }` at a step `ask` both name `ask.calc.fee`. A name the
 * run holds has the whole of its place, so a value may not land on it, inside
 * it or above it, whatever the name's value is. So has the id of every other
 * step of the flow, whether that step has run or not: what is read there is
 * what that step wrote, or nothing.
 *
 * One thing the run holds may be written again: what an earlier resume of the
 * SAME step wrote, when the flow came back to the step. The run records it
 * under `STEP.$answered`: for each name written, a digest of its value. The
 * record is one of the run's variables, so it is stored and restored with
 * them, and it is replaced and never changed in place, because a stored pause
 * shares its values with the run that goes on from it. A held name is the
 * step's earlier answer while it is in the record and its value has the digest;
 * a name a step writes itself leaves the record ({@link writeStepOutput}).
 */

import { hashSpec } from '@objectstack/metadata-core';
import { ANSWERED_SEGMENT, bindPath, hasReservedVariableKeySegment, isEngineVariable, isPlainObject, scopeContainer } from './scope-key-segments.js';

/** A value of `output`, by the name it is kept under below the step's id. */
type Landing = readonly [name: string, value: unknown];

/** Whether `inner` names a place inside `outer`'s. */
const liesIn = (inner: string, outer: string): boolean => inner.startsWith(`${outer}.`);

/** The digest of a value as a store gives it back; `undefined` for one no store keeps. */
function digestOf(value: unknown): string | undefined {
    try {
        const stored = JSON.stringify(value);
        return stored === undefined ? undefined : hashSpec(JSON.parse(stored));
    } catch {
        return undefined;
    }
}

/**
 * Whether what is held under a step's id is no more than the error the engine
 * keeps there when the step fails (`setNodeError`, `./node-text-rendering.ts`).
 * A step tried again after it waits like any other: only `STEP.error` is held.
 */
const isOnlyItsError = (value: unknown): boolean =>
    isPlainObject(value) && typeof value.error === 'string' && Object.keys(value).length === 1;

/** What `variables` still holds of the step's earlier answers, by name below its id. */
function earlierAnswers(variables: ReadonlyMap<string, unknown>, nodeId: string): Map<string, unknown> {
    const record = variables.get(`${nodeId}.${ANSWERED_SEGMENT}`);
    if (!isPlainObject(record)) return new Map();
    return new Map(Object.entries(record)
        .map(([name, digest]) => [name, digest, variables.get(`${nodeId}.${name}`)] as const)
        .filter(([, digest, value]) => value !== undefined && digestOf(value) === digest)
        .map(([name, , value]) => [name, value]));
}

/**
 * The names `value` is kept under when it lands at `name`, or `undefined` when
 * its place is held. It is kept whole, except where the run holds something
 * inside its place: then each of its keys lands on its own, so nothing that is
 * held there is hidden.
 */
function land(name: string, value: unknown, held: readonly string[]): Landing[] | undefined {
    if (held.some((other) => other === name || liesIn(name, other))) return undefined;
    if (!held.some((other) => liesIn(other, name))) return [[name, value]];
    const parts = isPlainObject(value) ? Object.entries(value) : [];
    // A key that is no name of one part could not be told apart once it is one.
    if (parts.length === 0 || parts.some(([key]) => key === '' || key.includes('.') || key.startsWith('$') || hasReservedVariableKeySegment(key))) {
        return undefined;
    }
    const landed = parts.map(([key, part]) => land(`${name}.${key}`, part, held));
    return landed.every((entry) => entry !== undefined) ? landed.flat() : undefined;
}

/**
 * Where each key of a caller's `output` lands at step `nodeId` of a run that
 * holds `variables`, and the keys that name a place that is not free (`taken`):
 * the run holds it, or it is that of one of `steps`, the ids of the flow's steps.
 *
 * Every name the run holds is compared: declared variables, the trigger's
 * record and its columns, what other steps wrote and what the step itself
 * published at its pause. Left out are the engine's own `$` names
 * (`STEP.$answered`): the engine reads each by its whole
 * name, a caller can send none, and to the flow they hold no place.
 */
export function placeAnswer(
    variables: ReadonlyMap<string, unknown>,
    nodeId: string,
    output: Readonly<Record<string, unknown>>,
    steps: Iterable<string> = [],
): { landings: Landing[]; taken: string[] } {
    const answered = earlierAnswers(variables, nodeId);
    const held: string[] = [];
    let stepIsHeld = false;
    for (const [name, value] of variables) {
        if (value === undefined || isEngineVariable(name)) continue;
        if (name === nodeId && isOnlyItsError(value)) held.push('error');
        else if (name === nodeId || liesIn(nodeId, name)) stepIsHeld = true;
        else if (liesIn(name, nodeId) && !answered.has(name.slice(nodeId.length + 1))) held.push(name.slice(nodeId.length + 1));
    }
    for (const id of steps) {
        if (liesIn(nodeId, id)) stepIsHeld = true;
        else if (liesIn(id, nodeId)) held.push(id.slice(nodeId.length + 1));
    }
    const landings: Landing[] = [];
    const taken: string[] = [];
    for (const [key, value] of Object.entries(output)) {
        const landed = stepIsHeld ? undefined : land(key, value, held);
        if (landed) landings.push(...landed);
        else taken.push(key);
    }
    return { landings, taken };
}

/** Answers by the parts of their names; a string is the name that ends there. */
type AnswerTree = Map<string, AnswerTree | string>;

/** Adds `name` to `tree`, and says which answer it lies in, or which ones its place covers. */
function claimPlace(tree: AnswerTree, name: string): { inside?: string; covered: string[] } {
    const parts = name.split('.');
    let at = tree;
    for (const part of parts.slice(0, -1)) {
        const next = at.get(part) ?? new Map();
        if (typeof next === 'string') return { inside: next, covered: [] };
        at.set(part, next);
        at = next;
    }
    const last = parts[parts.length - 1]!;
    const covered: string[] = [];
    const open: Array<AnswerTree | string | undefined> = [at.get(last)];
    while (open.length > 0) {
        const next = open.pop();
        if (typeof next === 'string') covered.push(next);
        else if (next) for (const entry of next.values()) open.push(entry);
    }
    at.set(last, name);
    return { covered };
}

/**
 * Puts a container where `path` runs through a list by a name: no store keeps a
 * named part of a list, and an answer is stored with the run.
 */
function makeRoom(answers: Record<string, unknown>, path: readonly string[], owned: WeakSet<object>): void {
    let at: unknown = answers;
    for (let i = 0; i < path.length - 1; i++) {
        if (at === null || typeof at !== 'object') return;
        const next = (at as Record<string, unknown>)[path[i]!];
        if (Array.isArray(next) && !/^\d+$/.test(path[i + 1]!)) {
            bindPath(answers, path.slice(0, i + 1), scopeContainer(), owned);
            return;
        }
        at = next;
    }
}

/**
 * Write a caller's `output` into `variables` under step `nodeId`, and record it.
 * What {@link placeAnswer} names as taken is not written: such a resume is
 * refused (`refuseTakenPlaces`, `./engine-resume-admission.ts`).
 *
 * No two answers of a step hold one place: a value sent for a place an earlier
 * answer covers is written into that answer, and one that covers earlier
 * answers replaces them. So whatever the run writes there later is what every
 * reader reads.
 */
export function writeAnswer(variables: Map<string, unknown>, nodeId: string, output: Readonly<Record<string, unknown>>): void {
    const { landings } = placeAnswer(variables, nodeId, output);
    if (landings.length === 0) return;
    const answers = scopeContainer();
    const owned = new WeakSet<object>([answers]);
    const tree: AnswerTree = new Map();
    for (const [name, value] of earlierAnswers(variables, nodeId)) {
        answers[name] = value;
        claimPlace(tree, name);
    }
    for (const [name, value] of landings) {
        const { inside, covered } = claimPlace(tree, name);
        for (const earlier of covered) {
            delete answers[earlier];
            variables.delete(`${nodeId}.${earlier}`);
        }
        if (inside === undefined) answers[name] = value;
        else {
            const path = [inside, ...name.slice(inside.length + 1).split('.')];
            makeRoom(answers, path, owned);
            bindPath(answers, path, value, owned);
        }
    }
    const record: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(answers)) {
        variables.set(`${nodeId}.${name}`, value);
        const digest = digestOf(value);
        if (digest !== undefined) record.push([name, digest]);
    }
    variables.set(`${nodeId}.${ANSWERED_SEGMENT}`, Object.fromEntries(record));
}

/**
 * Write what step `nodeId` itself puts out under its id. Each name is the
 * step's from here on, so it leaves the record of whichever step it was an
 * answer to: `ask.calc.fee` is a name of step `ask.calc` and of step `ask`.
 */
export function writeStepOutput(variables: Map<string, unknown>, nodeId: string, output: Readonly<Record<string, unknown>>): void {
    for (const [key, value] of Object.entries(output)) {
        // The record is written by a resume alone ({@link writeAnswer}).
        if (key.split('.').includes(ANSWERED_SEGMENT)) continue;
        const name = `${nodeId}.${key}`;
        variables.set(name, value);
        for (let dot = name.indexOf('.'); dot !== -1; dot = name.indexOf('.', dot + 1)) {
            const recordName = `${name.slice(0, dot)}.${ANSWERED_SEGMENT}`;
            const record = variables.get(recordName);
            const answer = name.slice(dot + 1);
            if (!isPlainObject(record) || !Object.prototype.hasOwnProperty.call(record, answer)) continue;
            const { [answer]: _written, ...rest } = record;
            variables.set(recordName, rest);
        }
    }
}

/** Whether data a caller sends has a key, at any depth, that names a step's {@link ANSWERED_SEGMENT} record. */
export function namesAnsweredRecord(value: unknown): boolean {
    const seen = new Set<object>();
    const open: unknown[] = [value];
    while (open.length > 0) {
        const next = open.pop();
        if (next === null || typeof next !== 'object' || seen.has(next)) continue;
        seen.add(next);
        if (Array.isArray(next)) {
            for (const entry of next) open.push(entry);
        } else if (isPlainObject(next)) {
            for (const [key, entry] of Object.entries(next)) {
                if (key.split('.').includes(ANSWERED_SEGMENT)) return true;
                open.push(entry);
            }
        }
    }
    return false;
}
