# Actions

Register under `defineStack({ actions: [...] })`.

`objectName`
folds the action into that object's surfaces: `locations` without it
is refused at validate and publish (`action-no-object-binding`; set it, or
`locations: []` if headless). With neither `locations` nor a view naming it in
`rowActions` / `bulkActionDefs` it renders nowhere (`action-no-placement`). A body
that returns or assigns values writes nothing
(`action-record-write-discarded`): it calls `ctx.api.object(X).update(...)`
or `.updateById(id, patch)` in `language: 'js'`
with `capabilities: ['api.write']`; without it, a write is refused at
save (`action-body-write-capability-undeclared`). So is any other gated call
missing its token (`action-body-capability-undeclared`).

## Where Actions Appear (`locations`)

| Value | Acts on, and where |
|:--|:--|
| `list` | No record: the list page toolbar; one ticked row is its `recordId`, several are refused (no `_selectedIds`) |
| `record` | One record, the default: the record page and list rows |
| `record_page` | The record page only; `component: 'action:menu'` puts it in ⋯ |
| `record_row` | List rows only (when drawn: below) |
| `record_related` | A record's related list |
| `record_section` | Body section/tab of a record |
| `selection` | Many records: every grid view's selection bar |

A page `ListView`, grid or related list draws every row's actions; a list page
only a ticked row's (two: `selection` ones). A button per row there:
`selection: { type: 'none' }` on the view (no bulk action). A grid row draws
ONE button, its first visible `variant: 'primary'` action, the rest in ⋮;
on a phone or in a child table among a record's fields, all in ⋮; on a related
tab the button needs an `icon`.

## Button Order (`actionLayout`)

The object's `actionLayout` arranges one scope per arm:
`{ record: { pinned: ['crm_convert_lead'], more: ['crm_print_a3'] } }`. `pinned`
(required; `[]` pins none) names up to 3 buttons in order; the rest
go to the ⋯ menu, those `more` names first. `record` takes `record` /
`record_page` actions wherever that header draws (record page, side preview,
phone bar, a row's ⋮ menu order); `list` takes `list` actions and may
pin `$import` / `$export` (pinned only); `selection` takes `selection`
actions; set, it sends a view's `bulkActionDefs` and the built-in Delete to
the menu too. `os validate` refuses a name the arm's scope does not place, on
the object or an extension of one the same stack defines. On an installed
object only its paired `.custom` package's extension writes it (as
`fieldGroups`, objectstack-data), each arm whole, not judged there: a wrong
name draws nothing.

## Visibility, Disable & Feedback

- `visible` — a bare CEL predicate over the current record (prefer `P\`...\``; `record.<field>` resolves identically on every surface, never `${…}`- or `{…}`-wrapped: `objectstack-formula`); when false it is **hidden**.
- `disabled` — `boolean` or a CEL predicate; when true it **shows but greys out**. A bare field ref in either (`done` for `record.done`) fails `os validate`.
- `disabledReason` — an I18nLabel a greyed action shows as its hover title and accessible description, never a gate. Default: "Not available for this record"; a blank one is refused, and `disabledMessage` / `disabledTooltip` / `disabledHint` / `disabledText` are refused naming this key.
- `pressed` — a CEL predicate in `visible`'s scope that marks the action already done by this reader: while TRUE the record header draws it pressed (`aria-pressed`). Display-only, never a gate; a boolean literal is refused, and `active` / `activeWhen` / `pressedWhen` are refused naming this key. A per-reader fact is a block the object declares under `attachedOnRead`, filled per caller by a service or `afterFind` hook, read as `has(record.viewer) && record.viewer.vote == 'helpful'`.
- `confirmText` — set for a destructive or irreversible operation; the confirm dialog of a param-less action. It gates no AI call: an `ai.exposed` one also sets `ai.requiresConfirmation: true`. A registered action is refused it beside a non-empty `params` (put the question on `description`); a view's `bulkActionDefs` entry pairs the two by its own contract.
- `submitText` — the verb on the param dialog's submit button in place of "Confirm": an I18nLabel, refused blank and refused without a non-empty `params`; `submitLabel` / `confirmLabel` are refused naming this key.
- `notices` — conditional warnings the confirm or param dialog draws above its `description`: `{ mail_off: { severity: 'warning', body: 'No email will be sent.', visible: P`features.emailDelivery != true` } }`. The snake_case name is the notice's translation key. `severity`: `info` (default), `warning`, `error`, `success`; `title` / `body`: I18nLabels, at least one, plain text (no hole, markup or link); `visible`: the action's own `visible` shape and scope, never the dialog's values. Display only, never a gate; refused with neither `confirmText` nor a non-empty `params`.
- `preflight` — `{ read: { url }, path?, fields?, seed? }`: one `GET` (no body or credentials), shown above `params`, to a same-origin API path (one leading `/`), holes only `${param.NAME}`, `${ctx.recordId}` and `${ctx.record.FIELD}`. `path` selects its sub-tree (`data`); `fields` rows are `resultDialog.fields`' (else JSON). Each `seed: [{ param, path }]` fills a param, read-only: seeded once, no `defaultValue` / `defaultFromRow` / `carryOver`, in no hole; `required` holds Confirm, optional and empty is not drawn. A param in no hole may read `preflight` in `visible` (null until the answer arrives and if the read fails): `has(preflight.x) && size(preflight.x) > 0`; keep it optional: the server checks `required`, never `visible`. Refused without `params` and beside `execution: 'aggregate'`. The endpoint still checks seeds.
- `${ctx.browserTimeZone}` in a `target`: the viewer's IANA zone, sent by the console; a call without the body's `browserTimeZone` (an agent, REST) is refused 400. `${ctx.timezone}` there fails `os validate`, page blocks too; an action `body` reads the organization's zone as `ctx.timezone`.
- `resultDialog` — a one-shot dialog of the server answer in place of the success toast (no `successMessage`): `{ title?, description?, acknowledge?, format?, fields? }`. `fields: [{ path, label?, format?, recordLink? }]`, `path` a dot path into `result.data` (omitted: the whole answer as JSON); `format` is one of `qrcode`, `code-list`, `secret`, `text`, `json`, `datetime` (an ISO 8601 instant with `Z` or an offset, drawn in the workspace time zone and display language; any other value draws as `json`), or `table` with `columns: [{ path, label?, format?, recordLink? }]` (a row per element of the array at `path`, a cell per column; required with `table`, refused beside any other format). The dialog-level `format` (default `json`) and a cell's (default `text`) take all but `table`. `recordLink: { object, recordId }` (both required; `recordId` a dot path to the id, read where `path` is, in the row for a column, never a template) makes a value drawn as `text` or `datetime` open that record: on a `table` it goes on the column, and a field outside one needs `format: 'text'` under the dialog's default. The result then stays in a small panel; beside a `secret`, `qrcode` or `code-list` the record opens in a new tab. A `text`, `code-list` or `datetime` cell has no copy control; `secret` and `qrcode` keep theirs.
- `successMessage` / `errorMessage` — toasts; no `successMessage`: "Action completed".
- `outcomeMessages` / `outcomeSeverity` — on a registered `api` or `script` action (not a page button's inline `action`) whose handler answers a top-level `outcome`, the toast's sentence and tone per snake_case outcome: `outcomeMessages: { delivered: 'Test delivered.', not_delivered: 'Not delivered: {{ result.error }}' }`, `outcomeSeverity: { not_delivered: 'error' }`. A tone is `info`, `success`, `warning` or `error`; an outcome with none shows as `success`. Any other, or an entry naming no `outcomeMessages` entry, is refused at validate and publish; so are both keys beside `resultDialog`. Style only: the action still succeeded (`refreshAfter`, `onSuccess` and Undo run); when the work was not done the handler refuses (`errorMessage`).
- Copy holes are `{{ }}`: `confirmText`, `description` and a param's `helpText` read `record`; `successMessage` and each `outcomeMessages` entry read `result` and `record`; `errorMessage` takes none. A `bulkActionDefs` entry's `confirmText` reads `{{ count }}` and its params by bare name (`{{ tier }}`). In all of them `${record.name}`, `{name}`, logic in a hole and a blank sentence fail `os validate`.
- A param's `helpText`, like `description`, is a sentence or an inline locale map (`{ en: '…', 'zh-CN': '…' }`); the map is how a page button's inline `action` (no bundle reaches it) writes its hint per locale.
- `undoable: true` — an Undo in the success toast (and `Ctrl+Z`). Snapshot: runtime on `operation: 'update'`, console on `type: 'api'`; else refused.
- A same-origin `api` `target` names its record `${ctx.recordId}` or `{id}`, never `{recordId}`.
- An action that writes each selected row is placed at `selection`: declare `execution: 'perRecord'` and write the row it is handed (`ctx.record`, `ctx.recordId`); a row whose run throws is listed with its message; `execution: 'aggregate'` there is refused (`action-dispatch-contract-mismatch`). A `bulkActionDefs` entry `{ name, operation: 'custom', execution: 'aggregate' }` runs the named action once for the selection. A script body or a flow receives the ids as the built-in `params._selectedIds` (`input._selectedIds`), at most 5000. A throw is one outcome for the selection; a return value's top-level `succeeded` or `failed` is read as a `BulkActionResult` (`@objectstack/spec/ui`): `{ succeeded: [ids], failed: [{ id, message }] }`, both lists, the reason as `message`, not `error`; any other form (counts) is reported unreadable.

<!-- os:check -->
```typescript
import { defineAction } from '@objectstack/spec/ui';
import { P } from '@objectstack/spec';

export const ReassignLeadAction = defineAction({
  name: 'crm_reassign_lead', label: 'Reassign Lead', objectName: 'lead', locations: ['record'],
  operation: 'update',
  disabled: P`record.status == "converted"`,
  disabledReason: 'A converted lead moves with its opportunity.',
  params: [{ field: 'owner_id', required: true }],
  submitText: 'Reassign', undoable: true,
  successMessage: 'Lead {{ record.name }} reassigned.',
});
```

## Examples

`onSuccess.navigate` reads the result as `${result.*}`: an `api` call's response (`${result.id}` after a `POST /api/v1/data/task`), a `script`'s return, a flow's `isOutput` variable. It hops once a flow run completes, not at a screen pause, nor after a result `recordLink` opened a record in this window:

<!-- os:check -->
```typescript
import { defineAction } from '@objectstack/spec/ui';
import { P } from '@objectstack/spec';

export const ConvertLeadAction = defineAction({
  name: 'crm_convert_lead', label: 'Convert Lead', objectName: 'lead', locations: ['record'],
  type: 'flow', target: 'crm_lead_conversion',
  visible: P`record.status == "qualified" && record.is_converted == false`,
  confirmText: 'Convert this lead?', successMessage: 'Lead converted.',
  onSuccess: { navigate: '/apps/crm_enterprise/opportunity/record/${result.output.opportunity_id}' },
  refreshAfter: true,
});

export const AddToCampaignAction = defineAction({
  name: 'crm_create_campaign', label: 'Add to Campaign', objectName: 'lead',
  locations: ['selection'], type: 'script', execution: 'perRecord',
  params: [{ field: 'campaign_id', objectOverride: 'campaign_member', required: true }],
  refusals: { NOT_OWNER: { message: 'Not your campaign.', status: 403 } },
  body: {
    language: 'js',
    source: `
    const c = await ctx.api.object('campaign').findOne({ where: { id: input.campaign_id } });
    if (c.owner_id !== ctx.user.id) throw { code: 'NOT_OWNER' };
    await ctx.api.object('campaign_member').insert({ campaign_id: input.campaign_id, lead_id: ctx.recordId });
    `,
    capabilities: ['api.read', 'api.write'],
  },
});
```

### Action body context (`ctx`)

A `body` or registered `handler` receives `ctx`: `input` (dialog params), `record` (the
`recordId` row), `api` and the caller. Active organization:
`ctx.user?.organizationId ?? ctx.session?.organizationId`.
Bodies execute **trusted** (`ctx.api` /
`ctx.engine` bypass RLS/FLS); a write of `sys_user_position`, `sys_user_permission_set`,
`sys_invitation` or `sys_member` is refused. A button granting a position or permission set is
a `type: 'flow'` action whose flow runs `runAs: 'user'`, writing with the caller's rights
(an administrator's or a covering `adminScope`;
objectstack-automation → Elevation stops at identity assignment).
`recordId`, `_selectedIds` and each id a reference param carries are read as the caller first:
one the caller cannot read refuses the whole call (`404 RECORD_NOT_FOUND`), so the body adds only
the app's stricter rule (ownership). `checkAsCaller: false` on that param
exempts it: the body then owns the check, as for an id in any other input (a `text` param, a
handler's custom key). `ctx.session.positions` (absent when the caller holds none) is
**not an authorization input** — ask the security service for privilege.

### Refusing by code (`refusals`)

`throw new Error('…')` answers every caller in the author's language. A `type: 'script'` action
with a `js` body (an inline `target` function is lowered to one; any other action is refused the
key) declares `refusals` and throws the code, as `crm_add_invoice_line` below: the catalogue,
throws (several `reasons` too) and checks are a hook's (objectstack-data → Lifecycle Hooks →
Declared refusals). The sentence is answered as `userMessage`, translated at
`objects.<object>._actions.<action>.refusals.<CODE>.message` (objectstack-i18n); the console's
failure toast shows it unless the action sets `errorMessage`.

### Writing in the organization's language (`texts`)

A sentence the body writes into a record is read organization-wide:
the same actions declare it under `texts` and ask by key,
`await ctx.text('email_subject', { subject: input.subject })`, as a hook does (objectstack-data →
Lifecycle Hooks → Declared texts), translated at the same node's `texts.<key>.message`.
A sentence that is only shown takes `locale: 'caller'`.

## New Tab

A static `target` on a `type: 'url'` action: `openIn: 'self'` navigates
in place, `'new-tab'` a new tab (`{ target: '/print/a3?id=${ctx.recordId}', openIn: 'new-tab' }`);
omitted, absolute URLs open a new tab, relative in place.

### `opensInNewTab` + `newTabUrl` (SSO)

A redirect URL computed after a fetch: `opensInNewTab:
true` pre-opens the tab, then sends
it to the handler's `redirectUrl`. `newTabUrl` skips the round-trip: a backend
path starting with `/` (external URL: refused, use
`openIn`), only with `opensInNewTab: true`; the endpoint enforces its own
auth (the tab carries no session):
`{ type: 'script', target: 'crm_open_invoice_pdf', opensInNewTab: true, newTabUrl: '/api/v1/invoice/{recordId}/pdf' }`.

## Parameter Patterns

Prefer field-backed params: label, type, validation, options,
placeholder and widget come from the field
(`widget` only while the param keeps or restates the field's `type`; one
that overrides it names its own);
`objectOverride` borrows a field of another object, and `defaultFromRow: true`
pre-fills from the row it runs on (`record` / `record_row`).
A caller who may not read the borrowed field, or any field the declaration
names outside its labels, messages and handler code, is not shown the action,
and a run answers the `404` of an unknown name. Gate who may press with
`requiredPermissions`, and return nothing of a field some callers may not read.
When the build warns that a handler names a hidden field, take the name out, or keep
whoever may not read it off with `requiredPermissions`. Only after reading all the handler returns, shared code included, record it:
`handlerReads: { FIELD: 'why the answer shows nothing of it' }`; an entry that settles
no warning is reported.

A reference param (`lookup`, `master_detail`, `user`, `tree`, or one borrowing
such a field; others are refused it) takes `lookupFilters`, a field's
entries (objectstack-data → Field Types → Lookup), beside the borrowed field's
own: they only narrow this action's picker. `{ $record: 'path' }`
reads the row the dialog opened on (record header or list row): a
field of the action's object or an `attachedOnRead` `block.leaf`. A multi-row or
no-record dispatch leaves the entry out. The body still applies the filter's rule: beside
`lookupFilters: [{ field: 'currency', operator: 'eq', value: { $record: 'currency' } }]`
it throws unless `product.currency === ctx.record.currency`.

**An action that adds a child line sets its price.** `lookupAutofill` fills only
the form and grid, and a stored `expression` reads only its own row, so an
insert without `unit_price` stores no `amount`. Read the price from the source
the build declares, or take it as a `required` param:

<!-- os:check -->
```typescript
import { defineAction } from '@objectstack/spec/ui';

export const AddInvoiceLineAction = defineAction({
  name: 'crm_add_invoice_line', label: 'Add Line', objectName: 'invoice', locations: ['record'],
  type: 'script',
  params: [
    { field: 'product', objectOverride: 'invoice_line', required: true },
    { field: 'quantity', objectOverride: 'invoice_line', required: true },
  ],
  refusals: { PRODUCT_NOT_FOUND: { message: 'Product not found.', status: 404 } },
  body: {
    language: 'js',
    source: `
    const product = await ctx.api.object('product').findOne({ where: { id: input.product } });
    if (!product?.is_active) throw { code: 'PRODUCT_NOT_FOUND' };
    await ctx.api.object('invoice_line').insert({ invoice: ctx.recordId, product: input.product,
      quantity: input.quantity, unit_price: product.list_price });
    `,
    capabilities: ['api.read', 'api.write'],
  },
  refreshAfter: true,
});
```

Lines written past the action (API, an agent, an import with automations on) are priced by a `beforeInsert` hook on the line (objectstack-data →
Lifecycle Hooks), `runAs: 'system'` when the writer cannot read it.
