# Relationship Patterns

- [Relationship Types](#relationship-types)
- [Patterns](#patterns) — [master_detail](#one-to-many-master_detail) · [Junction Object](#many-to-many-junction-object) · [tree](#hierarchical-tree-self-reference)
- [Delete Behaviors](#delete-behaviors) · [Roll-up Summaries](#roll-up-summaries)
- [Inline Editing (Master-Detail Entry)](#inline-editing-master-detail-entry) · [Detail-page related lists](#detail-page-related-lists-the-read-side-mirror)
- [Incorrect vs Correct](#incorrect-vs-correct)

## Relationship Types

| Type | Lifecycle | Required | Sharing | Roll-ups | Use Case |
|:-----|:----------|:---------|:--------|:---------|:---------|
| `lookup` | Independent | Optional by default | Independent | Via `summary` | "Related to" |
| `master_detail` | Coupled | Forced only under `controlled_by_parent`, unless the optional master (below); else lint-warned | Inherits parent; read-on-master opt-ins (below) | Via `summary` | "Owned by" |
| `tree` | Self-reference | Optional — and so is `reference`, which when written must name this object itself; any other object is refused at parse, not lint-warned | N/A | Not available | Hierarchical |

## Patterns

### One-to-Many: master_detail

```typescript
export const InvoiceLineItem = ObjectSchema.create({
  name: 'invoice_line_item',
  sharingModel: 'controlled_by_parent',
  fields: {
    invoice_id: { type: 'master_detail', reference: 'invoice', deleteBehavior: 'cascade', required: true },
    amount: { type: 'currency', required: true },
  }
});
```

#### Writes under `controlled_by_parent` — two opt-ins

A `controlled_by_parent` detail row naming a master inherits its access: reads are scoped
to accessible masters and, by default, **every write needs edit on the master**.
An opt-in on the detail asks *read* on it instead:

```typescript
sharingModel: 'controlled_by_parent',
sharing: { controlledByParent: { writeRequiresMasterRead: true } },  // or ownerMayEdit
```

- `ownerMayEdit: true` widens only the row owner's (`owner_id`) by-id update; every
  other write, on-behalf-of included, still needs master edit.
- `writeRequiresMasterRead: true`: whoever reads the master inserts, updates and
  deletes the detail under its own object permissions, RLS and FLS (re-points and
  each opted-in chain hop too; on-behalf-of, both users must read the master). A
  predicate (`multi: true`) update or delete writes the rows a by-id write of each would,
  all matched rows or none. The ownership floor (rows you created) still binds, for both
  users, on-behalf-of updates and deletes. Refused beside `ownerMayEdit: true`, which it
  covers. Lint `security-controlled-by-parent-owner-policy-without-opt-in` is silent here.

The detail's own row policies AND in under both. Each is refused at parse under any
other `sharingModel` and one level up (`sharing.KEY`).

#### Optional master

"A rep sees the contacts of the accounts they own; a contact need not have an
account": the detail's **only** `master_detail` declared `required: false`, never
an owner field copied by hooks:

```typescript
account: { type: 'master_detail', reference: 'account', required: false },
```

A row with no master is its owner's: the owner or View All on the
detail reads it, the owner or Modify All writes it (no owner: View All / Modify
All only). An insert naming no master is admitted. Setting a master asks edit
on it, emptying one edit on the stored master (both even under `ownerMayEdit`;
read for both under `writeRequiresMasterRead`). A
chain hop with no master ends there under the same rule. Refused beside a
second `master_detail` or as `readonly`/`system`; `ObjectSchema.create()` reads
an omitted `required` as `true`.

**Import resolves a detail's name within its master** when the row sets that
master (one reference column to it) or the lookup's `dependsOn` sibling: a tie
there is `reference_ambiguous`, another master's detail `reference_out_of_scope`
(`scope: [{ field, value }]` names the scoping columns). A name no record
has, or a scoping field the caller cannot read or the engine cannot filter by
(such as a formula), is `reference_not_found`.

### Many-to-Many: Junction Object

```typescript
export const ProjectAssignment = ObjectSchema.create({
  name: 'project_assignment',
  sharingModel: 'public_read_write',
  fields: {
    project_id: { type: 'lookup', reference: 'project', required: true },
    employee_id: { type: 'lookup', reference: 'employee', required: true },
    assigned_by: { type: 'user' },
    capacity: { type: 'number' },
  },
  indexes: [
    { fields: ['project_id', 'employee_id'], unique: 'organization' },
  ],
});
```

### Hierarchical: tree (Self-Reference)

```typescript
export const Category = ObjectSchema.create({
  name: 'category',
  sharingModel: 'public_read',
  fields: {
    name: { type: 'text', required: true },
    parent_category: { type: 'tree', reference: 'category' },
  }
});
```

## Delete Behaviors

Configure `deleteBehavior` on `master_detail` — `cascade` or `restrict` **only**;
an authored `set_null` is refused at publish.

| Behavior | Effect | Use Case |
|:---------|:-------|:---------|
| `cascade` | Delete all child records | Invoice → Line Items |
| `restrict` | Prevent parent deletion if children exist | Department → Employees |

The walk also reads `lookup` and `tree` (`set_null` by default — the field is
cleared; a `multiple` field loses only that member — or an authored `cascade` /
`restrict`), and a `user` field only when it declares a value: deleting the user
then cascades, clears or refuses exactly as a `lookup` does; undeclared, the
field keeps the deleted user's id. `restrict`, and `set_null` on a `required`
field (a `multiple` one only when the removal would empty it), refuse the delete
with `409 DELETE_RESTRICTED`.

**Change Owner:** `transferBehavior: 'cascade'` (default `'none'`) on a child's `lookup` /
`master_detail` has the parent's Change Owner dialog offer to move the child rows its
previous owner owns too; declare it where children follow the parent's owner. Parse
refuses the key on other types, and `cascade` on a `sys_*` reference, `multiple: true`,
or a child not offering Change Owner itself (a `controlled_by_parent` detail).
`os validate` and lint also refuse a `cascade` the dialog never offers: on such a child
through `objectExtensions[].fields`, to a parent in the stack that does not offer Change
Owner, or on a child whose `enable` does not serve `update`.

## Roll-up Summaries

A parent `summary` field aggregates a child collection. The engine recomputes it
**server-side** on every child insert/update/delete, in the write's
transaction.

```json
{
  "type": "summary",
  "summaryOperations": { "object": "invoice_line", "field": "amount", "function": "sum" }
}
```

`object` is the child object, `field` its field (ignored for
`count`), `function` one of `count` / `sum` / `min` / `max` / `avg`. Optional:
`filter` (below) and `relationshipField` (omitted: the child's `lookup` /
`master_detail` referencing this parent). Refused at publish when omitted and the
child has neither, or naming no child field
(`rollup/child-without-parent-reference`).

Empty collections roll up to `0` for `count`/`sum`, `null` for `min`/`max`/`avg`.

**Pick the function from the request's own words, and put every qualifier in
`filter`.** "how many" / "number of" → `count`; "total" / "sum" → `sum`;
"average" → `avg`. A qualified roll-up — "completed task count", "open ticket
count", any "done / pending / overdue / STATE" count or sum — carries that
condition in `filter` (a query `where` FilterCondition, ANDed with the
parent-FK match). Dropped, the field counts EVERY child and shows a plausible
wrong total that no check on the parent can see. This
is also how one child feeds several totals: completed / in-progress / overdue
task counts are three `summary` fields over the same child, differing only in
`filter`. A select's value in `filter` is its option `value`, never its label;
operator and compound forms work
(`filter: { status: { $in: ['received', 'partial'] } }`). A **rate** (occupancy,
completion rate = a child count ÷ a capacity) is a `formula` over a working
`summary` — author the summary first; the rate computes only once it does.

**The recompute runs only on a child write.** A `summary` declared after its
parent rows exist reads `NULL` on every existing parent until a child of it is
written. The backfill is `os migrate summary-nulls --apply`
(`--recompute-undefined-on-empty OBJECT.FIELD` for a `min` / `max` / `avg`
declared late) — never an edit to a child. Declare the summary with the object
where you can; declared late, run the migration before you call the number ready.

**Never finish with `security-rollup-source-unreadable` standing.** The total
covers every child row and answers only to the parent field's own access, so
`os build` warns for each permission set that reads the summary but not the
child object, the aggregated field, or a field `filter` tests. Decide per set
from the request: it sees the children → grant the read; the total but not the
children → keep the column readable and add `rollupSourceUnreadableReason` to
the set's entry for it (the warning becomes a note quoting the reason; refused
blank or beside `readable: false`); neither → mask the summary on that set.
Never add the reason to silence a total the request withholds: mask it.

A permission set (in TypeScript, the argument of `definePermissionSet(...)`)
with no `task` read — warned; `task_count` masked — resolved; `hours_total`,
which clients are meant to see, acknowledged — a note:

```json
{
  "name": "client_viewer",
  "objects": { "project": { "allowRead": true } },
  "fields": {
    "project.task_count": { "readable": false },
    "project.hours_total": { "readable": true, "rollupSourceUnreadableReason": "Clients see progress totals, not tasks" }
  }
}
```

## Inline Editing (Master-Detail Entry)

Where a child's table sits is the parent's layout, never a key on the child's field.
The parent's standard create/edit form enters a `master_detail` child's rows where **a
field group of the parent names that child** (`relatedList`): the group draws
the child's table at its place in the record's details and in the
entry form (below the form's fields when its sections name no field group),
and parent + children save in **one atomic transaction**. A parent or child
declaring `enable.apiMethods` must list `'bulk'`, or that save is refused `405 OBJECT_API_METHOD_NOT_ALLOWED`.

```typescript
// PARENT `invoice`: the group holds no fields; its `label` heads the grid
fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', initialRows: 1 }],
fieldTabs: [{ key: 'lines', groups: ['lines'] }],  // when asked
```

- `initialRows` (a whole number, when asked; grid only): the New form alone opens
  with that many blank lines on child defaults; untouched ones are not saved.
- The table keeps its tab unless `relatedLists` omits it or a field tab names
  the group and draws it there, so the record page keeps details | tabs.

Name only true line items (invoice lines, order items), and only when asked;
leave associations (comments, attachments) as tabs.

The rendering side: objectstack-ui → Master-Detail Forms, Record Page.

#### The placed table's keys

```typescript
// on the `lines` group; each optional
inlineEdit: 'form',  // rows open the child's FULL form; omitted: 'grid'
formColumns: [{ name: 'product' }, { name: 'quantity' }],  // entry columns
tableColumns: ['product', 'amount'],  // read columns, by name
amountField: 'amount',  // the column the form totals, never derived
```

The child's field takes none (`inlineEdit`, `inlineColumns`, `inlineAmountField`,
`inlineTitle`, `relatedListTitle`: refused, 19.1); `os migrate meta --from 18`
moves them to the parent (stored rows: `--stored --apply`).

**Modeling a `'grid'` line item for the full editor:**

```typescript
// PARENT `invoice`
tax_rate: Field.number({ label: 'Tax Rate (%)' }),  // → live Subtotal/Tax/Total stack
total: Field.summary({ summaryOperations: {
  object: 'invoice_line', field: 'amount', function: 'sum' } }),
// CHILD `invoice_line`
invoice:  Field.masterDetail('invoice'),
position: Field.number({ defaultValue: 0 }),
product:  Field.lookup('product', { required: true }),
description: Field.text(),
quantity: Field.number({ required: true, defaultValue: 1 }),
unit_price: Field.currency(),
amount:   Field.currency({ expression: 'record.quantity * record.unit_price' }),
```

- **Computed column** — a *stored* `currency`/`number` field with an `expression`
  renders read-only and recomputes live in the grid, then persists. Keep it
  stored (NOT a `formula` field) so the parent `summary` can roll it up; the
  engine computes it from the row the write stores, so a client-sent value
  never stands. It reads only that row: a related record's value
  (`record.product.unit_price`) keeps what it held at this row's last write
  (warning `stored-expression-cross-record-input`), so it stays a `formula`
  (read time, not totallable) or a snapshot a flow on the related object
  writes; repair a field left stored with `os migrate stored-expressions
  --object OBJECT --field FIELD --changed --apply`. The clock (`now()`,
  `today()`, `daysFromNow()`, `daysAgo()`), the acting user, `can()` and
  `hasCapability()` are fixed at the write (warning
  `stored-expression-volatile-input`): a `formula` keeps them current (the
  clock: a scheduled flow too).
- **Catalog auto-fill** — a `lookup` line field + sibling columns whose names
  match fields on the referenced record (e.g. `unit_price`, `description`) →
  picking a record fills those cells (a `currency` amount only in the same
  currency: field-types.md → `lookupAutofill`).
- **Sort field** — a numeric `position` / `sort_order` / `sequence` field is
  auto-detected, hidden from the grid, and stamped on drag-reorder.

### Detail-page related lists (the read-side mirror)

On the parent's record page every child relationship is a **related list**,
**by default** a tab with its count, a `master_detail` child too:

```typescript
// PARENT `project`
relatedLists: [{ list: 'task', label: 'Tasks' }, '*'],
// CHILD FKs (`false`: never listed)
project: {
  type: 'master_detail',
  reference: 'project',
  relatedListColumns: ['title', 'status', 'priority', 'due_date'],
},
audit_ref: { type: 'master_detail', reference: 'invoice', relatedList: false },
```

- A tab's **Add** (pick existing records, where offered) and bulk delete are
  `/api/v1/batch` writes, as the inline save above: a child declaring
  `enable.apiMethods` without `'bulk'` gets neither on the tab (row delete
  stays).
- The parent's `relatedLists` is the tab list (objectstack-ui Record Page): declared,
  only the named lists show, in order, built-ins by name
  (`sys_attachment`, `sys_approval_request`, `sys_activity`); a bare `'*'`, once,
  is every list no entry names, as if undeclared. An entry is the child,
  `object.field` or `{ list, label, columns }`; its `label` (none: the child's plural
  label, and no key) translates at `objects.{parent}._relatedLists.{list}.label`. A `.custom`
  arrangement re-stating the entry with no `label`, or hiding it, leaves none (a
  bare child's name, labelled or not, covers each of its `child.field` lists too) and
  `os validate` refuses the key: drop it, or re-state the entry, shown, with the
  owner's `label`, or the arrangement's own, translated at that key in the `.custom`
  package's bundle. A child in the stack with no inbound FK or pointer
  is refused everywhere; one that exists nowhere is refused by `os validate` /
  `os build` (bar a platform or sibling-artifact name) and by a metadata
  write naming no package (one into a package is stored, placing nothing).
- A child's **record pointer** (a `text` field declaring `referenceVia`: `record_id` on
  `sys_task` / `sys_note`) is an inbound relationship of every object, listed only where
  `relatedLists` names the child (`'sys_task'`) or its `child.field`, never by default: its
  rows pointing at this record, in its own columns and default sort; New prefills the
  pointer. A child with an FK to the parent too: the bare name is its FK lists, the
  pointer `child.field`. No field group places one (never a body table;
  `related-list-group-not-body`): remove the group's `relatedList`, name it in `relatedLists`.

`relatedListColumns` overrides the derived columns (the child's
`highlightFields`); an entry's `columns` wins. Audit FKs
(`created_by`/`updated_by`/`owner_id`) never become related lists. A child that
references the parent through several FKs yields **one related list per FK**; a self-referential FK
surfaces a "children" list.

## Incorrect vs Correct

No `many_to_many` field type exists: use a junction object.

## Record owner, and other people on a record

Beyond `SKILL.md` § Relationship Patterns: a handler the request names apart
from the owner is a `user` field that grants no access, with a label
no other visible field carries, injected ones included: `owner_id` (Owner, 负责人),
`created_by` (创建人), `updated_by` (更新人), `created_at` (创建时间), `updated_at`
(更新时间). `ownership: 'none'` only for a shared catalog or a pure junction table.

A `multiple: true` lookup's ids are referenced positionally (`record.tags[0]` in a flow's CEL).
