// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Whether a submitted decision output is blank ({@link isBlankDecisionOutput}),
// who sent the outputs a request keeps ({@link outputSuppliersOf}), and what one value of each picker kind of decision output is
// ({@link DECISION_OUTPUT_VALUE_NOUN}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

import {
  mergeValueSuppliers, readValueSuppliers, suppliedBy, valueSupplierOf, valueSuppliersOn, type ValueSupplier,
} from '@objectstack/core';

/**
 * Is a submitted decision output blank — i.e. does it fail a `required`
 * declaration (objectui#2955)?
 *
 * "Present but empty" has to count as missing: a decision UI sends whatever
 * its widget holds, and an untouched picker/text box is `''` or `[]`. Letting
 * those through would satisfy `required` with a value the downstream
 * `expression` approver then resolves to nobody — the exact stall the flag
 * exists to prevent. `false` and `0` are real values and pass.
 */
export function isBlankDecisionOutput(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.filter(v => v !== null && v !== undefined && String(v).trim() !== '').length === 0;
  return false;
}

/**
 * What one value of each picker kind of decision output is (#28658): the
 * thing the picker commits, and the thing an `expression` approver with the
 * matching `resolveAs` reads downstream. `text` is absent: free text has no
 * resolver, so only its shape (`multiple`) is judged.
 */
export const DECISION_OUTPUT_VALUE_NOUN: Readonly<Record<string, string>> = {
  user: 'user id',
  department: 'department id',
  team: 'team id',
  position: 'position machine name',
};

/** The key a request's config snapshot keeps who sent its `__decisionOutputs` under, beside them. */
export const DECISION_OUTPUTS_BY_KEY = '__decisionOutputsBy';

/**
 * Who sent the decision outputs `snapshot` keeps: every voter that sent some,
 * not only the one whose decision ends the request. Outputs kept before this
 * was recorded were sent by somebody the request does not name (`unknown`).
 */
export function outputSuppliersOf(snapshot: unknown): ValueSupplier[] {
  const kept = (snapshot ?? {}) as Record<string, unknown>;
  if (Object.keys((kept.__decisionOutputs ?? {}) as object).length === 0) return [];
  return readValueSuppliers(kept[DECISION_OUTPUTS_BY_KEY]) ?? [{ kind: 'unknown' }];
}

/** The same with the caller of `context`, whose decision sends outputs as well. */
export function outputSuppliersWith(snapshot: unknown, context: unknown): ValueSupplier[] {
  return mergeValueSuppliers(outputSuppliersOf(snapshot), [valueSupplierOf(context)]);
}

/** What the service itself says in a resume's `output`: no person's value. */
const SERVICE_WORDS: ReadonlySet<string> = new Set(['decision', 'requestId', 'resubmitted', 'autoRejected']);

/**
 * `signal` saying that nobody supplied its values, where all it carries is the
 * service's own words. A signal that carries more and does not say whose it is
 * stays as it is, and the engine reads its supplier as not known.
 */
export function sayingWhoSupplied<T extends { output?: Record<string, unknown> }>(signal: T): T {
  if (valueSuppliersOn(signal) !== undefined) return signal;
  return Object.keys(signal.output ?? {}).every((key) => SERVICE_WORDS.has(key)) ? suppliedBy(signal, []) : signal;
}
