// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What `security/explain` says about an object whose records have no person
 * owner (`external-unowned-rows.ts`, `@objectstack/core`): an external member
 * reaches a record there only by a row rule, and for everyone else the record
 * baseline has no owner to scope by. Words only; the verdicts come from the
 * sharing service's own filter and gates.
 */

/** The record baseline as one principal meets it. */
export interface OwdReading {
  readonly model: string;
  readonly declared: boolean;
  readonly effect: 'private' | 'read' | 'public';
  /** An external member, an object without an owner, and no row rule speaking for it. */
  readonly rowRuleMissing?: boolean;
  /** The object has no owner column. */
  readonly unowned?: boolean;
}

/** The baseline of an external member no row rule speaks for, on an object without an owner. */
export function rowRuleMissingReading(owd: OwdReading): OwdReading {
  return {
    model: `${owd.model} → no record for an external member (records of this object have no owner, and no row rule the member holds speaks for it)`,
    declared: owd.declared,
    effect: 'private',
    rowRuleMissing: true,
    unowned: true,
  };
}

/** The `owd_baseline` layer's sentence after "Record baseline (OWD) is …: ". */
export function owdBaselineSentence(owd: OwdReading): string {
  if (owd.rowRuleMissing) {
    return 'only a row rule in a permission set or position the member holds opens records; shares and sharing rules open none.';
  }
  if (owd.effect === 'private') {
    return owd.unowned
      ? 'records of this object have no owner, so the baseline scopes none of them; row rules alone narrow them.'
      : 'rows are owner-visible only; sharing can only WIDEN from here.';
  }
  return owd.effect === 'read' ? 'all rows readable org-wide, writes owner-scoped.' : 'rows are org-shared at this baseline.';
}

/** The record-level sentences, each used only where {@link OwdReading.rowRuleMissing} holds. */
export const ROW_RULE_MISSING = {
  owd_baseline: 'The baseline admits no record of this object to the member: no row rule they hold speaks for it.',
  depth: 'Records of this object have no owner, so an access depth below all records reaches none of them.',
  sharing: 'Records of this object have no owner, so shares and sharing rules do not apply; no row rule the member holds speaks for it.',
  sharingLayer: 'Records of this object have no owner, so shares and sharing rules do not apply to it.',
} as const;
