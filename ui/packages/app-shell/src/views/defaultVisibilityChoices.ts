// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object's default visibility as the two questions an administrator answers
 * (ADR-0168 D3.1): who can see its records, and who can edit them. Each is the
 * owner, the record's own company or everyone. One stored value holds the pair,
 * and there is a value for every pair in which nobody edits what they cannot see.
 *
 * ⛔ A screen asks here, or the functions of `@objectstack/spec/data`, and never
 * compares a stored value itself: `defaultVisibilityReaders.pin.test.ts` holds
 * the list of the files that do.
 */

import {
  CUSTOM_SHARING_MODELS,
  defaultVisibilityReach,
  isCustomSharingModel,
  objectRecordsNameACompany,
  type CustomSharingModel,
} from '@objectstack/spec/data';

/** One answer, narrowest first. */
export const VISIBILITY_AUDIENCES = ['owner', 'company', 'everyone'] as const;
export type VisibilityAudience = (typeof VISIBILITY_AUDIENCES)[number];

/** The two answers of one stored value. */
export interface VisibilityPair {
  see: VisibilityAudience;
  edit: VisibilityAudience;
}

/** The pair a stored value stands for, or `undefined` for a value that is not one (a detail's, an unset one). */
export function visibilityPairOf(value: unknown): VisibilityPair | undefined {
  if (!isCustomSharingModel(value)) return undefined;
  const { read, write } = defaultVisibilityReach(value);
  return { see: VISIBILITY_AUDIENCES[read], edit: VISIBILITY_AUDIENCES[write] };
}

/** Whether `edit` may stand beside `see`: nobody edits what they cannot see. */
export function mayEditBeside(edit: VisibilityAudience, see: VisibilityAudience): boolean {
  return VISIBILITY_AUDIENCES.indexOf(edit) <= VISIBILITY_AUDIENCES.indexOf(see);
}

/** The stored value of a pair. An `edit` wider than `see` comes down to `see`. */
export function visibilityValueOf({ see, edit }: VisibilityPair): CustomSharingModel {
  const kept = mayEditBeside(edit, see) ? edit : see;
  return CUSTOM_SHARING_MODELS.find((value) => {
    const pair = visibilityPairOf(value)!;
    return pair.see === see && pair.edit === kept;
  })!;
}

/**
 * The answers to offer for `object`: "own company" only where its records name
 * a company (the save refuses it elsewhere), or where a value already in force
 * (`shown`) says it.
 */
export function audiencesFor(object: unknown, ...shown: unknown[]): readonly VisibilityAudience[] {
  const said = shown.some((value) => {
    const pair = visibilityPairOf(value);
    return pair?.see === 'company' || pair?.edit === 'company';
  });
  return said || objectRecordsNameACompany(object) ? VISIBILITY_AUDIENCES : ['owner', 'everyone'];
}
