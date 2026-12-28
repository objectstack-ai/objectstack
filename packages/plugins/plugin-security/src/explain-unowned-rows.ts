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
  /** [ADR-0168 D3.1] What the default opens to the people of a record's company, beside `effect`. */
  readonly ownCompany?: { readonly reads: boolean; readonly writes: boolean };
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

/** [ADR-0168 D3.1] Who a default visibility with "own company" in it opens a record to. */
function ownCompanyBaseline({ reads, writes }: NonNullable<OwdReading['ownCompany']>): string {
  if (!reads) return "all rows readable org-wide; a row is changed by its owner and the people of the row's company.";
  return writes
    ? "a row is read and changed by its owner and the people of the row's company."
    : "a row is read by its owner and the people of the row's company, and changed by its owner.";
}

/** The record sentence for a row the default's own-company half admits. */
export function ownCompanyAdmitsSentence(model: string, via: 'company' | 'every', isRead: boolean): string {
  const verb = isRead ? 'read' : 'changed';
  return via === 'every'
    ? `Baseline ${model} opens the record to the people of its company, and the organization has fewer than two companies, so it is ${verb} by everyone.`
    : `The record belongs to a company the caller is in, and baseline ${model} lets the people of that company have it ${verb}.`;
}

/** Said beside the baseline where a change of owner is explained: own company opens none. */
export const OWN_COMPANY_NO_TRANSFER = " A change of owner is not opened to the people of a record's company.";

/** The `owd_baseline` layer's sentence after "Record baseline (OWD) is …: ". */
export function owdBaselineSentence(owd: OwdReading): string {
  if (owd.rowRuleMissing) {
    return 'only a row rule in a permission set or position the member holds opens records; shares and sharing rules open none.';
  }
  if (owd.effect === 'private') {
    return owd.unowned
      ? 'records of this object have no owner, so the baseline scopes none of them; row rules alone narrow them.'
      : owd.ownCompany
        ? `${ownCompanyBaseline(owd.ownCompany)} Where the organization has fewer than two companies, that is everyone. Sharing can only WIDEN from here.`
        : 'rows are owner-visible only; sharing can only WIDEN from here.';
  }
  if (owd.ownCompany) return `${ownCompanyBaseline(owd.ownCompany)} Where the organization has fewer than two companies, that is everyone.`;
  return owd.effect === 'read' ? 'all rows readable org-wide, writes owner-scoped.' : 'rows are org-shared at this baseline.';
}

/** The record-level sentences, each used only where {@link OwdReading.rowRuleMissing} holds. */
export const ROW_RULE_MISSING = {
  owd_baseline: 'The baseline admits no record of this object to the member: no row rule they hold speaks for it.',
  depth: 'Records of this object have no owner, so an access depth below all records reaches none of them.',
  sharing: 'Records of this object have no owner, so shares and sharing rules do not apply; no row rule the member holds speaks for it.',
  sharingLayer: 'Records of this object have no owner, so shares and sharing rules do not apply to it.',
} as const;
