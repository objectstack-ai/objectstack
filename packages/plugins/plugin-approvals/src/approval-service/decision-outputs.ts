// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Whether a submitted decision output is blank ({@link isBlankDecisionOutput})
// and what one value of each picker kind of decision output is
// ({@link DECISION_OUTPUT_VALUE_NOUN}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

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
