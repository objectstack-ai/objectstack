// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Permission sets — the CAPABILITY layer of the ADR-0090 permission model.
 *
 * A user's capability is the UNION of every set they hold (additive only —
 * to withhold, don't grant; there are no subtraction sets). Together these
 * sets exercise the full authoring surface:
 *
 *   • object CRUD + field-level security (FLS) + row-level security (RLS)
 *     — `showcase_contributor`
 *   • scope DEPTH (`readScope`/`writeScope`, ADR-0057 D1; the open-edition
 *     dials `own`/`org` — hierarchy depths are enterprise) —
 *     `showcase_manager`, `showcase_executive`
 *   • View/Modify-All bypass (VAMA) — `showcase_auditor`, `showcase_ops`
 *   • system permissions (platform capabilities) — `showcase_ops`
 *   • the `everyone` baseline suggestion (`isDefault`, ADR-0090 D5) —
 *     `showcase_member_default`
 *   • guest-safe capability for the `guest` anchor (ADR-0090 D9) —
 *     `showcase_guest_portal`
 *   • delegated administration (`adminScope`, ADR-0090 D12) —
 *     `showcase_field_ops_delegate`
 *   • locking a field this app adds to the platform's Users —
 *     `showcase_employee_number_lock` withholds the edit, `showcase_people_admin`
 *     keeps it
 *   • who may EXPORT (`allowExport`) — the roles that take data out in a
 *     real business: contributors their own work, managers and executives
 *     the pipeline they oversee, auditors their evidence, back-office ops the
 *     records it reconciles. No built-in set grants export, so without these
 *     grants nobody sees an Export button. Export is `read ∧ allowExport`, so
 *     each grant sits beside a read on the same object. Withheld on purpose:
 *     the executive's org-wide read of private notes (oversight, not bulk
 *     extraction), the client liaison (budget-masked, publishes by share
 *     link), the delegate admin (assignments, not business data), and the
 *     `everyone` / `guest` anchor sets, which may not carry it at all.
 *
 * DEPTH vs VAMA, in one line: depth widens a grant along the org geometry
 * (BU tree + manager chain) and still flows through sharing/RLS; VAMA
 * bypasses record-level checks outright and is therefore high-privilege
 * (the publish lint refuses it on a set suggested for the `everyone` anchor,
 * `isDefault: true`; no door binds a set to `guest`).
 */

import { definePermissionSet } from '@objectstack/spec/security';

// ── CRUD + FLS + RLS ───────────────────────────────────────────────────────
export const ContributorPermissionSet = definePermissionSet({
  name: 'showcase_contributor',
  label: 'Showcase Contributor',
  objects: {
    showcase_project: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false, allowExport: true },
    showcase_task: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    showcase_account: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    // Invoice graph: contributors fully manage invoices + their lines. Read/write
    // is scoped by the owner RLS below (invoice) and DERIVED for the lines, which
    // are `controlled_by_parent` — no line RLS is authored (ADR-0055).
    showcase_invoice: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    showcase_invoice_line: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    // Expense graph — the SAME master/detail shape as the invoice graph above,
    // and the reason the CHILD is listed explicitly rather than inherited.
    // `controlled_by_parent` derives the child's RECORD scope from its master;
    // it does NOT derive the child's OBJECT-level CRUD. That is a separate gate
    // (`checkObjectPermission`) and it runs FIRST, so a set that grants the
    // report and forgets the line denies 403 before the parent-derived access is
    // ever consulted — the silent "can't fill in / can't submit the subtable"
    // trap (`security-master-detail-ungranted`, ADR-0055).
    showcase_expense_report: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    showcase_expense_line: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    // Same rule, one object further from intuition: `showcase_field_zoo` is a
    // master_detail CHILD of `showcase_project`, which this set grants above.
    // Being a synthetic catalogue changes nothing — a detail object still needs
    // its own object-level grant to be writable from its master's page.
    showcase_field_zoo: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
  },
  // Field-level security — contributors can read but not edit budget figures.
  // Keys MUST be `<object>.<field>` qualified: the runtime evaluator matches
  // by object prefix, so a bare `budget` key silently enforces NOTHING (the
  // showcase shipped exactly that bug — caught by the permission-zoo audit,
  // now rejected at compile time by `security-fls-unqualified-key`).
  fields: {
    'showcase_project.budget': { readable: true, editable: false },
    'showcase_project.spent': { readable: true, editable: false },
    'showcase_project.budget_remaining': { readable: true, editable: false },
  },
  // Row-level security — contributors only see tasks assigned to them.
  //
  // No policy below lists `positions`, deliberately. A set's row-level policies
  // are part of what the set grants, so they hold for EVERY holder of the set,
  // whichever way it is held: through the `showcase_contributor` position's declared
  // `permissionSets` (positions.ts) or granted directly (the delegated admin below may
  // hand this set out). `positions` narrows a policy to callers holding one of
  // the listed positions (ADR-0090 P2) — a tool for a policy on a baseline set
  // every member resolves, not for a set that is itself the grant.
  rowLevelSecurity: [
    {
      name: 'task_own_rows',
      label: 'Own Tasks Only',
      description: 'Contributors can only select tasks assigned to them.',
      object: 'showcase_task',
      operation: 'select' as const,
      using: 'assignee == current_user.email',
      enabled: true,
    },
    // Owner RLS on the MASTER invoice. Because `showcase_invoice_line` is
    // `controlled_by_parent`, a contributor seeing only their own invoices also
    // sees only those invoices' lines — and can by-id read/write a line only when
    // they can read/write its master (ADR-0055). No line rule is authored here.
    {
      name: 'invoice_own_rows',
      label: 'Own Invoices Only',
      description:
        'Contributors only see invoices they own; their lines follow via controlled_by_parent.',
      object: 'showcase_invoice',
      operation: 'select' as const,
      using: 'owner == current_user.email',
      enabled: true,
    },
    // [ADR-0058 D4] RLS `check` — write-side post-image validation (NOT a read
    // filter). On UPDATE the new row must still be owned by the caller, so a
    // contributor cannot reassign an invoice they own to someone else. `check`
    // is compiled by the canonical CEL compiler and matched against the post-
    // image (pre-image ∪ change set); a violating write is denied (fail-closed).
    {
      name: 'invoice_owner_immutable',
      label: 'Invoice Owner Cannot Be Reassigned',
      description:
        'A contributor cannot change an invoice they own to a different owner (write-time CHECK, ADR-0058 D4).',
      object: 'showcase_invoice',
      operation: 'update' as const,
      check: 'owner == current_user.email',
      enabled: true,
    },
    // [ADR-0058 D4] The same ownership CHECK, on INSERT. The rule above is
    // `operation: 'update'`, so it does not apply to a create, and a `select`
    // policy's `using` never stands in as an insert check (only an applicable
    // `insert`/`all` policy's would). This rule keeps a contributor's create
    // inside their own read scope: the new invoice must be owned by the caller.
    // Clone is a create, so it is judged here too. `owner` is a plain text field
    // with no default, so a contributor's create names their own email as owner.
    // A separate `insert` policy rather than widening the rule above to `all`:
    // `all` would also make a check-only policy applicable to select and delete.
    {
      name: 'invoice_owner_on_create',
      label: 'Invoice Created Owned By Its Creator',
      description:
        'A contributor can only create an invoice owned by themselves (write-time CHECK on insert, ADR-0058 D4).',
      object: 'showcase_invoice',
      operation: 'insert' as const,
      check: 'owner == current_user.email',
      enabled: true,
    },
  ],
});

// ── Scope depth (ADR-0057 D1) ──────────────────────────────────────────────
/**
 * Depth widens a grant on PRIVATE objects along the org geometry — a public
 * object's baseline is already org-wide, so depth only matters where the
 * baseline stops. Managers demonstrate the READ/WRITE ASYMMETRY the two
 * dials allow: org-wide read over inquiries, but edit only their own
 * (`readScope: 'org'`, `writeScope: 'own'`).
 *
 * The intermediate HIERARCHY depths (`own_and_reports` / `unit` /
 * `unit_and_below`) are an enterprise capability (`requires:
 * ['hierarchy-security']`, shipped by @objectstack/security-enterprise) —
 * the open edition fails closed to owner-only, so this open example does not
 * author them (declared ≠ enforced is the one thing a showcase must never
 * do). BUSINESS-UNIT-shaped visibility in the open edition is instead
 * demonstrated by the `showcase_share_new_inquiries_with_field_ops` sharing rule
 * (BU-subtree recipient — see sharing-rules.ts).
 */
export const ManagerPermissionSet = definePermissionSet({
  name: 'showcase_manager',
  label: 'Showcase Manager',
  objects: {
    showcase_inquiry: { allowRead: true, allowEdit: true, allowExport: true, readScope: 'org', writeScope: 'own' },
    showcase_contact: { allowRead: true, allowExport: true, readScope: 'org' },
  },
});

/**
 * Executives read org-wide via DEPTH (`readScope: 'org'`) — contrast with the
 * auditor's VAMA below: `org` depth still respects RLS narrowing; VAMA is a
 * record-level bypass.
 */
export const ExecutivePermissionSet = definePermissionSet({
  name: 'showcase_executive',
  label: 'Showcase Executive',
  objects: {
    showcase_private_note: { allowRead: true, readScope: 'org' },
    showcase_inquiry: { allowRead: true, allowExport: true, readScope: 'org' },
  },
});

// ── VAMA: View-All / Modify-All (record-level bypass) ─────────────────────
/**
 * Compliance read-only: `viewAllRecords` bypasses OWD/sharing/depth on the
 * named objects — the auditor sees every private note, inquiry, and invoice,
 * but holds no write bit anywhere. `viewAllFields` is the field half: View
 * All widens records only, so without it a field another set hides stays
 * hidden from the auditor too (the protocol 19 field-axis split; written by
 * `os migrate meta --from 18`, which keeps the reads this set had). High-privilege by definition: suggested
 * for the `everyone` anchor (`isDefault: true`) it would fail the publish
 * lint's anchor rule, and no door binds a set to `everyone` or `guest` by hand.
 */
export const AuditorPermissionSet = definePermissionSet({
  name: 'showcase_auditor',
  label: 'Showcase Auditor',
  objects: {
    showcase_private_note: { allowRead: true, allowExport: true, viewAllRecords: true, viewAllFields: true },
    showcase_inquiry: { allowRead: true, allowExport: true, viewAllRecords: true, viewAllFields: true },
    showcase_invoice: { allowRead: true, allowExport: true, viewAllRecords: true, viewAllFields: true },
    showcase_invoice_line: { allowRead: true, allowExport: true, viewAllRecords: true, viewAllFields: true },
  },
});

// ── System permissions + Modify-All ────────────────────────────────────────
/**
 * Back-office operations. Two distinct capabilities on one set:
 *   • `systemPermissions: ['setup.access']` — platform capability
 *     (ADR-0066): ops users can open Setup without being platform admins.
 *     System permissions also drive app-tab reachability: an app declaring
 *     `requiredPermissions` (Setup does) only appears in `/me/apps` when the
 *     union of the caller's sets carries every listed capability.
 *   • `modifyAllRecords` on announcements — announcements are OWD
 *     `public_read` (owner-writes-only), so Modify-All is what lets ops fix
 *     ANYONE's announcement. On an already-`public_read_write` object it
 *     would grant nothing — bypasses only matter where the baseline stops.
 *
 * (`tabPermissions` — per-app visible/hidden votes — is deliberately NOT
 * demoed here: an 'app'-type package carries at most one app (ADR-0019 D3),
 * and hiding someone else's platform app would demo against surface this
 * package doesn't own. The enforced consumer is `/me/apps`, which drops apps
 * whose merged vote is `hidden`.)
 */
export const OpsPermissionSet = definePermissionSet({
  name: 'showcase_ops',
  label: 'Showcase Operations',
  objects: {
    showcase_announcement: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true, modifyAllRecords: true, viewAllFields: true },
    showcase_inquiry: { allowRead: true, allowEdit: true, allowExport: true, readScope: 'org', writeScope: 'org' },
    showcase_invoice: { allowRead: true, allowExport: true },
    // Shared reference data — the org geometry and the tagging tree every
    // member READS from the baseline set below, and that back-office CURATES
    // here. The split is the point: nav-wide readability is a baseline
    // question, authorship is a persona question, and they are different
    // grants on the same objects.
    showcase_team: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true },
    showcase_category: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true },
    showcase_business_unit: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true },
    // `showcase_project_membership` is the team↔project junction — a detail of
    // `showcase_team` (its FIRST master_detail field), granted here beside that
    // master for the ADR-0055 reason above. `allowDelete` is what un-staffs a
    // team, and is also why the junction cannot live on the `everyone` baseline:
    // delete is a high-privilege bit the D7 anchor gate refuses there.
    showcase_project_membership: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowExport: true },
  },
  // `setup.access` is a platform capability; `showcase.export_data` is a
  // PACKAGE capability this app DECLARES via defineCapability (see
  // capabilities.ts) — the grant side of the ADR-0066 three-way separation.
  systemPermissions: ['setup.access', 'showcase.export_data'],
});

// ── FLS: withholding a field's READ (ADR-0090 D10) ─────────────────────────
/**
 * Client Liaison — the app's `readable: false` demonstration (#9308 fixture 4).
 *
 * `showcase_contributor` above governs the SAME three budget figures on the
 * SAME object with `readable: true, editable: false`: it exercises the WRITE
 * half of field-level security — the value is visible, the edit is refused. The
 * READ half had no fixture at all. Nothing in the stock app authored a
 * `readable: false` grant, so `plugin-security`'s field masker
 * (`field-masker.ts`) — the code that STRIPS a withheld key out of every record
 * before it leaves the server — was reachable only from a permission set
 * invented inside a test, which a console render can never be driven off.
 *
 * The two sets side by side are the whole point: same object, same three
 * fields, two personas, two verdicts.
 *
 * ## What `readable: false` actually does, and why the persona must be clean
 *
 * Field permissions merge MOST-PERMISSIVE across the sets a caller holds
 * (`permission-evaluator.ts` → `getFieldPermissions`): a field enters the map
 * as `{ readable: false }` the moment ANY held set names it, and only a held
 * set saying `readable: true` can turn it back on. So the mask is observable on
 * a member holding this set and the `everyone` baseline — which names no fields
 * at all — and is correctly NOT observable on someone who also holds
 * `showcase_contributor`. That is the merge behaving as declared, not a defect:
 * grant one persona, not both.
 *
 * The masked verdict is a STRIP, not a blur — the key is absent from the
 * record, not nulled and not replaced. (The partial-masking path — a value
 * replaced by `138****5678` — is `maskingRule` on the FIELD, a different
 * mechanism this app does not yet declare anywhere.)
 *
 * `showcase_client_brief` is granted alongside because that is what the persona
 * is FOR: they write the client-facing brief and publish it by share link. It
 * also makes the two halves of the fixture legible together — the fields a
 * client may not see through a link (`redactFields` on the object) and the
 * fields this persona may not see at all (below).
 */
export const ClientLiaisonPermissionSet = definePermissionSet({
  name: 'showcase_client_liaison',
  label: 'Showcase Client Liaison',
  objects: {
    showcase_project: { allowRead: true },
    showcase_client_brief: { allowRead: true, allowCreate: true, allowEdit: true },
  },
  // Keys are `<object>.<field>` qualified — a bare key enforces NOTHING and is
  // rejected at compile time by `security-fls-unqualified-key`.
  //
  // All three, not just `budget`: `budget_remaining` is a formula over
  // `budget - spent`, so withholding `budget` alone would leak it back through
  // arithmetic. A mask with a documented hole is worse than no mask, because it
  // teaches the hole.
  fields: {
    'showcase_project.budget': { readable: false, editable: false },
    'showcase_project.spent': { readable: false, editable: false },
    'showcase_project.budget_remaining': { readable: false, editable: false },
  },
});

// ── The `everyone` baseline suggestion (ADR-0090 D5) ───────────────────────
/**
 * `isDefault: true` is a SUGGESTION: "bind this set to the built-in
 * `everyone` position" — consumed at install time, never auto-bound in a
 * package install (the admin confirms). The dev CLI wires it as the additive
 * per-request baseline, so every authenticated member holds it IN ADDITION
 * to their explicit grants (no fallback cliff — a first explicit grant does
 * not cost the baseline; ADR-0090 D5 abolished that).
 *
 * Deliberately read-mostly and low-privilege: the D7 lint hard-blocks
 * high-privilege bits (VAMA, delete/purge/transfer, system permissions,
 * wildcards) on any everyone-suggested set.
 */
export const MemberDefaultPermissionSet = definePermissionSet({
  name: 'showcase_member_default',
  label: 'Showcase Member (Default)',
  isDefault: true,
  objects: {
    showcase_account: { allowRead: true },
    showcase_product: { allowRead: true },
    showcase_project: { allowRead: true },
    showcase_task: { allowRead: true, allowCreate: true },
    showcase_announcement: { allowRead: true },
    showcase_inquiry: { allowRead: true, allowCreate: true },
    // Personal data on a `private`-OWD object: every member may keep private
    // notes, and the OWD baseline — not the grant — is what keeps them
    // owner-scoped (ADR-0090 D1: granting Read never means reading others').
    // The D7 linter flags this owner-only read as `security-private-no-
    // readscope` (info) — here it is exactly the intent.
    showcase_private_note: { allowRead: true, allowCreate: true, allowEdit: true },

    // ── Navigation is an ACCESS CLAIM (ADR-0090 D6) ──────────────────────
    //
    // Everything below sits in `showcase_app`'s SHARED navigation, which every
    // authenticated member sees. Putting an object there asserts that every
    // member may open it, so the baseline set is where that assertion has to be
    // paid for — one read grant per shared nav entry, and no further.
    //
    // None of these needed a WIDER `sharingModel` to become readable and none
    // got one: all seven are already `public_read_write`, the widest RECORD
    // baseline the model has, and all seven were still unreachable. Object-level
    // CRUD (gate ①) and the OWD (gate ②) are independent, gate ① runs first, and
    // the only principal it admits with no grant at all is the platform's
    // built-in wildcard admin set — which is exactly who an author browses as
    // while building the app, and why this class survives to production.
    // `nav-object-ungranted` is the check that the two declarations agree.
    //
    // Read-only here, deliberately. Write lives on the persona that owns the
    // data: reference-data curation on `showcase_ops`, expense filing on
    // `showcase_contributor`. The two exceptions below carry write because the
    // member genuinely owns the row.
    showcase_expense_report: { allowRead: true },
    showcase_team: { allowRead: true },
    showcase_category: { allowRead: true },
    showcase_business_unit: { allowRead: true },
    showcase_field_zoo: { allowRead: true },
    // Every member keeps their own workspace settings (nav "Settings").
    showcase_preference: { allowRead: true, allowCreate: true, allowEdit: true },
    // The B3 dynamic-options fixture is only a fixture if a member can CREATE a
    // row and watch the cascade re-filter. Note where the narrowing actually
    // is: not on the object, but on one OPTION — `tier: 'restricted'` is offered
    // only to admins and re-checked server-side by the objectql rule validator.
    // Object grants and option visibility are different instruments.
    showcase_cascade: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});

// ── Guest-safe capability (ADR-0090 D9) ────────────────────────────────────
/**
 * Capability shaped for the built-in `guest` position: anonymous visitors
 * may read announcements and file an inquiry (public form intake) — nothing
 * else. It is shaped to pass the anchor predicate's `guest` tier, the
 * strictest: named objects only (no wildcard), read-only by default (create
 * case-by-case), never `allowEdit`, never VAMA/system permissions.
 *
 * No door runs that tier yet, because no door binds a set to `guest`: a save
 * of the packaged `guest` position answers 403 `NOT_OVERRIDABLE` (ADR-0138 D3
 * item 5), and the tier check belongs to the bind door when it is built (item
 * 4). Here the set reaches people through the `showcase_client_portal_user` position.
 */
export const GuestPortalPermissionSet = definePermissionSet({
  name: 'showcase_guest_portal',
  label: 'Showcase Guest Portal',
  objects: {
    showcase_announcement: { allowRead: true },
    showcase_inquiry: { allowCreate: true },
  },
});

// ── Delegated administration (ADR-0090 D12) ────────────────────────────────
/**
 * An admin scope makes ADMINISTRATION ITSELF a scoped grant: the holder may
 * manage user↔position assignments INSIDE the Field Operations business-unit
 * subtree (seeded in src/data/seed/ as `bu_field_ops` + descendants), and may
 * only hand out the sets on the allowlist — to others OR themselves (no
 * self-escalation, enforced by the runtime `DelegatedAdminGate`).
 *
 * The `adminScope` authorizes WHAT may be administered; the plain CRUD bits
 * on the RBAC link tables below let the requests through at all (both are
 * required — holders of table CRUD with NO scope are refused).
 * This delegate re-staffs positions; what a position distributes is its
 * definition, written through the metadata door by a `manage_metadata`
 * holder (ADR-0131 D3), which no `adminScope` reaches.
 */
export const FieldOpsDelegatePermissionSet = definePermissionSet({
  name: 'showcase_field_ops_delegate',
  label: 'Field Ops Delegate Admin',
  objects: {
    sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
    sys_business_unit: { allowRead: true },
    sys_business_unit_member: { allowRead: true },
    sys_user: { allowRead: true },
  },
  adminScope: {
    businessUnit: 'Field Operations',
    includeSubtree: true,
    manageAssignments: true,
    assignablePermissionSets: ['showcase_contributor', 'showcase_manager'],
  },
});

// ── Locking a field this app adds to Users ─────────────────────────────────
/**
 * Two sets lock `sys_user.showcase_employee_number`, the field
 * src/data/extensions/user.extension.ts adds. Neither grants an object: each
 * only says who may edit the one field.
 *
 * This half withholds the edit. It is `isDefault: true`, so it is suggested for
 * everyone and does nothing until an administrator accepts it (Setup → Access &
 * Sharing → Positions → Everyone). Until then a person can edit the number on
 * their own row. It is declared after `showcase_member_default` on purpose: the
 * first default set of the served app is in force from the first start, with no
 * acceptance.
 */
export const EmployeeNumberLockPermissionSet = definePermissionSet({
  name: 'showcase_employee_number_lock',
  label: 'Employee Number (Read Only)',
  isDefault: true,
  objects: {},
  fields: {
    'sys_user.showcase_employee_number': { readable: true, editable: false },
  },
});

/**
 * This half keeps the edit. Everyone holds the accepted lock, administrators
 * included, and field permissions merge most permissively, so whoever maintains
 * the number must hold a set that says `editable: true`. The
 * `showcase_people_admin` position (positions.ts) hands this one out. It opens
 * no other person's row: that stays with the platform administrators.
 */
export const PeopleAdminPermissionSet = definePermissionSet({
  name: 'showcase_people_admin',
  label: 'People Administrator',
  objects: {},
  fields: {
    'sys_user.showcase_employee_number': { readable: true, editable: true },
  },
});

export const allPermissionSets = [
  ContributorPermissionSet,
  ManagerPermissionSet,
  ExecutivePermissionSet,
  AuditorPermissionSet,
  OpsPermissionSet,
  MemberDefaultPermissionSet,
  GuestPortalPermissionSet,
  FieldOpsDelegatePermissionSet,
  ClientLiaisonPermissionSet,
  EmployeeNumberLockPermissionSet,
  PeopleAdminPermissionSet,
];
