// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { P } from '@objectstack/spec';

/**
 * Account — a customer org. Lookup target for projects and the field zoo.
 *
 * Doubles as the validation-rule showcase: besides the re-entrant
 * `state_machine` lifecycle below, it demonstrates the other write-path rule
 * types — `format` (tax id pattern), `json_schema` (support config shape), and
 * `conditional` (churn reason required only when churning). Each is exercised
 * by `test/validation.test.ts` against the real evaluator.
 */
export const Account = ObjectSchema.create({
  name: 'showcase_account',
  // [ADR-0090 D1] Explicit grandfather stamp: record isolation for this demo
  // object is RLS-owned / intentionally public; without this the new secure
  // default (unset OWD => private) would owner-filter it.
  sharingModel: 'public_read_write',
  label: 'Account',
  pluralLabel: 'Accounts',
  icon: 'building',
  color: 'blue',
  description: 'A company the org delivers projects for.',

  // ADR-0061: which fields `$search` matches. Includes the two selects
  // (industry/status) so searching a label like "Retail" or "Active" resolves
  // to the stored value, plus the text identifiers.
  searchableFields: ['name', 'industry', 'status', 'billing_email', 'tax_id'],

  // ADR-0085 semantic role: the record's most important fields. Drives the
  // default list columns / cards, the record hover card and the record
  // picker — one declaration, every surface, no per-page config. The default
  // record page draws no key-field strip from it.
  highlightFields: ['status', 'industry', 'annual_revenue'],

  // Show the record's field-change history (audit-trail UI). The console reads
  // `sys_audit_log` for the record page only on object-level
  // `enable.trackHistory` (RecordDetailView) and lists the rows as change lines
  // under the timeline stream's Changes chip (record page v3 draws no tab
  // named History). Audit *capture* is always on, but the display is opt-in,
  // so without this the feature is undemonstrable. Paired with the per-field
  // `trackHistory` on `industry` / `status` below so those changes get
  // summarized diffs
  // (display values, not raw ids; computed fields excluded — #2691/#3293).
  enable: { trackHistory: true },

  fields: {
    name: Field.text({ label: 'Account Name', required: true, searchable: true, maxLength: 200, group: 'profile' }),
    industry: Field.select({
      label: 'Industry',
      trackHistory: true,
      options: [
        { label: 'Technology', value: 'technology', default: true },
        { label: 'Finance', value: 'finance' },
        { label: 'Healthcare', value: 'healthcare' },
        { label: 'Retail', value: 'retail' },
      ],
      group: 'profile',
    }),
    // Explicit ISO code (spec channel: `currencyConfig.defaultCurrency`, read
    // only under `currencyMode: 'fixed'`): a currency field without a
    // resolvable code renders as a bare grouped number by design (no guessed
    // symbol) — with it, the record page and grids show
    // "$25,000,000" instead of "25,000,000".
    annual_revenue: Field.currency({
      label: 'Annual Revenue',
      min: 0,
      currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
      group: 'profile',
    }),
    website: Field.url({ label: 'Website', group: 'contact' }),
    hq: Field.location({ label: 'Headquarters', group: 'contact' }),
    status: Field.select({
      label: 'Lifecycle',
      required: true,
      trackHistory: true,
      options: [
        { label: 'Prospect', value: 'prospect', default: true, color: '#94A3B8' },
        { label: 'Active', value: 'active', color: '#10B981' },
        { label: 'Churned', value: 'churned', color: '#EF4444' },
      ],
      group: 'profile',
    }),
    // Region + signed date power the Revenue Pulse dashboard's dashboard-level
    // filters (framework#2501): the shared "region" filter maps to THIS
    // object's `sales_region` (invoices carry their own `region`), and the
    // dashboard date range maps to `signed_on` (invoices use `issued_on`) —
    // the cross-object per-widget `filterBindings` demo.
    sales_region: Field.select({
      label: 'Sales Region',
      options: [
        { label: 'AMER', value: 'amer', default: true },
        { label: 'EMEA', value: 'emea' },
        { label: 'APAC', value: 'apac' },
      ],
      group: 'profile',
    }),
    // How the account first reached us — bound to the SHARED list
    // `showcase_lead_source` (src/data/picklists), the one
    // `showcase_contact.lead_source` binds too: no copied `options` array.
    lead_source: Field.select({ label: 'Lead Source', picklist: 'showcase_lead_source', group: 'profile' }),
    signed_on: Field.date({ label: 'Customer Since', group: 'profile' }),
    // EIN-style tax id — the `format` rule below enforces the NN-NNNNNNN shape
    // with a regex (a deliberately non-trivial pattern, unlike the built-in
    // email/url field validators).
    tax_id: Field.text({ label: 'Tax ID (EIN)', maxLength: 20, group: 'tax_support' }),
    // Free-form integration settings stored as JSON — the `json_schema` rule
    // below constrains its shape.
    support_config: Field.json({ label: 'Support Config', group: 'tax_support' }),
    // Captured only when an account churns; required by the `conditional` rule.
    churn_reason: Field.text({ label: 'Churn Reason', maxLength: 500, group: 'tax_support' }),
    // A plain text field (deliberately NOT Field.email) so the `format` rule's
    // named `email` format is what enforces validity — demonstrating the named
    // format branch rather than the field-type's built-in check.
    billing_email: Field.text({ label: 'Billing Email', maxLength: 200, group: 'contact' }),
  },

  // ADR-0085 §5: the form, detail and drawer layout is derived from these
  // groups, so each field is placed in a named section rather than left to the
  // untitled fallback, which the field-no-consumers rule credits to no one (#32168).
  fieldGroups: [
    { key: 'profile', label: 'Profile' },
    { key: 'contact', label: 'Contact & Location' },
    { key: 'tax_support', label: 'Tax & Support' },
    // Where a child's table sits is the parent's layout, never the child FK's
    // (objectstack#41407): these two groups draw the Invoices and Projects
    // tables in the account's details, after its field sections. Each names
    // one relationship as `object.field`. With no `relatedLists` declared, a
    // table a group places keeps its tab as well.
    { key: 'invoices', label: 'Invoices', relatedList: 'showcase_invoice.account' },
    { key: 'projects', label: 'Projects', relatedList: 'showcase_project.account' },
  ],

  // The record page's tabs: the Invoices and Projects lists name their
  // columns, which serve both the tab and the table the group above places
  // (the account's layout, objectstack#41415). The lists drawn before them in
  // registration order are named ahead, and `'*'` keeps every other list
  // after them, so no tab moved when the columns left the child lookups.
  relatedLists: [
    'showcase_contact',
    'showcase_field_zoo.f_lookup',
    'showcase_field_zoo.f_lookups',
    { list: 'showcase_invoice', columns: ['name', 'status', 'total', 'issued_on'] },
    { list: 'showcase_project', columns: ['name', 'status', 'health', 'budget', 'end_date'] },
    '*',
  ],

  // A third `state_machine` example with a different topology than
  // Task/Project: a re-entrant lifecycle (a churned account can be won
  // back). Demonstrates the guardrail is just a per-field validation rule
  // on the object — no separate metadata type, no separate file.
  //
  // #14518 — every `message` below is emitted VERBATIM unless the bundle
  // carries `objects.showcase_account._validations.<rule>.message` (#14253),
  // which is the one way a refusal escapes the caller's language while the
  // platform's own refusals arrive translated. All seven are in
  // `src/system/translations/index.ts`; the bundle WINS, so rewording a
  // sentence here without rewording it there makes this text dead.
  validations: [
    {
      type: 'state_machine' as const,
      name: 'account_lifecycle',
      label: 'Account Lifecycle',
      description: 'Accounts move prospect → active → churned, and can be reactivated.',
      field: 'status',
      // Transitions are validated on update; insert sets the initial state.
      events: ['update'] as const,
      message: 'Invalid account lifecycle transition.',
      transitions: {
        prospect: ['active', 'churned'],
        active: ['churned'],
        churned: ['active'],
      },
    },
    {
      // `format` — a regex check on a single field. Runs on insert/update
      // whenever the write touches `tax_id` and the value is non-empty.
      type: 'format' as const,
      name: 'tax_id_format',
      label: 'Tax ID Format',
      description: 'Tax ID must be a US EIN (NN-NNNNNNN).',
      field: 'tax_id',
      regex: '^\\d{2}-\\d{7}$',
      message: 'Tax ID must look like 12-3456789.',
    },
    {
      // `format` — the *named* format branch (`email` / `url` / `phone` / `json`),
      // complementing the regex example above. Validates `billing_email` only
      // when the write supplies a non-empty value.
      type: 'format' as const,
      name: 'billing_email_format',
      label: 'Billing Email Format',
      description: 'Billing email must be a valid email address.',
      field: 'billing_email',
      format: 'email' as const,
      message: 'Billing Email must be a valid email address.',
    },
    {
      // `json_schema` — validate the JSON `support_config` blob against a
      // JSON Schema (compiled by ajv). Accepts a parsed object or a JSON
      // string; an unparseable string is itself a violation.
      type: 'json_schema' as const,
      name: 'support_config_shape',
      label: 'Support Config Shape',
      description: 'Support config must declare a known tier and a positive seat count.',
      field: 'support_config',
      message: 'Support Config must name a tier (standard, premium or enterprise) and, if it sets seats, at least 1 seat.',
      schema: {
        type: 'object',
        properties: {
          tier: { type: 'string', enum: ['standard', 'premium', 'enterprise'] },
          seats: { type: 'integer', minimum: 1 },
        },
        required: ['tier'],
        additionalProperties: false,
      },
    },
    {
      // `conditional` with BOTH branches — `when` picks `then` (true) or
      // `otherwise` (false). A churned account must record *why*; a
      // non-churned account must NOT carry a stale churn reason. The
      // `otherwise` branch only flags an explicitly-set reason (it `has()`-
      // guards the absent case), so ordinary non-churned writes are untouched.
      //
      // The message on THIS rule never reaches a caller: `checkConditional`
      // either returns nothing or delegates to the branch, and the branch's
      // own `name` is what `objects.<o>._validations.<rule>.message` is keyed
      // by. So the two branches below each need their own bundle entry —
      // translating `churn_reason_consistency` alone would translate the one
      // sentence nobody reads (#14518).
      type: 'conditional' as const,
      name: 'churn_reason_consistency',
      label: 'Churn Reason Consistency',
      description: 'A churned account needs a reason; a non-churned account must not have one.',
      when: P`record.status == 'churned'`,
      message: 'Churn reason consistency.',
      then: {
        type: 'script' as const,
        name: 'churn_reason_present',
        message: 'A churn reason is required when an account is marked churned.',
        // `has()` guards the absent-key case (a PATCH that never mentions
        // churn_reason); the equality checks catch an explicit null / blank.
        condition: P`!has(record.churn_reason) || record.churn_reason == null || record.churn_reason == ''`,
      },
      otherwise: {
        type: 'script' as const,
        name: 'churn_reason_absent',
        message: 'A churn reason should only be set when the account is churned.',
        // Only fires if a non-empty reason is explicitly present on a
        // non-churned account — absent/blank is fine.
        condition: P`has(record.churn_reason) && record.churn_reason != null && record.churn_reason != ''`,
      },
    },
  ],
});
