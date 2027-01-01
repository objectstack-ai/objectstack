// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { P } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_business_unit — Business Unit (canonical org/data-partition tree, ADR-0057 D2)
 *
 * The persistent, hierarchical org chart node. **This is distinct from
 * `sys_team`** (which is the flat better-auth collaboration grouping).
 *
 * A single tenant typically has one `kind='company'` root, then nested
 * `division` / `department` / `office` nodes underneath; a group has a
 * `company` unit per company below its top unit. The recursive structure works
 * identically whatever the `kind`: it moves no unit in the tree and changes
 * nobody's membership. Three things read it beyond grouping and labels, each
 * for `company` alone: a record belongs to a unit of that kind
 * (`owning_company_id`, ADR-0117; the rule is `resolveOwningCompanies`,
 * `@objectstack/core`), the form and the record page draw the company profile
 * fields for one, and the asker's location walk stops at one
 * (`resolveCallerIdentity`, `@objectstack/core`).
 *
 * Drives:
 *   - `recipient_type='unit_and_subordinates'` sharing rules (subtree walk);
 *     `business_unit` expands only the one named unit's members
 *   - `bu:` approver prefix in the approval engine
 *   - Report rollups and manager chains in CRM/PM apps
 *
 * @namespace sys
 */
export const SysBusinessUnit = ObjectSchema.create({
  name: 'sys_business_unit',
  label: 'Business Unit',
  pluralLabel: 'Business Units',
  icon: 'building',
  color: 'blue',
  isSystem: true,
  managedBy: 'platform',
  // Admin-facing copy: what the records are and what an admin does here. The
  // design reference (canonical org/data-partition tree, ADR-0057 D2) lives in
  // the docblock above, never in this string. It says what a unit does:
  // sharing rules naming a unit, whose access follows membership in and out,
  // and a permission set whose read access is scoped by unit
  // (`readScope: 'unit'` and the other ADR-0057 hierarchy scopes).
  description:
    'Your company structure — divisions, departments, regions and offices. Sharing rules can share records with a unit, ' +
    'or a unit and the units under it: members get that access, and lose it when they leave. ' +
    "A permission set can also let people read every record of their own unit (read scope 'unit').",
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'kind', 'parent_business_unit_id', 'manager_user_id'],

  // The tabs of the unit's record page. Any object may look up a unit, so
  // undeclared, the lists follow registration order and an app's own records
  // stand before the people. The lists an administrator opens a unit for come
  // first, and `'*'` draws every other list after them. Each carries a title:
  // the child units would otherwise be headed by the object's own label, the
  // same words as the record they sit under, and two lists would read as the
  // people of the unit. Both people lists stay. Members is every membership;
  // the users are those whose primary unit this is
  // (`sys_user.primary_business_unit_id`), and an ordinary member, who may read
  // users but not memberships, sees the people of a unit in that list alone.
  relatedLists: [
    {
      list: 'sys_business_unit_member',
      label: 'Members',
      columns: ['user_id', 'function_in_business_unit', 'is_primary', 'effective_from', 'effective_to'],
    },
    { list: 'sys_business_unit', label: 'Sub-units', columns: ['name', 'code', 'kind', 'manager_user_id', 'active'] },
    { list: 'sys_user', label: 'Users with This Primary Unit', columns: ['name', 'email'] },
    '*',
  ],

  listViews: {
    // Org chart — the hierarchy view. Surfaces the self-referencing
    // `parent_business_unit_id` tree (ADR-0057 D2) as an indented, expand/
    // collapse tree-grid. Listed first so it's the default tab; the grids
    // below stay for search / filter / bulk edit.
    org_chart: {
      type: 'tree',
      name: 'org_chart',
      label: 'Org Chart',
      data: { provider: 'object', object: 'sys_business_unit' },
      columns: ['name', 'kind', 'manager_user_id', 'active'],
      tree: {
        parentField: 'parent_business_unit_id',
        labelField: 'name',
        fields: ['kind', 'manager_user_id', 'active'],
        defaultExpandedDepth: 1,
      },
      sort: [{ field: 'name', order: 'asc' }],
      // [#39047] Says what a unit is for, so a first-time administrator knows
      // whether to create one before adding anything.
      emptyState: {
        title: 'No business units yet',
        message:
          'Business units are your divisions, departments and offices. Add the top unit first, then the units under it; sharing rules can then share records with a unit and the units below it.',
      },
    },
    active: {
      type: 'grid',
      name: 'active',
      label: 'Active',
      data: { provider: 'object', object: 'sys_business_unit' },
      columns: ['name', 'code', 'kind', 'parent_business_unit_id', 'manager_user_id', 'effective_from'],
      filter: [{ field: 'active', operator: 'equals', value: true }],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 100 },
    },
    inactive: {
      type: 'grid',
      name: 'inactive',
      label: 'Inactive',
      data: { provider: 'object', object: 'sys_business_unit' },
      columns: ['name', 'code', 'kind', 'effective_to'],
      filter: [{ field: 'active', operator: 'equals', value: false }],
      sort: [{ field: 'effective_to', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    by_kind: {
      type: 'grid',
      name: 'by_kind',
      label: 'By Kind',
      data: { provider: 'object', object: 'sys_business_unit' },
      columns: ['kind', 'name', 'code', 'parent_business_unit_id', 'manager_user_id', 'active'],
      sort: [{ field: 'kind', order: 'asc' }, { field: 'name', order: 'asc' }],
      grouping: { fields: [{ field: 'kind', order: 'asc', collapsed: false }] },
      pagination: { pageSize: 100 },
    },
    all_departments: {
      type: 'grid',
      name: 'all_departments',
      label: 'All',
      data: { provider: 'object', object: 'sys_business_unit' },
      columns: ['name', 'code', 'kind', 'parent_business_unit_id', 'manager_user_id', 'active'],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 100 },
    },
  },

  fields: {
    // ── Identity ─────────────────────────────────────────────────
    name: Field.text({
      label: 'Name',
      required: true,
      searchable: true,
      maxLength: 255,
      group: 'Identity',
    }),

    code: Field.text({
      label: 'Code',
      required: false,
      searchable: true,
      maxLength: 64,
      description: 'Short stable code (e.g. EMEA-SALES). Unique within tenant.',
      group: 'Identity',
    }),

    // Labelled options: the bare-string shorthand makes each label equal its
    // value, so the form showed `cost_center` as option text.
    kind: Field.select({
      label: 'Kind',
      required: true,
      defaultValue: 'department',
      description:
        'A new record belongs to a unit of kind Company, normally the nearest one above its owner; a top unit with companies below it is never used. A unit of kind Company also has a company profile on its form: legal name, tax number, address, bank account and logo. The other kinds are for grouping and reporting. The kind does not change where the unit sits in the organization or who it covers.',
      group: 'Identity',
      options: [
        { value: 'company', label: 'Company' },
        { value: 'division', label: 'Division' },
        { value: 'department', label: 'Department' },
        { value: 'office', label: 'Office' },
        { value: 'cost_center', label: 'Cost Center' },
      ],
    }),

    // #40165 — the maintainer's request (verbatim on the card) and ruling
    // 7486249942: where this unit is, as province and city, so the AI
    // assistant answers policies that differ by place (an in-province and an
    // out-of-province travel tier) from the asker's own location instead of a
    // guess. Free text, optional, no format validation; no `defaultValue`,
    // because empty means "take the parent unit's". Read by
    // `resolveCallerIdentity` (`@objectstack/core`, `caller-identity.ts`) on
    // its parent walk and answered by MCP `get_current_user` with its source:
    // own unit → nearest ancestor with a value → Company Settings' state and
    // city, the last only when no `kind = company` unit sits on the chain (a
    // company unit with no location stops the walk: silence beats a wrong
    // tier). `maxLength: 80` is the cut the per-conversation asker block
    // applies to every value it prints (cloud `asker-context.ts`
    // `MAX_NAME_LENGTH`), so a stored value is never longer than what the
    // model is told; a province and city is far shorter.
    location: Field.text({
      label: 'Location',
      required: false,
      maxLength: 80,
      description:
        'Province and city where this unit is, such as 浙江省绍兴市. The AI assistant uses it to answer policies that differ by place, such as in-province and out-of-province travel allowances. Leave it empty to use the parent unit\'s. It is read once per conversation, so a change applies from the next conversation.',
      group: 'Identity',
    }),

    // ── Company profile ──────────────────────────────────────────
    // [#44078] What a document prints about the company that issues it. Filled
    // on a unit of kind `company` only: the form and the record page show these
    // six there and nowhere else. `visibleWhen` is a display rule, so a unit
    // whose kind changes keeps what was stored. All optional: a company with no
    // tax number yet is still a unit.
    //
    // `legal_name` and `tax_id` are the names the `company` settings already
    // use. Those settings describe the organization as ONE legal entity, and
    // reading them takes `setup.access`; an organization with several companies
    // has one profile per company here, read by every internal member.
    //
    // Who reads and who edits, the bank account included: whoever the object's
    // own grants say. The default permission sets give the answer ruled for the
    // bank account on #44078 (「公司内部人都能看,只有管理员能改」): every
    // internal member reads, organization administrators edit, an external
    // member reads no unit. ⛔ No `maskingRule` on the
    // account: a formula reads a masked column as nothing for a caller without
    // the capability, so a member's printed invoice would carry no account.
    //
    // The values are read live. A document that must keep the seller it was
    // signed with stores its own copy.
    legal_name: Field.text({
      label: 'Legal Name',
      required: false,
      maxLength: 200,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Registered full name of the company, as printed on contracts and invoices.',
      group: 'Company Profile',
    }),

    tax_id: Field.text({
      label: 'Tax Number',
      required: false,
      maxLength: 80,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Tax or VAT number of the company, as printed on invoices.',
      group: 'Company Profile',
    }),

    registered_address: Field.textarea({
      label: 'Registered Address',
      required: false,
      maxLength: 500,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Registered address of the company, written as it should print.',
      group: 'Company Profile',
    }),

    bank_name: Field.text({
      label: 'Bank',
      required: false,
      maxLength: 200,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Bank and branch that hold the company\'s receiving account.',
      group: 'Company Profile',
    }),

    bank_account: Field.text({
      label: 'Bank Account',
      required: false,
      maxLength: 64,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Account customers pay into. By default every internal member can see it and only administrators can change it.',
      group: 'Company Profile',
    }),

    logo: Field.image({
      label: 'Logo',
      required: false,
      visibleWhen: P`record.kind == 'company'`,
      description: 'Logo printed on the company\'s documents.',
      group: 'Company Profile',
    }),

    // ── Hierarchy ────────────────────────────────────────────────
    // `restrict`, not the lookup default `set_null`: deleting a unit that still
    // has child units is refused (`409 DELETE_RESTRICTED`, naming this object and
    // the child count) until they are re-parented or deleted. Under `set_null`
    // the delete answered 200 and silently made each child a root of the
    // tenant, so a `unit_and_subordinates` grant anchored above the deleted
    // unit stopped reaching the former subtree. A delete that removes the
    // children first (leaf to root) still completes.
    //
    // The write-side twin: a write whose parent is the unit itself or a unit
    // below it is refused (`400 VALIDATION_FAILED` naming this field) by
    // plugin-sharing's `business-unit-parent-cycle-guard.ts`, the package that
    // registers this object. The help names it. It judges each write against
    // the tree that write reads, so it does not stop two concurrent writes in
    // separate transactions that together close a loop, and its walk stops at
    // a unit in another organization; loops stored before it are not repaired.
    parent_business_unit_id: Field.lookup('sys_business_unit', {
      label: 'Parent Business Unit',
      required: false,
      deleteBehavior: 'restrict',
      description:
        'The unit this one sits under. Leave empty for a top-level unit. It cannot be the unit itself or a unit below it. A unit that still has units under it cannot be deleted until they are moved under another unit or deleted.',
      group: 'Hierarchy',
    }),

    // #14238 — maintainer ruling 2026-09-02, option A (verbatim 「同意」): the
    // IANA zone a date boundary ("when does this day / week / period end?") is
    // computed in for work that belongs to this unit. A boundary decides WHICH
    // record exists, not how one is shown: a monthly duty "due on the 5th"
    // expires at midnight, and in UTC+8 that midnight is 08:00 UTC, so work
    // finished at 09:00 local on the 5th is recorded late unless the zone is
    // known. Nullable — null means INHERIT: the nearest ancestor up the
    // `parent_business_unit_id` chain that carries a value, then the
    // organization's `sys_organization.timezone` (the chain's root default),
    // then `UTC`.
    //
    // ⚠️ The inheritance is a DOCUMENTED CONTRACT, not a mechanism. Measured on
    // the tree while this column landed, nothing on the platform walked this
    // chain UPWARD to resolve an attribute. One does now (#38363):
    // `resolveCallerIdentity` (`@objectstack/core`, `caller-identity.ts`)
    // walks the caller's primary unit up to the root for `get_current_user`,
    // and resolves `location` on that walk (#40165) — but it reads no
    // `timezone`, so this column is still inherited by nobody. The three
    // descending walkers of
    // `parent_business_unit_id` — plugin-sharing's `BusinessUnitGraphService`
    // (`business-unit-graph.ts`, the `unit_and_subordinates` subtree walk),
    // plugin-approvals' recursive department approver (`approval-service.ts`)
    // and plugin-security's delegated-admin frontier (`delegated-admin-gate.ts`)
    // — all descend from a unit to its DESCENDANTS and read no column beyond
    // the parent link, `active` and `organization_id`. No resolver API ships
    // with this column (the ruling: option B, "the effective zone for this
    // record", waits for a second consumer), so a reader that needs the
    // effective zone walks the chain itself, in exactly the order above, and
    // nothing on the platform reads this column yet (the upward walk above
    // reads `location`, not this). Do not read inheritance
    // onto a field that does not inherit: the column stores what was written.
    //
    // Validated on write by `valueDomain: 'iana_time_zone'` (#14168 / #15161 —
    // the ruling's own precondition, 「rather than shipping an unvalidated text
    // column」): membership is the shared `Intl.DateTimeFormat` probe, never
    // the `Intl.supportedValuesOf('timeZone')` enumeration, which omits `UTC`
    // — the very fallback this contract names. `maxLength: 64` followed
    // `sys_report_schedule.timezone` (retired since, #20102), then the
    // platform's other IANA column pairing a bound with the `UTC` default; the enumeration's longest name on
    // the repo's Node baseline is 30 characters and the tzdb caps each path
    // component at 14, so 64 is twice the domain's real ceiling and the smaller
    // of the two precedents (`sys_job.timezone` still says 100 — #15872 gave
    // both precedents this same `valueDomain` and deliberately left that one
    // bound unconverged). No `defaultValue`, deliberately: an explicit
    // default here would mean "stop inheriting", which is the opposite of what
    // an unset unit means.
    //
    // [#30210] Because nothing reads the column, the help says so in the
    // reader's terms and names the setting in effect — the same correction
    // `sys_organization.timezone` took (#25347). The old help said date
    // boundaries ARE computed in this zone, a claim no reader backed.
    timezone: Field.text({
      label: 'Timezone',
      // objectstack#39047 item 9: hidden from create, edit and the record page
      // until a date calculation reads it; the column stays, so stored values
      // survive.
      hidden: true,
      required: false,
      maxLength: 64,
      valueDomain: 'iana_time_zone',
      description:
        'IANA time zone (e.g. Asia/Shanghai) kept for this unit; leave it empty to take the parent unit\'s, then the organization\'s. It does not change any date calculation today: formulas, reports and displayed dates use Setup → Company Settings → Language & Region → Default timezone.',
      group: 'Hierarchy',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      // Optional: single-tenant deployments have no organization row (org-scoping
      // is multi-tenant-only, nothing auto-stamps one) — requiring it would make
      // the object uncreatable single-tenant. In multi-tenant, OrgScopingPlugin
      // auto-stamps this from the active tenant and tenant-isolation RLS hides any
      // null-org row (fail-closed). ADR-0057 addendum.
      required: false,
      description: 'Tenant scope. Null in single-tenant; auto-stamped in multi-tenant.',
      group: 'Hierarchy',
    }),

    // ── Leadership ───────────────────────────────────────────────
    manager_user_id: Field.lookup('sys_user', {
      label: 'Business Unit Head',
      required: false,
      description: 'User responsible for this org unit (business unit head / lead).',
      group: 'Leadership',
    }),

    // ── Lifecycle ────────────────────────────────────────────────
    active: Field.boolean({
      label: 'Active',
      required: false,
      defaultValue: true,
      description: 'Turn off to retire the unit: sharing and other access given to this unit, or to a unit above it, no longer reaches its members or the units under it. People above it who have record access by unit still see the records of its members. People assigned to a position in this unit keep the permissions of that position: to end those, set Valid Until on the assignment or remove it.',
      group: 'Lifecycle',
    }),

    effective_from: Field.datetime({
      label: 'Effective From',
      required: false,
      description: 'When this business unit came into existence. Usually filled in by a sync from your HR system.',
      group: 'Lifecycle',
    }),

    effective_to: Field.datetime({
      label: 'Effective To',
      required: false,
      description: 'When this business unit was retired. Usually filled in by a sync from your HR system.',
      group: 'Lifecycle',
    }),

    external_ref: Field.text({
      label: 'External Reference',
      required: false,
      maxLength: 200,
      description: 'The unit\'s ID in your HR system (such as Workday, SAP HR or 北森), used to match it on each sync.',
      group: 'Lifecycle',
    }),

    // ── System ───────────────────────────────────────────────────
    id: Field.text({
      label: 'Business Unit ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['organization_id'] },
    { fields: ['parent_business_unit_id'] },
    { fields: ['code', 'organization_id'], unique: 'global' },
    { fields: ['active'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // Setup's identity records are not discussion surfaces (objectui#12614 item 1):
    // no Discussion feed, and a comment create on one answers 403 FEEDS_DISABLED.
    feeds: false,
    // No `apiMethods` — default-open (#3543 audit). The HRIS org-tree sync
    // scenario (#3025) needs every primitive, and a whitelist naming all six is
    // equivalent to no whitelist while NOT tracking future primitives; the P1
    // explicit `import`/`export` entries were reclaimed (both verbs derive:
    // import ⊆ create∨update, export ⊆ list).
  },
});
