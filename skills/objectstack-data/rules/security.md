# Security & Access Control

## Object-level permissions (RBAC)

<!-- os:check -->
```ts
import { definePermissionSet } from '@objectstack/spec';

export const salesUser = definePermissionSet({
  name: 'crm_sales_user',
  objects: {
    account: { allowRead: true, allowCreate: true, allowEdit: true }, // edits accounts it owns
    lead: { allowRead: true, allowEdit: true, readScope: 'org', writeScope: 'org' }, // edits leads others own
    contact: { allowRead: true, allowExport: true },
  },
});

// defineStack({ permissions: [salesUser], ... })
```

- `permissionSets:` is refused at load (`Unrecognized key(s) on this stack definition`, naming the key).
- **Three axes.** Object permission: `allowCreate` / `allowRead` /
  `allowEdit` / `allowDelete` (plus `allowTransfer`, ownership change) open the
  object. Record scope: `viewAllRecords` (reads only) / `modifyAllRecords` bypass
  sharing; from v19 they open no field (use
  `viewAllFields`). Fields: § Field visibility.
- **Whose rows.** On `private` / `public_read`, `allowEdit` alone edits only the caller's
  rows. A position the description gives work on others' rows
  (organization-wide) takes `writeScope: 'org'` beside it, with `readScope: 'org'` on
  `private`: ⛔ never one kept to its own or its team's rows. A `controlled_by_parent`
  detail follows its master's row: scopes go on the master; verbs stay its own.
- `allowDelete` removes only the caller's rows, `public_read_write` included: ⚠️ not a
  creator no longer owning it; no `edit` share widens it. `writeScope: 'org'` beside
  it (with `readScope` as above) or `modifyAllRecords` (alone reaches ownerless rows) does.
  No owner field: only the creator (`owner_only_deletes`). An authored `delete` policy
  widens either:
  `{ name: 'hr_deletes', object: 'leave_request', operation: 'delete', using: "status != 'approved'" }`.
  A `cascade` child needs its own `allowDelete` and row rule; a `controlled_by_parent`
  detail, however deleted, by default edit on its master row.
- **`isDefault: true` = the `everyone` baseline (ADR-0090 D5).** A published package
  declares **exactly one**, anchor-safe: `describeAnchorForbiddenBits(set, 'everyone')`
  (`@objectstack/spec/security`) returns `null`, else lint
  (`security-anchor-high-privilege`) and the binding refuse it. With none, invited
  members get nothing until an admin assigns each; no gate counts them. Its
  `systemPermissions` may name only app capabilities declared under `capabilities:`.
- ⛔ No app set grants `sys_business_unit`: internal members read their
  organization's business units by default, read only.
- **Export** is hidden without `allowExport` beside `allowRead`: no built-in set
  grants it, admins included. Grant it in a set a position names, ⛔ never the
  `isDefault` one.
- `tabPermissions` hides an app, never gates it: objectstack-ui → Who sees or opens an app.

## Assigning a permission set to a user

A declared set grants nobody: an assignment is data, a
`sys_user_permission_set` row with `user_id`, `permission_set` (the set's
machine `name`), a future `valid_until`, a `reason`, optional `valid_from`
(half-open window) and `organization_id` (`null` = every org context). The gate
stamps `granted_by` on insert: never author it.

⚠️ **Never a record id**: a `permission_set` the security catalog does not hold
is refused `400 VALIDATION_FAILED` (`reference_not_found`); none at all, `required`.
So is a missing `valid_until` or `reason`, except in a seed or a new account's
starting set.
One grant per `(user_id, permission_set, permission_set_package, organization_id)`; a guard
index (none on `driver-memory`) holds grants with no package to one per user, set and
organization. Name `permission_set_package` when two packages hold the name, or
it is refused `409 RESOURCE_CONFLICT`, naming each holder.

Only a tenant admin, or a delegated `adminScope` with `manageAssignments`
for that set and user, may grant; CRUD bits on the table do not.

**Grant looks inert?** Check in order: the set switched off; the window
passed; `organization_id` mismatch; then explain (step 3 below).

## Built from a description? Check every position's writes

Refused writes: the commonest build miss. After writing the sets:

1. List each position's writes from the description: object, verb,
   **whose rows** (above).
2. Find each in a set it names, or the `isDefault` one:
   `allowCreate` / `allowEdit` / `allowDelete` beside `allowRead`. Missing ⇒ add it,
   unless only a `runAs: 'system'` flow makes that write.
3. Once published, ask per position holder and verb
   `GET /api/v1/security/explain?object=&operation=&userId=` (`create`, `update`,
   `delete`): it answers from the enforcing code path; `allowed: false` names the
   layer that `denies`. That is the object: for `update` / `delete` add `&recordId=` of
   another user's row and read `record.visible` (sharing, scopes). Explaining
   another user takes `manage_users`, administering one of their organizations, or a
   delegated `adminScope` covering them.

## Row-Level Security (RLS)

RLS is **enforced** as `rowLevelSecurity` policies on a **permission set**, *not* a
CEL predicate on the object. `using` admits rows: what a `select` policy lets the
caller read, and the existing rows an `update`/`delete` policy lets it change
or remove; on a read the applicable `using` OR-combine, then AND into the query.
`check` is judged on every row an `insert`/`update` writes (array inserts and
`multi: true` included; one failing row refuses the write), chosen per
operation: when any applicable policy declares `check`, only those decide
(OR-combined); else each applicable `using` stands in. A non-blank `check` on a
`select`/`delete` policy is refused. Default deny, among the policies that
apply: a row none admits is denied, an unevaluable policy fails closed; when
none applies they restrict nothing: an
`update`/`delete` with no write-class `using` is bounded by the caller's
`select` policies. But an `update`/`delete` policy only adds rows to those the
caller could write without it (on a `controlled_by_parent` detail it bounds
every row): on `update` the owner, `writeScope` depth, an `edit` share, the
record's queue and, on `public_read_write`, every internal member, with no
`using` stand-in. On `delete`, and on `update` of a `private`/`public_read`
object, `modifyAllRecords` adds no row beside the policy: its holder keeps rows
they own or created, and on `update` an `edit` share or the queue admits them
as any member, with no stand-in. Rows they own get none. Transferring a row
they own, whoever created it, needs no `allowTransfer`; one only a share or the
queue gives them does. Their other updates still get the stand-in: the stored
row must match a `using` or be one they own or created. To restrict edit,
tighten `sharingModel` or declare `check`.

<!-- os:check -->
```ts
import { definePermissionSet } from '@objectstack/spec';

definePermissionSet({ name: 'crm_own_rows', objects: {}, rowLevelSecurity: [
  {
    name: 'own_records',
    object: 'account', // REQUIRED per policy
    operation: 'all', // singular: select|insert|update|delete|all
    using: 'owner_id == current_user.id',
    check: 'owner_id == current_user.id',
  },
  {
    name: 'own_tasks', // task.assignee: { type: 'user', defaultValue: 'current_user' }
    object: 'task',
    operation: 'insert',
    check: 'assignee == current_user.id',
  },
] });
```

A `check` over a field the request omits refuses a plain create ("add a task"
answers 403). Give that field a default the check admits:
`defaultValue: 'current_user'` fills an omitted `user` field before `check` is
judged, so `own_tasks` admits a create naming no assignee.

Predicates are canonical CEL (ADR-0058): `field == current_user.<prop>`,
`field == 'literal'`, `field in current_user.<array>`, comparisons (`>`/`<`/`>=`/`<=`),
`&&`/`||`/`!`, and `== null` checks all lower to a pushdown filter. No cross-object
traversal or subqueries: a compile error (ADR-0055), never dropped.

| Placeholder | Resolves to |
|:-|:-|
| `current_user.id` | caller's user id (ownership) |
| `current_user.email` | caller's email (ADR-0056) |
| `current_user.organization_id` | caller's tenant |
| `current_user.org_user_ids` | same-org user ids |
| `current_user.positions` | caller's positions (ADR-0090 D3) |
| `current_user.queues` | ownership queues the caller sits in (ADR-0142 D3) |
| `current_user.KEY` | set an object's `membershipKeys.KEY` declares |

- ⚠️ A `select` policy only narrows the rows `sharingModel` gives: on
  `private`, a caller's own and shared rows. For others' rows choose
  `public_read` / `public_read_write` and narrow it, or widen `private` by
  `readScope` or a sharing rule. ⛔ Never a literal person id (`rep == 'e03'`):
  scope by `current_user.*`.

## Membership keys — a `current_user.KEY` set the roster object declares

<!-- os:check -->
```ts
import { ObjectSchema } from '@objectstack/spec/data';

// one row per (portal user, account)
export const AccountMember = ObjectSchema.create({
  name: 'account_member',
  sharingModel: 'private',
  fields: {
    user:    { type: 'user', required: true },
    account: { type: 'lookup', reference: 'account', required: true },
    active:  { type: 'boolean', defaultValue: true },
  },
  membershipKeys: {
    portal_account_ids: { userField: 'user', valueField: 'account', filter: 'active == true' },
  },
});
```

A policy tests the set:
`{ name: 'portal_orders', object: 'order', operation: 'select', using: 'account in current_user.portal_account_ids' }`.
The person is a record: roster `employee` declares
`my_employee_ids: { userField: 'user', valueField: 'id' }`, tested by
`{ name: 'own_leave', object: 'leave_request', operation: 'select', using: 'employee in current_user.my_employee_ids' }`.

- `userField`: the roster's user column (`user`, or a lookup to `sys_user`);
  `valueField`: the reference column whose values form the set, or `id`
  (`membership-key-value-field-invalid`; never the same column);
  `filter`: optional canonical CEL over the roster's own
  columns, no `current_user.*`.
- With `id` the set is the ids of the caller's own roster rows; it grants
  nothing alone. Tested against a column not referencing the roster, or another
  object's `id`, it is refused (`rls-predicate-membership-key-target`).
- One name per stack: a key on two objects, a kernel name (a fixed
  placeholder above, `accessible_org_ids`) and a key on an object extension are refused.
- Read once per request as a system read in the caller's organization, at
  most 1,000 values; more, a failed read or a
  `filter` that does not compile matches no rows. Whoever writes roster
  rows grants the key.
- **Choose by what the rows are keyed on:** the user → owner scoping; a
  position → `positions` on the policy; a named record (the caller's own
  roster row too) → a membership key;
  a parent's owner, parent optional → an optional master (relationships.md);
  one record, once → a sharing rule or a manual share; a team's records → a
  sharing rule whose `sharedWith: { type: 'queue', value: '<queue name>' }`
  reaches an ownership queue's members (§ Ownership queues).
- A package's rule reads `value` as its package's queue, else the one
  holder in its declared `dependencies` closure plus `sys`, else (none
  declares it) an org's `sys_queue` row. Else it grants no one new, warned
  `RESOURCE_CONFLICT`: `outside-closure` (only a non-dependency
  or an environment item holds `support`),
  `ambiguous-in-closure` (two dependencies do), `ambiguous-in-environment`
  (the one it reaches and a non-dependency do).

## Positions grant only what they name; portal users are `external`

- A position distributes only the sets its `permissionSets` names
  (ADR-0131 D3/D4): `{ name: 'crm_sales_rep', label: 'Sales Rep', permissionSets:
  ['crm_sales_user'] }`. A set that merely shares the position's name is reported,
  never granted; a name matching no set confers nothing.
- A package's position reads each name as its package's set, else the one holder
  in its declared `dependencies` closure plus `sys`; else it is refused. It
  still loads; the boot's catalog reference report logs each refusal with every
  candidate, and the position grants nothing through that name (its other sets
  still do). The two closure refusals are as for a queue above
  (the environment: a set authored in Setup; a second package shipping a name
  is refused at install). Fix: declare the dependency. Stored grants,
  environment-authored positions, admin overlays of a package position and the
  `everyone`/`guest` anchors resolve environment-wide.
- A portal or partner user is an organization member on the `external`
  membership tier (one per member:
  https://objectstack.ai/docs/permissions/authentication#membership-tiers-are-a-closed-list).
  The `everyone` baseline does not reach it, it sees no
  member directory and holds no business unit, and every org-wide default is
  owner-only for it; other rows take one of the grants above.
- A record without an owner (`ownership` other than `'user'`, or a `synced`
  object) is open to it only by a row rule in a set it holds; record shares do
  not apply there. A whole catalogue, for reading: `{ name: 'portal_products',
  object: 'crm_product', operation: 'select', using: '1 == 1' }`.

## Field visibility and `viewAllFields`

Fields are visible by default: a field no set names follows the object grant;
across sets the most permissive wins. Write only exceptions:

- **Position-dependent:** `fields` rows in the sets that differ. Hiding one field keeps the
  object's `allowRead` and adds `'department.budget': { readable: false }`; ⛔ leaving the
  object out of the set hides every department.
- **High-sensitivity** (salary, ID numbers): `requiredPermissions` on the
  field (§ Sensitive fields).

"Reads every field" is `viewAllFields: true`
(`crm_account: { allowRead: true, viewAllFields: true }`), for admin-like sets:

- A read vote on every field, later ones included; never an edit vote.
- The set's own `readable: false` row beats it.
- It grants no object access and no record. On `'*'` it also votes on the
  fields of private-posture objects, which a plain `'*'` does not grant.
- Metadata only: Studio's matrix keeps the key, has no control for it.

## Field permissions — a row-conditioned edit lock (`when`)

A set's `fields` entry (`'OBJECT.FIELD': { readable, editable }`) may carry
`when`, a row condition in the same canonical CEL as `rowLevelSecurity[].using`.
**Choose by who loses the edit, one mechanism per need, never both:**

- Locked for **everyone** at that stage → a [validation rule](./validation.md)
  on the object.
- Locked for **some permission sets** only → `when` on the field entries of
  each set that loses the edit; the other sets keep their grant. Finance, whose
  legal terms lock after approval:
  `'clm_contract.governing_law': { readable: true, editable: false, when: "status in ['approved', 'signing', 'active']" }`

- **Edit vote only.** Reads are row-blind; `readable: false` beside `when` is
  refused at parse time.
- **Same object.** Fields of the entry's object vs a literal or `current_user.*`;
  no relation reach (refused at `os validate` / publish).
- **Pre-image.** An update is judged on the stored row, so a write cannot unlock
  itself by moving `status` back; an insert on the row as sent.
- Docs: https://objectstack.ai/docs/permissions/field-level-security#row-conditioned-edit-locks-when

## Sensitive fields — `secret` type + `requiredPermissions`

**`type: 'secret'` (ADR-0100): query a credential only for presence.** A
`secret` / `password` column is never a filter, sort, group-by or import `matchFields` key (`400 INVALID_FIELD`;
an import row naming it fails). Search never scans it: keep it out of
`searchableFields`. For `api_key: { type: 'secret', label: 'API Key' }`:
`where: { api_key: { $null: false } }` (ObjectQL, hook `query.filter`) or
`filter: [{ field: 'api_key', operator: 'is_not_null' }]` (list view); also
`null`, `$exists`, `$empty` / `is_not_empty`.

**High-sensitivity fields: `requiredPermissions` (ADR-0066 D3).** The field
is stripped on read and denied on write unless the caller holds ALL listed
capabilities (a set's `systemPermissions`): strictest-wins over every field
row and `viewAllFields`. With `maskingRule`, a caller
without them reads the partial value:
`id_number: { type: 'text', requiredPermissions: ['hr.view_identity'], maskingRule: 'id_card' }`.

## Multi-tenancy

Organization count is a deployment posture fact, never object metadata.
`single` (default) = one logical tenant: the bootstrapped Default Organization
only, a second refused (`403`); sub-units are business units. Tenants as
`sys_organization` rows need a walled posture (`isolated`; open core,
ADR-0132): ⛔ never `single` + your own RLS. See ADR-0093,
https://objectstack.ai/docs/deployment/tenancy-modes.

Within a posture, `tenancy` on the object is the row-level knob (stamped on
write, enforced on read); strict, two keys: `tenancy: { enabled: true }`,
and `tenantField`, which has no default: omit it ⇒ `organization_id`.

## Platform-global / admin-only objects (visibility posture)

Some system objects are env-global: platform admin sees all, members
none:

- Reads of a tenant object pass the Layer 0 tenant wall (ADR-0095 D1):
  `organization_id == <caller's organization>`, AND-composed ahead of all
  business RLS. A row with null or absent `organization_id`
  is denied.
  Under `single` the wall is inert.
- The `viewAllRecords` superuser bit
  short-circuits business RLS only, on objects whose posture allows it
  (`access.default: 'private'`, `tenancy: { enabled: false }`, or a
  better-auth-managed identity table), and never crosses the Layer 0 wall;
  that takes a true platform admin: the superuser bit and a
  platform-exclusive capability (`manage_metadata`, `manage_platform_settings`,
  `studio.access`, `manage_users`) on one of those postures.

**Recipe:** `tenancy: { enabled: false }` beside
`requiredPermissions: ['manage_platform_settings']` (capability AND-gate → members get 403).

> ⚠️ **Both keys are load-bearing.** `tenancy: { enabled:
> false }` alone switches the wall off for every caller, so any set with a
> wildcard (`'*'`) read grant (the shipped `viewer_readonly`; not
> `member_default`, which is explicit-allow) reads every row env-wide. `requiredPermissions` alone leaves a
> tenant object whose untagged rows the wall denies to everyone. Posture model: ADR-0066.

## An installed app's access is adjusted in Setup, in place

An administrator changes three things an installed app ships, below,
without copying them. Each is stored as a difference in the app's `.custom` pair;
upgrades keep reaching the rest. Explain a stored one when asked; ⛔ never
save, draft, delete or package one (the metadata requests and the pair's
install refuse, naming Setup), never clone a set or copy a position or object
instead. Each is changed on its Setup → Access & Sharing page, or by that
page's request under `/api/v1/security`:

- **Default visibility** (Access Overview; `sharingModel` on the pair's
  `object_extension`): `PUT object-default-visibility/OBJECT` `{ sharingModel }`,
  `null` restoring the app's.
- **A set's cells** (Permission Sets → Adjust; `permission_extension`):
  `PUT permission-sets/NAME/adjustment` `{ permissionSet }`, its `objects`,
  `fields`, `systemPermissions` and `tabPermissions` whole. Row rules are not
  adjusted: clone for those.
- **A position's sets** (Positions; `position_extension`):
  `PUT positions/NAME/adjustment` `{ addSets: [{ name }], removeSets: [name] }`,
  the whole difference each time: read the stored one first and resend what
  stays. Both empty restores the app's.

First show who gains or loses: `POST access-impact` with one of
`{ positionExtension: { extend, addSets, removeSets } }`,
`{ permissionSet: { name, content } }`, `{ sharingModel: { object, sharingModel } }`
writes nothing, like `?dryRun=true` on the set's request. A set giving its
holders more, or a default visibility wider than the app's, needs
`confirmWidening: true` (the latter a `changeNote` too): ⛔ send it only once
the person has confirmed.

## Renaming or removing a shipped access item

Administrators act on a package's access items by name (switching a
permission set, position or sharing rule off, cloning a set, naming its objects,
fields and capabilities in their own sets), and an upgrade can undo them:
a **rename** stops the old switch-off matching and the item arrives switched
**on**; a **removed** object, field or capability leaves a clone or own set
naming nothing; a **field deny added** to a shipped set is missing from every
clone. Keep shipped names stable; else the release notes say
what changed and what an administrator re-checks.

**Renaming a position:** declare `renamedFrom: ['old_name']` on it,
never delete and re-add (holders lose its sets). At boot its
holders (`sys_user_position`) move to the new name in every organization,
idempotently. Only holders: no other reference to the old name is rewritten,
Setup-authored ones included. Re-point your own source naming the old one: a
`type: 'position'` sharing recipient, queue member or approver, a policy's
`positions`, a `current_user.positions` predicate. The boot log lists stored
references by table for an admin. Not carried (warned): an old name still a position anywhere,
claimed twice, recorded under another owner (a package or the environment),
switched off, or a disabled claimant.

## Access depth — `readScope` / `writeScope`

Beyond `SKILL.md` § Access depth: a scope widens the owner match
(ADR-0057 D1), resolved at request time into an `owner_id IN (…)` set,
AND-injected like RLS. Open-core boundary ADR-0016: the plugin goes in
`plugins[]`, and `defineStack` errors unless the stack declares
`requires: ['hierarchy-security']`. The CLI only advises on a
missing or unwired plugin: `os validate` warns, `os verify --json` lists it in
`capabilities`.

A depth is read **post by post**. A post is one position held in one business
unit (`business_unit_id` on the `sys_user_position` row), or held without one;
a direct permission set grant and the `everyone` baseline are posts without a
unit. What the posts bring adds up.

- `unit` / `unit_and_below` apply in the post's own unit; a post without a unit
  applies in every unit the person belongs to.
- A `writeScope` counts only where the post's own sets, a direct grant or
  `everyone` also grant a write on the object, never another position's. A
  `readScope` has no such condition.
- `org`, `viewAllRecords` and `modifyAllRecords` ignore the unit.

One person holds a position once. To give its depth where it is needed: set the
unit on the assignment, anchor it at a common parent unit (`unit_and_below`), or
assign a second position in the other unit.

## Ownership queues — park a record for a team to claim

Every `ownership: 'user'` object carries a platform-injected `queue` column
beside `owner_id` (an object declaring its own `queue` field is refused). A
record sits in a queue when `owner_id` is empty and `queue` names it: its
members read and edit it (rows widen, verbs never: no delete). Declare
the queue on the stack: its declared members are positions only; an
organization adds users and teams through `sys_queue_member` rows:

<!-- os:check -->
```ts
import { defineQueue } from '@objectstack/spec/security';

export const supportIntake = defineQueue({
  name: 'crm_support_intake', // the name the `queue` column, rules and approvers use
  label: 'Support Intake',
  members: [{ type: 'position', value: 'crm_service_agent' }],
});
// defineStack({ queues: [supportIntake], assignmentRules }): an entry's assignTo: { type: 'queue', value } and no strategy parks rows (objectstack-automation)
```

**Claim** is an ordinary by-id update, `{ owner_id: <your id> }`, open to a
member while unowned. One claimant wins; a loser gets `409
CONCURRENT_UPDATE`, `404` or `403` by timing, each meaning reload.
**Release**: the owner writes `owner_id: null` and it sits in its home queue
again. **Move**: writing another `queue`, or an owner once set, is a transfer
(`allowTransfer` or `modifyAllRecords`; last writer wins). ⛔ Never a per-record `assigned_to`
picklist, a round-robin counter field, or a hook that picks an owner.
