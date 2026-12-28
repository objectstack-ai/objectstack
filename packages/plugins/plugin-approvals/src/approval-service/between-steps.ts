// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The between-two-steps set a request carries ({@link stampOf}) and the mark
// of a decided request not judged yet ({@link isMarked}), the timeline lines an
// abandoned approval and a refused write of the status mirror leave, the
// values a status field declares ({@link declaredOptionValues}), and whether a
// flow body holds a node ({@link bodyHoldsNode}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

import { MULTI_OPTION_TYPES, SINGLE_OPTION_TYPES } from '@objectstack/spec/data';
import { parseJson } from './parse-json.js';

/** One node of the between-two-steps set a request carries (`between_steps_json`). */
export interface StampedNode {
  readonly flow: string;
  readonly node: string;
}

/**
 * [ADR-0162 Execution item 8] The between-two-steps set `row` carries, or
 * `undefined` where its approval was not stamped: no step of it can act on an
 * object that declares `closedStates`, or the plugin could not place it. An
 * empty set (`[]`) is a stamp: such an approval is judged like any other.
 */
export function stampOf(row: any): StampedNode[] | undefined {
  const raw = row?.between_steps_json;
  if (typeof raw !== 'string' || raw === '') return undefined;
  const parsed = parseJson<unknown>(raw, undefined);
  if (!Array.isArray(parsed)) return undefined;
  return parsed
    .filter((n): n is { flow?: unknown; node?: unknown } => !!n && typeof n === 'object')
    .map((n) => ({ flow: String(n.flow ?? ''), node: String(n.node ?? '') }))
    .filter((n) => n.node !== '');
}

/**
 * [ADR-0162 Execution item 8] Whether the node `nodeId` of the flow `flow`
 * stands in `stamp`. The set names each flow by the key the engine files it
 * under; where the run's own flow key is unknown, or names no flow of the set,
 * the node is matched by its id alone, which can only read more stops as
 * between two steps (a resubmission), never fewer (a closed document on an
 * unfinished approval).
 */
export function standsBetweenSteps(stamp: readonly StampedNode[], flow: string | undefined, nodeId: string): boolean {
  if (flow && stamp.some((n) => n.flow === flow)) return stamp.some((n) => n.flow === flow && n.node === nodeId);
  return stamp.some((n) => n.node === nodeId);
}

/** [ADR-0162 Execution item 8] Whether `row` carries the mark: it was decided, and what follows is not judged yet. */
export function isMarked(row: any): boolean {
  return row?.unjudged_since != null && row.unjudged_since !== '';
}

/** The timeline line an approval that ended between two steps leaves on its latest request. */
export function abandonedNoteText(why: string, left: string): string {
  return `The approval did not go on: ${why} ${left}`;
}

/** The timeline line an outcome that was not written on the record leaves on its request. */
export function outcomeNotWrittenNoteText(outcome: string, why: string): string {
  return `The approval's outcome '${outcome}' was not written on the record: ${why}`;
}

/** Whether `line` says that the outcome of a request was not written: kept off the record, or, where `refused` counts, refused by the app. */
export function saysOutcomeNotWritten(line: unknown, outcome: string, refused: boolean): boolean {
  return typeof line === 'string'
    && (line.startsWith(outcomeNotWrittenNoteText(outcome, '')) || (refused && line.startsWith(refusedMirrorNoteText(outcome, ''))));
}

/** The timeline line a refused write of the status mirror leaves on its request. */
export function refusedMirrorNoteText(status: string, reason: string): string {
  return `The approval status '${status}' could not be written to the record: ${reason}`;
}

/**
 * [#24577] The values a status field declares, read as the engine's record
 * validator reads a select's options (objectql `record-validator.ts`,
 * `optionValues`): the option codes of an option-typed field. `undefined` when
 * the field declares no value set — text, any type that is not an option type,
 * an option type authored without options (free-form `tags`), a field the
 * registry does not hold — and then every status is written as it is.
 */
export function declaredOptionValues(def: unknown): string[] | undefined {
  if (!def || typeof def !== 'object') return undefined;
  const { type, options } = def as { type?: unknown; options?: unknown };
  if (typeof type !== 'string' || (!SINGLE_OPTION_TYPES.has(type) && !MULTI_OPTION_TYPES.has(type))) return undefined;
  if (!Array.isArray(options) || options.length === 0) return undefined;
  return options.map((o) => (typeof o === 'object' && o !== null ? String((o as { value?: unknown }).value) : String(o)));
}

/** [#24577] A held value (one code, or a multi-value field's codes) every part of which the field declares. */
export function holdsDeclaredValues(value: unknown, declared: readonly string[]): boolean {
  const values = Array.isArray(value) ? value : [value];
  return values.length > 0 && values.every((v) => v != null && declared.includes(String(v)));
}

/**
 * Does `body` hold `node` itself (the same object, at any depth: a top-level
 * node or one inside a region)? Identity, never shape: two bodies may carry
 * equal nodes.
 */
export function bodyHoldsNode(body: unknown, node: object): boolean {
  const seen = new Set<object>();
  const stack: unknown[] = [body];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === node) return true;
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    for (const value of Array.isArray(cur) ? cur : Object.values(cur)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return false;
}
