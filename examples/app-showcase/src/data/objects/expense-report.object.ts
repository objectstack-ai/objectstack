// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * Expense Report + Expense Line — the canonical demonstration of **filtered**
 * roll-up `summary` fields (framework#1868).
 *
 * A plain `summary` rolls up EVERY child row (see `showcase_invoice.total`).
 * The power added by `summaryOperations.filter` is that ONE child object can
 * feed SEVERAL different parent totals, each aggregating only the child rows
 * that match a predicate — something that was impossible to express before and
 * had to be hand-maintained (and drifted the moment a real child row was added).
 *
 * Here a single `showcase_expense_line` child feeds six rollups on the report:
 *
 *   • total_amount        SUM(amount)                        — every line
 *   • approved_amount     SUM(amount) WHERE status=approved  — filtered sum (equality)
 *   • reimbursable_amount SUM(amount) WHERE billable=true     — filtered sum (boolean)
 *   • line_count          COUNT                               — every line
 *   • rejected_count      COUNT      WHERE status=rejected    — filtered count (equality)
 *   • over_limit_count    COUNT      WHERE amount>=500        — filtered count (operator)
 *
 * The engine keeps all six current server-side as lines are inserted / updated
 * / deleted. Because each recompute re-runs the whole filtered aggregate, a
 * line moving in or out of a predicate — e.g. a manager flipping one line's
 * `status` from `submitted` to `approved` in the inline grid — updates the
 * relevant totals on that write with no extra wiring. That is the interactive
 * story to drive in the running app: edit line statuses and watch
 * approved/rejected/reimbursable diverge from the unfiltered total.
 */
export const ExpenseReport = ObjectSchema.create({
  name: 'showcase_expense_report',
  // [ADR-0090 D1] grandfather stamp: the RECORD baseline is world-writable, so
  // no sharing rule or scope depth is needed to see another persona's report.
  //
  // That is gate ② and it is the whole of what this dial buys. It does NOT make
  // the object reachable: object-level CRUD is gate ①, it is granted only by a
  // permission set, and it is checked FIRST. This comment used to claim the wide
  // OWD let "any seeded persona create/edit reports without a bespoke permission
  // set" — measurably false, and the app shipped the proof: the object sat in
  // the shared navigation with no grant anywhere, so `nav-object-ungranted`
  // warned on every build, reporting the entry as permission-denied for every
  // principal except one holding the platform's built-in wildcard admin set.
  // The seeded admin holds exactly that set, which is why it looked fine.
  // The grants now live on `showcase_contributor` (file/edit) and
  // `showcase_member_default` (read), and both appear in access-matrix.json.
  sharingModel: 'public_read_write',
  label: 'Expense Report',
  pluralLabel: 'Expense Reports',
  icon: 'wallet',
  color: 'green',
  description: 'An expense report whose parent totals are filtered roll-ups of its line items.',

  fields: {
    name: Field.text({ label: 'Report Title', required: true, searchable: true, maxLength: 120, group: 'report' }),
    employee: Field.text({ label: 'Employee', searchable: true, maxLength: 120, group: 'report' }),
    status: Field.select({
      label: 'Status',
      required: true,
      options: [
        { label: 'Draft', value: 'draft', default: true, color: '#94A3B8' },
        { label: 'Submitted', value: 'submitted', color: '#3B82F6' },
        { label: 'Approved', value: 'approved', color: '#10B981' },
        { label: 'Reimbursed', value: 'reimbursed', color: '#6366F1' },
      ],
      group: 'report',
    }),
    submitted_on: Field.date({ label: 'Submitted On', group: 'report' }),

    // ── Filtered roll-ups (the point of this object) ─────────────────────────
    // Child FK is auto-detected (showcase_expense_line.expense_report), so none
    // of these need `relationshipField`.
    //
    // The three money roll-ups declare `scale: 2`. A summary has no currency
    // of its own, and with no `scale` a sum renders at the natural precision of
    // its value, so one column read `225.75`, `917` and `1,500.5`. Two
    // decimals match the line `amount` they add up.

    /** Baseline: unfiltered — the grand total of every line. */
    total_amount: Field.summary({
      label: 'Total',
      scale: 2,
      summaryOperations: { object: 'showcase_expense_line', field: 'amount', function: 'sum' },
      group: 'totals',
    }),
    /** Filtered SUM (equality) — only lines a manager has approved. */
    approved_amount: Field.summary({
      label: 'Approved',
      scale: 2,
      summaryOperations: {
        object: 'showcase_expense_line',
        field: 'amount',
        function: 'sum',
        filter: { status: 'approved' },
      },
      group: 'totals',
    }),
    /** Filtered SUM (boolean) — only lines billable back to a client. */
    reimbursable_amount: Field.summary({
      label: 'Reimbursable',
      scale: 2,
      summaryOperations: {
        object: 'showcase_expense_line',
        field: 'amount',
        function: 'sum',
        filter: { billable: true },
      },
      group: 'totals',
    }),
    /** Baseline: unfiltered line count. */
    line_count: Field.summary({
      label: 'Lines',
      summaryOperations: { object: 'showcase_expense_line', field: 'amount', function: 'count' },
      group: 'totals',
    }),
    /** Filtered COUNT (equality) — lines a manager rejected. */
    rejected_count: Field.summary({
      label: 'Rejected',
      summaryOperations: {
        object: 'showcase_expense_line',
        field: 'amount',
        function: 'count',
        filter: { status: 'rejected' },
      },
      group: 'totals',
    }),
    /** Filtered COUNT (operator) — lines at or above the $500 receipt-required
     *  threshold. Shows the FilterCondition operator form, not just equality. */
    over_limit_count: Field.summary({
      label: 'Over $500',
      summaryOperations: {
        object: 'showcase_expense_line',
        field: 'amount',
        function: 'count',
        filter: { amount: { $gte: 500 } },
      },
      group: 'totals',
    }),
  },

  // ADR-0085 §5: the form, detail and drawer layout is derived from these
  // groups, so each field is placed in a named section rather than left to the
  // untitled fallback, which the field-no-consumers rule credits to no one (#32168).
  // [#35889] `lines` places the expense lines' table between the report and
  // its totals on the record page, and inlines it in the New / Edit form.
  fieldGroups: [
    { key: 'report', label: 'Report' },
    {
      key: 'lines',
      label: 'Expense Lines',
      relatedList: 'showcase_expense_line',
      // Thin, high-volume line items → the editable grid form factor. The
      // report's filtered summaries recompute as rows are saved in this grid.
      inlineEdit: 'grid',
      // The grid's totals line sums this column; a total is drawn only where
      // it is declared (ruling 7720512413).
      amountField: 'amount',
    },
    { key: 'totals', label: 'Totals' },
  ],
});

/** Expense line item — owned by its report, entered inline in the grid. */
export const ExpenseLine = ObjectSchema.create({
  name: 'showcase_expense_line',
  label: 'Expense Line',
  pluralLabel: 'Expense Lines',
  icon: 'receipt',
  color: 'green',
  description: 'A single expense on a report; the parent report rolls these up with filters.',

  // ADR-0055: a line's access is CONTROLLED BY ITS PARENT report — the same
  // master-detail pattern as showcase_invoice_line. No RLS authored here; the
  // security layer derives it from the required master_detail relationship.
  sharingModel: 'controlled_by_parent',

  fields: {
    expense_report: Field.masterDetail('showcase_expense_report', {
      label: 'Report',
      required: true,
      deleteBehavior: 'cascade',
      inlineTitle: 'Expense Lines',
    }),
    merchant: Field.text({ label: 'Merchant', required: true, maxLength: 120 }),
    category: Field.select({
      label: 'Category',
      options: [
        { label: 'Travel', value: 'travel' },
        { label: 'Meals', value: 'meals' },
        { label: 'Lodging', value: 'lodging' },
        { label: 'Supplies', value: 'supplies' },
        { label: 'Software', value: 'software' },
        { label: 'Other', value: 'other', default: true },
      ],
    }),
    amount: Field.currency({ label: 'Amount', required: true, min: 0 }),
    // Whether the expense is billable back to a client — the `billable: true`
    // filter on the report's `reimbursable_amount` rollup reads this.
    billable: Field.boolean({ label: 'Billable to client', defaultValue: false }),
    // Per-line approval status — a manager approves/rejects individual lines,
    // which is what the report's `approved_amount` / `rejected_count` filter on.
    status: Field.select({
      label: 'Line Status',
      required: true,
      options: [
        { label: 'Submitted', value: 'submitted', default: true, color: '#3B82F6' },
        { label: 'Approved', value: 'approved', color: '#10B981' },
        { label: 'Rejected', value: 'rejected', color: '#EF4444' },
      ],
    }),
    /**
     * The exact instant on the receipt — a meal at 19:45, a cab at 07:12.
     *
     * Deliberately a `datetime` sitting NEXT TO the `date` below: the two are
     * the inline grid's temporal-type fixture (objectui#3569). A renderer that
     * folds `datetime` onto the `date` control does not merely hide the clock —
     * `<input type="date">` emits a bare `YYYY-MM-DD`, so a user correcting the
     * DAY writes the time out of the record. Nothing in showcase could catch
     * that before, because no inline-grid child carried a datetime at all.
     *
     * Keep both columns: the pair is what makes the distinction observable.
     * With seven editable fields the grid's six-column default budget parks one
     * of them in the column chooser (`incurred_on`, by declaration order) — that
     * is the intended "personalize columns" behaviour, not a dropped field.
     */
    incurred_at: Field.datetime({ label: 'Incurred At' }),
    incurred_on: Field.date({ label: 'Incurred On' }),
  },
});
