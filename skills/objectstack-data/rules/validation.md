# Validation Rules

- [Available Rule Types](#available-rule-types) · [Expression Syntax](#expression-syntax) · [Script Validation](#script-validation)
- [Uniqueness — Use Unique Indexes](#uniqueness--use-unique-indexes) · [State Machine Validation](#state-machine-validation)
- [Format](#format-validation) · [Cross-Field](#cross-field-validation) · [JSON Schema](#json-schema-validation) · [Conditional](#conditional-validation)
- [External / Custom Validation → Lifecycle Hooks](#external--custom-validation--lifecycle-hooks) · [Messages](#messages--record-values-in-holes) · [Validation Properties](#validation-properties) · [Closing a Record](#closing-a-record)

## Available Rule Types

The **complete** set of `type` discriminators accepted by `ValidationRuleSchema`:

| Type | Purpose | When Validation Fails | Judged against |
|:--|:--|:--|:--|
| `script` | CEL predicate over the record | When predicate evaluates to `true` | Merged record — prior row plus this write |
| `state_machine` | Legal state transitions | When transition not allowed | Written value vs the prior row's, only when the write sets the field (insert: `initialStates`) |
| `format` | Regex or built-in format | When format doesn't match | Write payload only — an omitted field is never judged |
| `cross_field` | CEL predicate comparing fields | When predicate evaluates to `true` | As `script` |
| `json_schema` | Validate JSON field | When JSON doesn't match schema | As `format` |
| `conditional` | Apply nested rule when a predicate holds | When nested rule fails | Its `when` on the merged record; the nested rule as its own type |

- **No `unique` type** — enforce uniqueness with a **unique index**
  ([see below](#uniqueness--use-unique-indexes)).
- **No `async` / `custom` type** — see [External / Custom Validation](#external--custom-validation--lifecycle-hooks).

## Expression Syntax

`condition` / `when` are **CEL predicates**. Author them with the
`P` tag from `@objectstack/spec`; a plain string is parsed as CEL too. Fields
read as `record.<field>`; on update the prior row is `previous.<field>`. On
insert `previous` is null, so build and publish refuse a `previous.<field>`
read in a rule that runs on insert (the default): guard it
(`previous != null && record.stage != previous.stage`; `previous.stage != null`
is no guard) or run it update-only (`events: ['update']`). CEL
operator and null-handling rules: see **objectstack-formula**.
An ordering or arithmetic operator on a field with no `required: true` /
`defaultValue` is refused at publish unless a `!= null` test guards it.
So is a read through a reference with no `required: true` / `defaultValue`
(`record.invoice.amount`, `record.owner_id.name`), and a `!= null` test in
the same predicate does not guard it: make the rule the `then` of a
[`conditional`](#conditional-validation) whose `when` is
`record.invoice != null`, or make a reference you declare `required: true`
(an injected one such as `owner_id`: `conditional` only).

**⚠️ CRITICAL:** For `script` **and** `cross_field`, the predicate expresses
the **failure** condition — validation **fails** when it evaluates to `true`.

### Option Values

Every condition compares a choice field with its option `value`
(`record.status == 'approved'`); its label (`== 'Approved'`) never matches.
`os validate` and publish refuse the label in:

- a validation `condition` / `when` (`validation-condition-option-label`). A
  stored rule that compares a label blocks the object's next publish: write the
  value, or switch the rule off with `active: false`.
- a field's `visibleWhen`, `requiredWhen`, `readonlyWhen` and an option's
  `visibleWhen`, a line's header (`parent.F`) too (`field-rule-option-label`).
- `uiReadonlyWhen` (in a field's, a line's header, `parent.F`, too),
  `settledWhen`, a field group's `visibleWhen`, `userActions` `edit` /
  `delete` / `transfer` `visibleWhen` / `disabledWhen`, and the
  `formColumns` (an entry column's `readonlyWhen` / `requiredWhen`) of a parent field group
  placing a child (`fieldGroups[].relatedList`), a typed column judged by its
  own `options`; a `form`'s section and field `visibleWhen`; a page
  component's `visibleWhen` on a page with one row object (a record page's
  `object`, an app page's `record`); an `object-form` block's
  `customFields` `visibleWhen` / `readonlyWhen` / `requiredWhen`
  (`display-rule-option-label`).
- a list view's `conditionalFormatting`, in a view or an `object-grid`,
  `object-kanban` or `list-view` page block
  (`conditional-formatting-option-label`), but not over rows handed to it
  (a `value` provider, `staticData`, a board's `data`).

Accepted, silently unmatched: `userActions` `create` / `import`, an untyped
column's own `options`; `parent.F`
in an object's `uiReadonlyWhen`, or a field's with no single header (two, or
none placed); on a form or page, `parent.F`, a field the form re-declares
(`options` or `type`) or a `customFields` member, a page with no row object,
components under a block binding its own row (`dataSource`,
`parentDataSource`), an `object-form` with no object, a bare `views[]` form.

## Script Validation

**The invariant tool.** `script` and `cross_field` are judged against the
*merged* record on every write, with no pre-state exemption, so a row that
already violates the rule is refused on any edit until a repairing write lands.
A condition that must hold only from a transition onward is not this tool: use
`requiredWhen` or a field bound (`min` / `max` / `minLength` / `maxLength`),
which judge the write, not the stored row (`SKILL.md` § Conditional Field
Rules).

<!-- os:check -->
```typescript
import { P } from '@objectstack/spec';

const validations = [
  {
    name: 'prevent_past_dates',
    type: 'script',
    condition: P`record.due_date != null && record.due_date < today()`,
    message: 'Due date cannot be in the past',
  },
];
```

### Common Script Patterns

```typescript
condition: P`record.status == 'approved' && isBlank(record.approver_id)`
```

> On **insert**, an optional field omitted from the payload reads as `null`
> in the predicate. `isBlank(v)` catches `null` and empty strings alike.

## Uniqueness — Use Unique Indexes

A unique **index** on the object, composite included:

```typescript
indexes: [
  { fields: ['email'], unique: 'organization' }, // one per organization
  { fields: ['department', 'email'], unique: 'organization' }, // composite
  { fields: ['hostname'], unique: 'global' }, // one across the installation
]
```

The database rejects duplicates. Index options: [indexing.md](./indexing.md).

## State Machine Validation

A `validations[]` entry. `initialStates` holds the one state a record may be
CREATED in; publish refuses a machine without it
(`state-machine-no-initial-states`) unless it is update-only
(`events: ['update']`). `[]` marks a terminal state; `transitions` keys and
values are option `value`s, never labels:

```json
{
  "name": "status_flow",
  "type": "state_machine",
  "field": "status",
  "initialStates": ["draft"],
  "transitions": {
    "draft": ["submitted"],
    "submitted": ["approved", "rejected"],
    "approved": [],
    "rejected": ["draft"]
  },
  "message": "Invalid status transition"
}
```

## Format Validation

```typescript
// Built-in `format`: email, url, phone, json
{ name: 'email_format', type: 'format', field: 'email', format: 'email', message: 'Invalid email format' },
// Custom regex — the key is `regex`, not `pattern`
{ name: 'sku_format', type: 'format', field: 'sku', regex: '^[A-Z]{3}-\\d{4}$', message: 'SKU must be format: XXX-0000' },
```

## Cross-Field Validation

`fields` names the fields the error targets.

```typescript
{
  name: 'date_range',
  type: 'cross_field',
  condition: P`record.start_date != null && record.end_date != null && record.end_date <= record.start_date`,
  message: 'End date must be after start date',
  fields: ['start_date', 'end_date'],
}
```

## JSON Schema Validation

```typescript
{
  name: 'config_schema',
  type: 'json_schema',
  field: 'config',
  schema: { type: 'object', properties: { timeout: { type: 'number', minimum: 0 } }, required: ['timeout'] },
  message: 'Invalid configuration format',
}
```

## Conditional Validation

`when` is a CEL predicate, `then` a **single** nested rule applied when it
holds, `otherwise` (optional) one applied when it doesn't. No
`validations: []` array: compose several checks as top-level rules or nested
conditionals.

```typescript
{
  name: 'payment_validation',
  type: 'conditional',
  when: P`record.invoice != null`,
  message: 'Payment validation',
  then: {
    name: 'payment_within_invoice',
    type: 'script',
    // `invoice.amount` must be `required`: null passes publish and refuses the write
    condition: P`record.amount != null && record.amount > record.invoice.amount`,
    message: 'A payment cannot exceed its invoice',
  },
}
```

## External / Custom Validation → Lifecycle Hooks

Hitting another object or running arbitrary code is **not** a validation type.
Use a `beforeInsert` / `beforeUpdate` lifecycle hook whose `body`
throws a [declared code](../references/data-hooks.md#declared-refusals-refusals).
A `body` has no outbound HTTP: an external-API check goes through a Connector
recipe ([data-hooks.md](../references/data-hooks.md#capabilities--the-complete-list)).

<!-- os:check -->
```typescript
import { defineHook } from '@objectstack/spec/data';

const taxIdCheck = defineHook({
  name: 'crm_tax_id_blocklist_check',
  object: 'account',
  events: ['beforeInsert', 'beforeUpdate'],
  refusals: { TAX_ID_BLOCKED: { message: 'This tax ID is blocked.' } },
  body: {
    language: 'js',
    source: `
      if (!ctx.input.tax_id) return;
      const hit = await ctx.api.object('blocked_tax_id').findOne({ where: { tax_id: ctx.input.tax_id } });
      if (hit) throw Object.assign(new Error(), { code: 'TAX_ID_BLOCKED' });
    `,
    capabilities: ['api.read'],
  },
});
```

## Messages — Record Values in Holes

`message` is a `{{ }}` template: a hole names one of the object's own fields,
one segment deep, under `record` (the record the rule judged) or `previous`
(the stored row before an update; empty on insert), with at most one formatter.

```typescript
message: 'Total {{ record.total_price | currency }} is below what was received ({{ record.received_amount | currency }}).'
```

- Formatters: `number` / `number:2`, `currency` / `currency:EUR`, `percent`,
  `date` / `date:long`, `datetime`, `upper`, `lower`, `trim`, `truncate:80`,
  `default:'n/a'`. A single-brace `{total}`, a hole through a field
  (`{{ record.account.name }}`) or over another root (`{{ user.name }}`) and
  logic in a hole are refused by `os validate` and at publish.
- Bare `| currency` formats in the organization's default currency (Setup →
  Localization). With none set, that hole renders empty and the server log
  names the setting. A field holding its own currency names it:
  `| currency:EUR`, or `| number:2`.
- A field the person whose write was refused cannot read, or sees masked,
  renders empty, `default:` included. The verdict never depends on the sentence.
- The translation at `objects.<object>._validations.<rule>.message` takes the
  same holes and is filled first; if it does not render, the authored message is
  filled instead.
- The sentence is plain text: a value shows as stored, never as markup.

## Validation Properties

### Severity Levels

```typescript
severity: 'error'    // Blocks save (default)
severity: 'warning'  // Allows save, shows warning
severity: 'info'     // Informational only
```

**Blocking rests on a human judgement.** A machine-inferred signal — a score, a
duplicate guess, anything the system decided — may `warning`, never `error`.
Only a value a person wrote may block a save. Do not add an override flag to
soften a block either: a rule that needs an escape hatch should have been a
warning.

### Events

`events` defaults to `['insert', 'update']`; either alone is legal.

> There is no `'delete'` event: guard a deletion with a `beforeDelete`
> lifecycle hook (`references/data-hooks.md`).

### Priority

`priority` (default `100`): lower runs first; `0` system, `1000` user.

### Rule Names on an Installed Package's Object

A rule a `.custom` package adds to an installed package's object ends in
`__c`, like its fields (`require_reason__c`), and never takes a package rule's
name: pick another `NAME__c`, and the package's rule keeps running. Save and
publish refuse either (`400 VALIDATION_ERROR`); `os validate` and `os build`
fail on it.
The pair: [Object Extension Model](../references/examples-objects.md#object-extension-model).

## Conditional Field Rules

A data-model rule goes on the **field definition** and applies everywhere
the field is edited: New and Edit, named and public forms, inline
master-detail grids, API writes.

<!-- os:check -->
```typescript
import { P } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Invoice = ObjectSchema.create({
  name: 'invoice',
  sharingModel: 'public_read_write',
  fields: {
    status: Field.select({
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Paid', value: 'paid' },
      ],
    }),
    paid_at: Field.datetime({
      visibleWhen: P`record.status == 'paid'`,
      requiredWhen: P`record.status == 'paid'`,
    }),
    locked_total: Field.currency({
      readonlyWhen: P`record.status == 'paid'`,
    }),
  },
});
```

- `showOnCreate: false` keeps a field off every create surface; edit, the
  record page and lists keep it. Refused beside `required: true`.
- `readonly`, `readonlyWhen` and the console-only lock:
  [Locking a Field](#locking-a-field).
- `requiredWhen`: conditional requiredness, enforced on submit by the
  ObjectQL validator. The removed `conditionalRequired` alias is a parse
  error.
- Inline `master_detail` grids evaluate predicates per row against the child
  row's `record`: put line-item rules on child fields.
- Predicates are CEL, never brace-wrapped (`{field}`) or Salesforce (`AND`,
  `IN (...)`); complex ones: **objectstack-formula**.

`os validate` catches a bare field ref (`done` for `record.done`) in any of
these predicates. Unchecked, it faults at run time: an `error` validation rule
or `requiredWhen` refuses the write naming it, an option `visibleWhen` only a
write picking the option (forms still offer it); a `readonlyWhen` field stays
editable and the save succeeds without its change (logged); a formula reads
`null` (logged).

## Locking a Field

Two questions pick the key: who is kept out, and when.

| | Every write | Only a person at the console |
|:--|:--|:--|
| Always | `readonly: true` (system writes pass) | `uiReadonly: true` |
| While a `record.*` predicate is TRUE | `readonlyWhen` | `uiReadonlyWhen` |

<!-- os:check -->
```typescript
import { P } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

export const SalesOrder = ObjectSchema.create({
  name: 'sales_order',
  sharingModel: 'public_read_write',
  uiReadonlyWhen: P`record.status != 'draft'`, // once confirmed, only actions change the order
  fields: {
    status: Field.select({ // moved by the Confirm action, never typed
      options: [{ label: 'Draft', value: 'draft' }, { label: 'Confirmed', value: 'confirmed' }],
      defaultValue: 'draft',
      uiReadonly: true,
    }),
    order_number: Field.text({ readonlyWhen: P`true` }), // set on create, then fixed
    notes: Field.textarea({ uiReadonlyWhen: P`false` }), // editable on a confirmed order too
  },
});
```

- **Left column, the server lock: the value is dropped, the write is not
  refused.** REST, the UI, an import, a declarative action and a
  `runAs:'user'` flow answer success without the change
  (`X-ObjectStack-Dropped-Fields` names the field). `readonly: true` lets a
  system writer through (a seed, a migration, a system hook, a
  `runAs:'system'` flow:
  [objectstack-automation → Failure routing & `runAs`](../../objectstack-automation/SKILL.md#failure-routing--runas)),
  so keep it on a field automation maintains. `readonlyWhen` holds for
  everyone (per permission set: a field permission `when`,
  [Security](./security.md)) and is not judged on a create.
- **Right column, the hand lock: forms, inline edit, grid cells and board or
  calendar drags do not offer the field, and every write still lands**,
  judged by the validations (a `state_machine` on `status`). Under `readonly`
  a declarative Confirm's write would be dropped. Not security: whoever may
  edit the record can write the field through the API.
- A console create leaves a `uiReadonly` field out: the record takes its
  `defaultValue`, and a `required` field without one fails the create.
- On the **object**, `uiReadonlyWhen` locks every field of an existing record.
  A field's own `uiReadonly: true` or `uiReadonlyWhen` replaces it;
  `uiReadonly: false` does not.
- `uiReadonly` beside `readonly: true` is refused. Only read-only has a `ui`
  twin: there is no `uiVisibleWhen`.

## Closing a Record

A finished document (a paid invoice, an approved order) is closed by
`closedStates` on its object, never by hooks guarding it and its lines:

```typescript
// on `invoice`; `invoice_line`, its `master_detail` line, declares nothing
closedStates: { status: ['paid'] },   // state field → the values that close
```

Every caller's update or delete of a closed record, the state field included,
and every create, update, delete or move of a `master_detail` line under it,
is refused with `409 RECORD_LOCKED` whatever the caller's grants; the sentence
to show is the error's `userMessage`.

- Each key is a stored, single-value `select` with inline `options` (no
  `picklist`), each value one of its options. Any one key closes the record.
- Lines close with their master, one level deep; `lookup` rows stay open. A
  line object may declare `closedStates` of its own.
- No tie to a `state_machine`: that rule says which moves are legal,
  `closedStates` when a caller's writes stop.
- **A system context still writes**, and is the way to reopen: a
  `type: 'script'` action, or a flow or hook declared `runAs: 'system'`. The
  action's body skips the caller's rights: declare who may run it in its
  `requiredPermissions`. A
  declarative `operation: 'update'` action, and a flow or hook acting as the
  caller (their default), are refused: set the field in the closing write (a
  `beforeUpdate` hook), or run as system.
- Line edits go before the closing write; a caller creates the document
  open, adds its lines and closes it last.
- Publishing a declaration closes at once every stored record already in a
  listed state.
- The lock read (`GET /api/v1/data/:object/:id/lock`) tells every reader that
  a record is closed: do not list a state field some readers must not learn.

Guide: https://objectstack.ai/docs/data-modeling/closed-states
