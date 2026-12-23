// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { cel, P } from '@objectstack/spec';

export const Opportunity = ObjectSchema.create({
  name: 'crm_opportunity',
  // [ADR-0090 D1] Explicit grandfather stamp: record isolation for this demo
  // object is intentionally org-shared; without this the new secure default
  // (unset OWD => private) would owner-filter it, and the D7 publish linter
  // (security-owd-unset) fails the build on an undeclared baseline.
  sharingModel: 'public_read_write',
  label: 'Opportunity',
  pluralLabel: 'Opportunities',
  icon: 'trending-up',
  color: 'green',
  description: 'A potential sale tied to an account.',
  // The record's most important fields: the hover card, list columns and
  // the record picker read them. The stage is not here: the record header
  // already shows it as the status tag beside the name.
  highlightFields: ['account', 'amount', 'close_date', 'probability'],
  // Field history on the record page: the timeline shows each field change
  // with its before and after values, and offers the Changes filter. The audit
  // log records every change either way; this opt-in flag is what makes the
  // record page show it.
  enable: { trackHistory: true },

  // [#35889] The product lines are part of the opportunity: this group puts the
  // `crm_opportunity_line_item` table on the record page (in its own tab, see
  // `fieldTabs` below), inlines it in the New / Edit Opportunity form (and the lead-conversion
  // wizard's Opportunity step), and lets Edit on the record page save both
  // together. A master-detail child no group names is only a tab.
  fieldGroups: [
    { key: 'opportunity', label: 'Opportunity' },
    {
      key: 'lines',
      label: 'Products',
      relatedList: 'crm_opportunity_line_item',
      // Thin, high-volume product rows → the editable grid form factor, and
      // the grid's running total sums `amount` (#41414: the placement's).
      inlineEdit: 'grid',
      amountField: 'amount',
    },
  ],
  // [#41075] On the record page the product lines get a tab of their own,
  // titled by the group, instead of sitting under the fields: the forms still
  // inline them at the group, and the wide page keeps details | tabs.
  fieldTabs: [{ key: 'products', groups: ['lines'] }],

  fields: {
    name: Field.text({
      group: 'opportunity',
      label: 'Opportunity Name',
      required: true,
      searchable: true,
      maxLength: 200,
    }),
    account: Field.lookup('crm_account', {
      group: 'opportunity',
      label: 'Account',
      required: true,
    }),
    stage: Field.select({
      group: 'opportunity',
      label: 'Stage',
      required: true,
      options: [
        { label: 'Prospecting', value: 'prospecting', default: true, color: '#94A3B8' },
        { label: 'Qualification', value: 'qualification', color: '#3B82F6' },
        { label: 'Proposal', value: 'proposal', color: '#F59E0B' },
        { label: 'Closed Won', value: 'closed_won', color: '#10B981' },
        { label: 'Closed Lost', value: 'closed_lost', color: '#EF4444' },
      ],
    }),
    amount: Field.currency({
      group: 'opportunity',
      label: 'Amount',
      min: 0,
    }),
    probability: Field.percent({
      group: 'opportunity',
      label: 'Probability',
      defaultValue: 50,
      min: 0,
      max: 100,
    }),
    // An amount of money, so it declares the `currency` return type: the
    // console reads `returnType` and never infers money from the expression,
    // and an undeclared formula draws the plain number face beside `amount`.
    expected_revenue: Field.formula({
      group: 'opportunity',
      label: 'Expected Revenue',
      returnType: 'currency',
      expression: cel`(record.amount == null ? 0 : record.amount) * (record.probability == null ? 0 : record.probability) / 100`,
    }),
    close_date: Field.date({
      group: 'opportunity',
      label: 'Close Date',
    }),
    // Exercises the newly-registered `daysBetween` stdlib function — the canonical
    // "days remaining" formula (negative once the close date has passed).
    days_to_close: Field.formula({
      group: 'opportunity',
      label: 'Days to Close',
      expression: cel`record.close_date == null ? 0 : daysBetween(today(), record.close_date)`,
    }),
    discount_percent: Field.percent({
      group: 'opportunity',
      label: 'Discount %',
      defaultValue: 0,
      min: 0,
      max: 100,
    }),
    // Mirror target for an approval node's `approvalStatusField` (ADR-0019):
    // the approval runtime writes the request status here, so it stays
    // readonly to users. This app declares no approval flow of its own — the
    // CRM keeps one flow on purpose (src/flows/index.ts); the worked approval
    // flows are examples/app-showcase/src/automation/flows/, and the
    // `approvalStatusField` wiring is shown in skills/objectstack-automation/SKILL.md.
    approval_status: Field.select({
      group: 'opportunity',
      label: 'Approval Status',
      readonly: true,
      options: [
        { label: 'Pending', value: 'pending', color: '#F59E0B' },
        { label: 'Approved', value: 'approved', color: '#10B981' },
        { label: 'Rejected', value: 'rejected', color: '#EF4444' },
        { label: 'Recalled', value: 'recalled', color: '#94A3B8' },
      ],
    }),
    renewal_of: Field.lookup('crm_opportunity', {
      group: 'opportunity',
      label: 'Renewal Of',
    }),
    // Roll-up of the opportunity's product line items — recomputed server-side
    // as lines are inserted/updated/deleted (child FK auto-detected:
    // crm_opportunity_line_item.opportunity). The line-item grid also shows a
    // live running total during entry (the `lines` group's amountField: 'amount').
    line_total: Field.summary({
      group: 'opportunity',
      label: 'Products Total',
      summaryOperations: { object: 'crm_opportunity_line_item', field: 'amount', function: 'sum' },
    }),
  },

  validations: [
    {
      type: 'script' as const,
      name: 'discount_cap',
      label: 'Discount Cap 40%',
      description: 'Discounts over 40% require special approval.',
      condition: P`record.discount_percent != null && record.discount_percent > 40`,
      message: 'Discount cannot exceed 40% without an approved exception.',
      severity: 'error' as const,
    },
    {
      type: 'cross_field' as const,
      name: 'opp_close_date_not_past',
      label: 'Close Date Must Be Future',
      description: 'Prevent back-dating the close_date of an OPEN opportunity. Closed (won/lost) deals legitimately carry a historical close date, so they are exempt.',
      fields: ['close_date'],
      // `!= null`, not `has(...)` (#4649): `has(x)` is TRUE for a declared
      // column holding NULL, so the old guard let the comparison fault and the
      // rule silently did nothing on every opportunity created without a close
      // date.
      // `today()`, not `now()`: a date field is the start of its day, so today's
      // date is always before the current moment.
      condition: P`record.close_date != null && record.close_date < today() && record.stage != "closed_won" && record.stage != "closed_lost"`,
      message: 'Close Date must be today or a future date.',
      events: ['insert'],
    },
    {
      type: 'state_machine' as const,
      name: 'opp_stage_transitions',
      label: 'Opportunity Stage Flow',
      description: 'Opportunities should progress through stages in order.',
      field: 'stage',
      message: 'Invalid stage transition.',
      // A deal may be recorded at any stage, an already-won or already-lost
      // one included: `OpportunityStageHook` sets the probability on INSERT
      // for exactly that case (test/opportunity-stage-hook.test.ts). The
      // machine guards how a deal MOVES, not where it is first entered.
      initialStates: ['prospecting', 'qualification', 'proposal', 'closed_won', 'closed_lost'],
      transitions: {
        prospecting:  ['qualification', 'closed_lost'],
        qualification:['proposal', 'closed_lost'],
        proposal:     ['closed_won', 'closed_lost'],
        closed_won:   [],
        closed_lost:  ['prospecting'],
      },
    },
  ],
});
