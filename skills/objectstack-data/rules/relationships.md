# Relationship Patterns

- [Relationship Types](#relationship-types)
- [Patterns](#patterns) — [master_detail](#one-to-many-master_detail) · [Junction Object](#many-to-many-junction-object) · [tree](#hierarchical-tree-self-reference) · [source documents](#source-documents)
- [Delete Behaviors](#delete-behaviors) · [Roll-up Summaries](#roll-up-summaries)
- [Inline Editing (Master-Detail Entry)](#inline-editing-master-detail-entry) · [Detail-page related lists](#detail-page-related-lists-the-read-side-mirror)

`check:skill-examples` skips the unmarked blocks, all key fragments.

## Relationship Types

| Type | Lifecycle | Required | Sharing | Roll-ups |
|:-|:-|:-|:-|:-|
| `lookup` | Independent | Optional by default | Independent | Via `summary` |
| `master_detail` | Coupled | Forced only under `controlled_by_parent`, unless the optional master (below); else lint-warned | Inherits parent; read-on-master opt-ins (below) | Via `summary` |
| `tree` | Self-reference | Optional — and so is `reference`: naming any object but this one is refused at parse | N/A | Not available |

## Patterns

### One-to-Many: master_detail

<!-- os:check -->
```ts
import { ObjectSchema } from '@objectstack/spec/data';

export const InvoiceLineItem = ObjectSchema.create({
  name: 'invoice_line_item', sharingModel: 'controlled_by_parent',
  fields: {
    invoice_id: { type: 'master_detail', reference: 'invoice', deleteBehavior: 'cascade', required: true },
  }
});
```

#### Writes under `controlled_by_parent` — two opt-ins

A `controlled_by_parent` detail row naming a master inherits its access: reads are scoped
to accessible masters and, by default, **every write needs edit on the master**.
An opt-in on the detail asks *read* on it instead:
`sharing: { controlledByParent: { writeRequiresMasterRead: true } }` (or `ownerMayEdit`).

- `ownerMayEdit: true` widens only the row owner's (`owner_id`) by-id update; every
  other write, on-behalf-of included, still needs master edit.
- `writeRequiresMasterRead: true`: whoever reads the master inserts, updates and
  deletes the detail under its own object permissions, RLS and FLS (re-points and
  each opted-in chain hop too; on-behalf-of, both users must read the master). A
  predicate (`multi: true`) update or delete writes the rows a by-id write of each would,
  all matched rows or none. On-behalf-of updates and deletes need both users' own rights;
  the person's ignore who created the row. Refused beside `ownerMayEdit: true`, which it
  covers. Lint `security-controlled-by-parent-owner-policy-without-opt-in` is silent here.

The detail's own row policies AND in under both. Each is refused at parse under any
other `sharingModel` and one level up (`sharing.KEY`).

#### Optional master

"A rep sees the contacts of the accounts they own; a contact need not have an
account": the detail's `master_detail` declared `required: false`, never
an owner field copied by hooks:
`account: { type: 'master_detail', reference: 'account', required: false }`.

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

No `many_to_many` field type exists.

<!-- os:check -->
```ts
import { ObjectSchema } from '@objectstack/spec/data';

export const ProjectAssignment = ObjectSchema.create({
  name: 'project_assignment', sharingModel: 'public_read_write',
  fields: {
    project_id: { type: 'lookup', reference: 'project', required: true },
    employee_id: { type: 'lookup', reference: 'employee', required: true },
    assigned_by: { type: 'user' }, capacity: { type: 'number' },
  },
  indexes: [{ fields: ['project_id', 'employee_id'], unique: 'organization' }],
});
```

### Hierarchical: tree (Self-Reference)

<!-- os:check -->
```ts
import { ObjectSchema } from '@objectstack/spec/data';

export const Category = ObjectSchema.create({
  name: 'category', sharingModel: 'public_read',
  fields: { parent_category: { type: 'tree', reference: 'category' } },
});
```

### Source documents

A document made from another (quote, contract, order, invoice, payment) lists
its lookups to it in `owningCompany.inheritFrom`
([rules](../references/examples-objects.md#a-records-company-owningcompany)),
so an invoice takes its order's company, not its typist's; one with no source
document declares none.

## Delete Behaviors

`deleteBehavior` on `master_detail` is `cascade` (delete children) or
`restrict` **only**; an authored `set_null` is refused at publish.

The walk also reads `lookup` and `tree` (`set_null` by default — the field is
cleared; a `multiple` field loses only that member — or an authored `cascade` /
`restrict`), and a `user` field only when it declares a value: deleting the user
then cascades, clears or refuses exactly as a `lookup` does; undeclared, the
field keeps the deleted user's id. `restrict`, and `set_null` on a `required`
field (a `multiple` one only when the removal would empty it), refuse the delete
with `409 DELETE_RESTRICTED`.

**Change Owner:** when children follow the parent's owner, `transferBehavior: 'cascade'`
(default `'none'`) on a child's `lookup` / `master_detail` has the parent's dialog offer
to move child rows its previous owner owns. Parse refuses the key on other types, and
`cascade` on a `sys_*` reference, `multiple: true` or a child without Change Owner (a
`controlled_by_parent` detail). `os validate`, `os build`, `os lint` and a Studio or MCP
save (within its package and dependencies) refuse one never offered (rule ids:
`os explain`): on such a child via `objectExtensions[].fields`, on one whose `enable`
does not serve `update`, or to a parent without Change Owner.

## Roll-up Summaries

A parent `summary` field aggregates a child collection. The engine recomputes it
**server-side**, in the write's transaction, on every child insert and delete.
An update recomputes it only when it can move it: it writes the summed field
(or one that field is computed or converted from), the relationship field or a
field `filter` reads. (Some summaries recompute on every update, e.g. one
whose `filter` holds `{today}`.) Any other update leaves the parent unwritten:
its `updated_at` stays, and its `afterUpdate` hooks, record-triggered flows and
audit entry do not run. Logic that must run on every line edit goes on the
line's own object.

The total is the engine's: what a `beforeUpdate` hook of the parent sets on the
roll-up, or a hook or flow update under any `runAs`, is not stored. A total with
tax added or a cap is a field of its own that reads it:
`{ type: 'number', expression: 'record.total * 1.1' }`.

```json
{ "type": "summary", "summaryOperations": { "object": "invoice_line", "field": "amount", "function": "sum" } }
```

`object` is the child object, `field` its field (`count`
ignores it), `function` one of `count`/`sum`/`min`/`max`/`avg`. Optional:
`filter` (below) and `relationshipField` (omitted: the child's `lookup` /
`master_detail` referencing this parent). Refused at publish when omitted and the
child has neither, or naming no child field
(`rollup/child-without-parent-reference`).

No children: `0` for `count`/`sum`, `null` for `min`/`max`/`avg`.

**Pick the function from the request's own words, and put every qualifier in
`filter`.** "how many" / "number of" → `count`. A qualified roll-up — any "done / overdue / STATE" count
or sum — carries that condition in `filter` (a query `where` FilterCondition,
ANDed with the parent-FK match). Dropped, the field counts EVERY child. Several
totals over one child are several `summary` fields, each with its own `filter`. A
select's value in `filter` is its option `value`, never its label; operator and
compound forms work (`filter: { status: { $in: ['received', 'partial'] } }`). A
**rate** (occupancy = child count ÷ capacity) is a `formula` over a `summary` —
author the summary first.

A `summary` declared **after its parent rows exist** reads `NULL` on every
existing parent until a child write that can move it. The backfill is `os migrate summary-nulls --apply`
(`--recompute-undefined-on-empty OBJECT.FIELD` for a `min` / `max` / `avg`
declared late) — never an edit to a child.

**Never finish with `security-rollup-source-unreadable` standing.** The total
covers every child row and answers only to the parent field's own access, so
`os build` warns for each permission set that reads the summary but not the
child object, the aggregated field, or a field `filter` tests. Decide per set
from the request: it sees the children → grant the read; the total but not the
children → keep the column readable and add `rollupSourceUnreadableReason` to
the set's entry for it (the warning becomes a note quoting the reason; refused
blank or beside `readable: false`); neither → mask the summary on that set.
Never add the reason to silence a total the request withholds: mask it.

A set with no `task` read: `task_count` masked, `hours_total` acknowledged
(TypeScript: `definePermissionSet(...)`'s argument):

```json
{
  "name": "client_viewer",
  "objects": { "project": { "allowRead": true } },
  "fields": {
    "project.task_count": { "readable": false },
    "project.hours_total": { "readable": true, "rollupSourceUnreadableReason": "Clients see totals, not tasks" }
  }
}
```

## Inline Editing (Master-Detail Entry)

The parent's standard create/edit form enters a `master_detail` child's rows where **a
field group of the parent names that child** (`relatedList`): the group draws
the child's table at its place in the record's details and in the
entry form (below the form's fields when its sections name no field group),
and parent + children save in **one atomic transaction**. A parent or child
declaring `enable.apiMethods` must list `'bulk'`, or that save is refused `405 OBJECT_API_METHOD_NOT_ALLOWED`.

```ts
// PARENT `invoice`: the group holds no fields; its `label` heads the grid
fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', initialRows: 1 }],
fieldTabs: [{ key: 'lines', groups: ['lines'] }],  // when asked
```

- `initialRows` (a whole number, when asked; grid only): the New form alone opens
  with that many blank lines on child defaults; untouched ones are not saved.
- The table keeps its tab unless `relatedLists` omits it or a field tab names
  the group.

Name only true line items, and only when asked; leave associations (comments,
attachments) as tabs.

The rendering side: objectstack-ui → Master-Detail Forms, Record Page.

#### The placed table's keys

```ts
// on the `lines` group; each optional
inlineEdit: 'form',  // rows open the child's FULL form; omitted: 'grid'
formColumns: [{ name: 'product' }, { name: 'quantity' },  // entry columns
  { name: 'shelf', visibleWhen: 'parent.has_shelves == true' }],
tableColumns: ['product', 'amount'],  // read columns, by name
amountField: 'amount',  // the column the form totals, never derived
```

A `formColumns` entry's `visibleWhen` reads only the parent record, as `parent`,
once for the whole table. Refused: `record` (a per-line rule is the column's
`readonlyWhen` / `requiredWhen`, which read `record`, the line, and `parent`: no
other root (`current_user`, `data`, `previous`) or bare name) and
`parent.<lookup>.<field>` (the parent holds
only the id: read a parent field the lookup's `lookupAutofill` fills with
`overwrite: true`). A line holding a value in the column keeps it in view.
Presentation only: the API still serves the field. A `required` child field
still refuses a new line with no value while its column is hidden: on a
`master_detail` child, replace that field's `required` with `requiredWhen`, same
predicate. `defaultHidden` only starts a column hidden, in the column chooser;
the grid ignores the child field's own `visibleWhen`. A page's
`record:line_items` and `object-master-detail-form` columns take all three rules.

The child field refuses `inlineEdit`, `inlineColumns`, `inlineAmountField`,
`inlineTitle`, `relatedListTitle` and `relatedListColumns` (now the parent's
`relatedLists[].columns`) since 19.1; `os migrate meta --from 19.0`
moves them to the parent (stored rows: `--stored --apply`).

**A line item for a `'grid'`:**

```ts
// PARENT `invoice`
tax_rate: Field.number({ label: 'Tax Rate (%)' }),  // → live Subtotal/Tax/Total stack
total: Field.summary({ summaryOperations: {
  object: 'invoice_line', field: 'amount', function: 'sum' } }),
// CHILD `invoice_line`
invoice: Field.masterDetail('invoice'),
position: Field.number({ defaultValue: 0 }),
product: Field.lookup('product', { required: true }),
quantity: Field.number({ required: true, defaultValue: 1 }),
unit_price: Field.currency(),
amount: Field.currency({ expression: 'record.quantity * record.unit_price' }),
```

- **Computed column** — a `currency`/`number` field with an `expression`
  renders read-only and recomputes live in the grid. Keep it
  stored (NOT a `formula`) so the parent `summary` can roll it up; the
  engine computes it on write with the platform's rights, whoever saves; a
  client-sent value never stands. It reads only its own row: a related record's
  value (`record.product.unit_price`) stays a `formula` or a snapshot a flow on
  the related object writes; left stored, it goes stale (warning
  `stored-expression-cross-record-input`; repair: `os migrate stored-expressions
  --object OBJECT --field FIELD --changed --apply`). A reader who may not read a
  field it reads is not served it, but is served a snapshot (a plain field); an
  unshared related record hides neither: set `readable: false` on the field in
  every set that must not see it. The clock (`now()`, `today()`, `daysFromNow()`,
  `daysAgo()`), the acting user, `can()` and `hasCapability()` are fixed at the
  write (warning `stored-expression-volatile-input`): a `formula` keeps them
  current (the clock: a scheduled flow too).
- **Catalog auto-fill** — a pick in a line's `lookup` copies the record's
  same-named fields into sibling cells that are empty, on a new line's
  untouched default or an earlier pick's fill. Typed values stay, as do a
  saved line's. Clearing the lookup empties no cell. Currency, `overwrite: true`:
  field-types.md → `lookupAutofill`.
- **Sort field** — the grid keeps the line order in the child's first `number` field named
  `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`, hidden unless
  `formColumns` lists it. Hidden or read-only, it is renumbered 0, 1, 2 … on add, remove
  and drag. Numbers people type (10, 20, 30) stay on add and remove; a drag hands them
  out in the new order, changing one only where it is empty or the order needs a higher
  one. A number that must stay with its line through a drag needs another name.

### Detail-page related lists (the read-side mirror)

On the parent's record page every child relationship is a **related list**,
**by default** a tab with its count, a `master_detail` child too:

```ts
// PARENT `project`
relatedLists: [
  { list: 'task', label: 'Tasks', columns: ['title', 'due_date'] },
  '*',
],
// CHILD FK: never listed
audit_ref: { type: 'master_detail', reference: 'project', relatedList: false },
```

- A tab's **Add** (pick existing records, where offered) and bulk delete are
  `/api/v1/batch` writes too: a child declaring `enable.apiMethods` without
  `'bulk'` gets neither (row delete stays).
- The parent's `relatedLists` is the tab list: declared,
  only the named lists show, in order, built-ins by name
  (`sys_attachment`, `sys_approval_request`, `sys_activity`); a bare `'*'`, once,
  is every list no entry names, as if undeclared. An entry is the child,
  `object.field` or `{ list, label, columns, recordLink }`; its `label` (none: the child's plural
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
  pointer `child.field`. No field group places one
  (`related-list-group-not-body`): remove the group's `relatedList`, name it in `relatedLists`.

An entry's `columns` replace the derived ones (the child's `highlightFields`;
none: a field walk). Its
`recordLink: { recordId: 'purchase_bill' }` names a child field holding one
record (`lookup`, `master_detail`, `user`, `tree`; never a path or the field the
list hangs on), and a row opens that record, not itself; `object` is refused
(the field names it). The row menu's Open, Edit and Delete stay the row's own; a
row whose field is empty or holds a record the reader may not open opens itself.
Audit FKs (`created_by`/`updated_by`/`owner_id`) are never related lists. A
self-referential FK surfaces a "children" list.

## Record owner, and other people on a record

Beyond `SKILL.md` § Relationship Patterns: a handler the request names apart
from the owner is a `user` field that grants no access, with a label
no other visible field carries, injected ones included: `owner_id` (Owner, 负责人),
`created_by` (创建人), `updated_by` (更新人), `created_at` (创建时间), `updated_at`
(更新时间). `ownership: 'none'` only for a shared catalog or a junction table, never
with `sharingModel: 'private'`.

A `multiple: true` lookup's ids are referenced positionally (`record.tags[0]` in a flow's CEL).
