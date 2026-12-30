# Field Types Reference

## Two spellings: `Field.*` factory or object literal

The tables give the **object-literal** spelling. Real apps mostly
use the **`Field.*` factory**: same schema, plus inference (`Field.lookup`'s
const generic lets `defineSeed()` type its reference values). No factory for
`toggle`, `multiselect`, `radio`, `checkboxes`, `tree`, `video`, `audio`,
`composite`, `repeater`, `record`, `tags` or `progress`: write the literal.

<!-- os:check -->
```ts
import { Field } from '@objectstack/spec/data';

const fields = {
  name: Field.text({ required: true, maxLength: 255 }),
  stage: Field.select(['new', 'won'], { required: true }), // options 1st
  account_id: Field.lookup('account', { required: true }), // reference 1st
};
```

> **Config lists only real `FieldSchema` keys.** An unknown key is REFUSED at
> parse (`unrecognized_keys`), so don't invent `theme`, `rows`, `vectorConfig`
> or `fileAttachmentConfig`.

## Text & Content

| Type | When to Use | Config |
|:-|:-|:-|
| `text` | Single-line strings | `maxLength`, `minLength`, `defaultValue`, `suggestFrom`, `unitConfig` (→ Unit of measure) |
| `textarea` | Multi-line plain text | `maxLength`, `minLength` |
| `email` | Format validated | `required`, `unique` |
| `url` | Format validated | `required` |
| `phone` | Phone numbers | `format` |
| `password` | ⚠️ Masked-on-read input. On a generic object the value is stored **PLAINTEXT at rest**: it warns at build | `minLength`, `maxLength` |
| `secret` | Reversible credential (DB password, API key, token): **encrypted at rest** via `ICryptoProvider`, masked on read, fail-closed | — |
| `markdown` / `html` / `richtext` | Markdown / raw HTML / WYSIWYG editor | `maxLength` |

**`suggestFrom: { field: 'label', transform: 'slugify' }`** on a machine-name
`text` field: a record create form (page, dialog or drawer; not a kanban
quick-add, a calendar quick create or a line-item row) fills it from `label`
until the person edits it: `Sales Order` → `sales_order`,
Chinese as pinyin. Never on edit, and no server door reads it (import, API,
flow): keep the field's own `required` / validation. Refused at parse: any
other transform or key, a `readonly`, `uiReadonly`, computed or non-`text`
target, a `field` that is not another declared field of the object.

## Numbers

| Type | When to Use | Config |
|:-|:-|:-|
| `number` | Numeric value | `min`, `max`, `precision` (total digits, ≥ 1), `scale` (decimal places), `unitConfig` (→ Unit of measure) |
| `currency` | Monetary amounts | `currencyConfig` (→ Currency) |
| `percent` | Percentage; stored as a fraction (0-1) unless the field declares `max` above 1 (`max: 100`), then whole points; seeds, defaults, API values use that scale | `min`, `max`, `precision`, `scale`, `percentDisplay`, the read-only face: unset or `'bar'` draws a progress bar, `'plain'` the number alone, for a rate or a probability |

**`nullLabel: 'Unlimited'`** (a credit limit): the word drawn for a null value
in place of a dash, on `number`, `currency`, `percent`, `formula` and `summary`
only (refused elsewhere). Display only: the API, filters, sorting, reports and
exports keep null, and an edit input stays empty (its hint is `placeholder`). A
formula that cannot be computed (a fault, or a related record the reader may
not read) is null too and shows the word: on a `formula`, only where null means
nothing else. Translated under the same key of the field's translation entry.

## Date & Time

`date`, `datetime` and `time` (also `format`) take
`defaultValue`.

## Logic

`boolean` (checkbox) and `toggle` (a switch, distinct UI) take `defaultValue`.

## Selection

`select` (single-choice dropdown): `options` (value, label, color, default).
`multiselect` (tag-style multi-choice): `options`, `max`. `radio` (fewer
choices, always visible) and `checkboxes` (a group): `options`.

## Relational

| Type | When to Use | Config |
|:-|:-|:-|
| `lookup` | Reference another object (independent) | `reference`, `lookupFilters`, `multiple`, `deleteBehavior`, `transferBehavior`, `lookupAutofill` |
| `master_detail` | Parent–child with lifecycle control | `reference`, `deleteBehavior` (`cascade`/`restrict`), `transferBehavior`, `lookupAutofill` |
| `tree` | Hierarchical self-reference | `reference`, optional: this object's own name |
| `user` | Person picker: a lookup to `sys_user`, stored as `lookup` is | `multiple`, `defaultValue: 'current_user'`, `deleteBehavior` (no default: relationships.md → Delete Behaviors) |

Only these four read `reference`; on any other type but `summary`, publish
refuses it (`field/reference-on-non-reference-type`).

**`lookupAutofill: [{ target, source, overwrite? }]`** (single-value only): a
pick copies the picked record's `source` into this object's `target`
(`unit_price` from a product's `list_price`), in the form and the line-item
grid. `target`: a field of this object an author writes (not the lookup,
`readonly` or computed), named once. `source`: a declared, non-`internal` field
of `reference` the target can hold. A pick fills an empty target or an earlier
pick's fill; `overwrite: true` always replaces. Client-side only; in a grid a
declared target leaves the same-named `autofill` copy. Either copy moves a
`currency` amount only between fields in the same currency (`fixed` or
per-record); else the target is left as it was and the form says why.

## Media

`image` (PNG, JPG, GIF, WebP) and `file` take `multiple`;
`avatar`, `video` and `audio` take no config.

## Embedded (JSON sub-objects)

JSON on the parent row, no separate table/FK:

| Type | When to Use |
|:-|:-|
| `composite` | Single JSON object, **untyped**: a field declares no sub-fields (`fields`/`subFields` are refused) |
| `repeater` | JSON **array**, **untyped**: no sub-fields or `columns`; a typed list is a `master_detail` child a parent `fieldGroups[].relatedList` names |
| `record` | Name-keyed **map** of embedded sub-objects (insertion order = display order) |

## Calculated

| Type | When to Use | Config |
|:-|:-|:-|
| `formula` | Computed on read: neither aggregatable nor a dataset or cube dimension (group key); both need a stored field of its return type with the same `expression` (objectstack-ui → Dashboards → Dataset-Bound Widgets) that reads only its own row (relationships.md → Computed column) | `expression` (CEL, `record.` prefixes), `returnType` (`'number' \| 'text' \| 'boolean' \| 'date' \| 'currency' \| 'percent'`); `'currency'` carries its own `currencyConfig`; `'percent'` is declared, never inferred, scaled as the `percent` type above; `scale` is its displayed decimal places |
| `summary` | Roll-up over child records | `summaryOperations` ({ object, function, field? (none for `function: 'count'`), relationshipField?, filter? }) |
| `autonumber` | Auto-incrementing display format (→ Autonumber) | `format` (shorthand) / `autonumberFormat` (canonical) |

## Enhanced Types

No config: `location` (lat/lng), `color`, `signature`,
`qrcode` (QR code / barcode), `tags` (free-form) and `json` (untyped
escape hatch; validate with a `json_schema` validation rule on the object).
`address` (structured): `requiredParts`, any of `street`, `city`, `state`,
`postalCode`, `country`. A write that sends the address must fill each listed
part once any part is filled, or when the field is `required`. Refused:
`countryCode`, `formatted`, an empty list, a repeated part, the key on another
type. `code` (syntax-highlighted
editor): `language`. `rating` (stars / hearts): `max` (default 5). `slider`:
`min`, `max`, `step`. `progress` (bar): `min`, `max`. `vector` (embeddings:
semantic search, RAG): `dimensions` (flat sibling, e.g. `1536`).

## Common Field Configurations

### Currency

<!-- os:check -->
```ts
import { Field } from '@objectstack/spec/data';

Field.currency({ currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } }); // ISO 4217
Field.currency({ currencyConfig: { currencyMode: 'record', currencyField: 'currency_code',
  homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' } } });
```

**Currency resolution.** The value is a bare number in every mode, never
`{ value, currency }`. Shown: `'fixed'`, `defaultCurrency`; `'dynamic'`
(default), the tenant `localization.currency`, else a plain number;
`'record'`, each record's code in the `text` field `currencyField`
names, with `valueDomain: 'iso_4217_currency'`. Likewise `'iana_time_zone'`
(`Asia/Shanghai`) and `'iso_3166_alpha2'` (`CN`) on a `text` field: the write
refuses a non-member, so never a free-text or picklist copy. A dataset measure's `currency`
(refused `DATASET_INVALID`): objectstack-ui → Dashboards. Switched a
stored field to `'record'`? Backfill: `os migrate record-currency-codes --org <id>`
(or `--all-organizations`); a multi-organization database refuses
a run with neither.

`homeAmount` (`'record'` only, all three required): the engine stores the
home-currency amount in `field` (a `'dynamic'` `currency`) at the `rateDate`
(`date`/`datetime`) rate, and that rate in `rateField` (`number`), both
`readonly: true`. Cross-currency totals sum `field`. The rates are the
platform's `sys_exchange_rate`, kept in Setup: never
an app rate object or a conversion hook. A foreign amount with no rate on or
before `rateDate` is refused (`ERR_EXCHANGE_RATE_MISSING`).

`field` follows the amount's field permission; no key opts out (security.md → Field
visibility). A caller not served the amount whole (a mask counts) gets no `field`, and a
filter, total, save or import naming it is refused (`403`): leave it out. An amount with
`maskingRule` and no `requiredPermissions` serves `field` to nobody. `rateField`, code and
date keep their own.

`rateFrom: 'reverses.amount'` (optional) makes a reversal take the rate
its original stored, so the two cancel after a rate correction: a single-value
`lookup` with `deleteBehavior: 'restrict'`, then the amount there. A named
record in another currency or without a rate refuses the write, never a
fallback to `rateDate`; while named, its date and currency cannot change.
Removing or re-pointing `rateFrom` on a stored amount is destructive
(`home_amount_rate_source_changed`).

**A roll-up of home amounts.** A `sum` / `min` / `max` / `avg` `summary` over a
child's `'dynamic'` `currency` field, or over a child summary declared the same
way, declares `currencyMode: 'dynamic'`, no `defaultCurrency` (ADR-0144:
metadata never names the home currency, so never `'fixed'`). Such a
chain ends at a `currency` field: `defineStack` (`os validate`, the build)
refuses a cycle (a summary over itself included), `'dynamic'` on any other
roll-up, and any `currencyConfig` on a `count`. A roll-up keeps its own field permission.

```ts
// on project; expense.amount_home is a homeAmount.field
actual_cost: Field.summary({ summaryOperations: { object: 'expense', field: 'amount_home', function: 'sum' },
  currencyConfig: { currencyMode: 'dynamic' } }),
```

**A line in its parent's currency.** On a `master_detail` child, `currencyField`
may be `'<master_detail field>.<parent code field>'`: one hop (a `lookup` path
is refused) to the parent's `iso_4217_currency` field. The line stores no code:
a blank parent code refuses its amount (`ERR_CURRENCY_CODE_REQUIRED`), and the
code backfill refuses a path (write the parents' codes).

```ts
invoice: Field.masterDetail('invoice'), // on invoice_line
amount: Field.currency({ currencyConfig: { currencyMode: 'record', currencyField: 'invoice.currency_code' } }),
// on invoice; required on a sum/min/max/avg through that master_detail:
subtotal: Field.summary({ summaryOperations: { object: 'invoice_line', field: 'amount', function: 'sum' },
  currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } }),
```

Once a line follows it, the invoice's `currency_code` cannot change
(`VALIDATION_FAILED`; a first code over a blank one passes) until none does:
delete the lines and purge the recycle bin, or move them to another invoice.

### Unit of measure

<!-- os:check -->
```ts
import { Field } from '@objectstack/spec/data';

const fields = {
  uom: Field.text({ unitConfig: { unitMode: 'code' } }), // a unit code, no quantity
  weight: Field.number({ unitConfig: { unitMode: 'fixed', unit: 'KGM' } }),
  quantity: Field.number({ unitConfig: { unitMode: 'record', unitField: 'unit_code' } }),
  unit_code: Field.text(), // no `unitConfig` or `valueDomain` of its own
};
```

A unit is never free text, a picklist or an app unit object: it is
`unitConfig`, on a `number` field (a quantity) or on a `text` field no quantity
points at, and `unitMode` has no default. A record stores the code in exact
uppercase: a standard UN/ECE Rec 20 code (`H87` piece, `KGM` kilogram, `XBX`
box; `STANDARD_UNITS` in `@objectstack/spec/data`), or one the organization
adds to the platform's `sys_unit` in Setup (not under `'fixed'`). The write
refuses any other value (`ERR_UNIT_CODE_UNKNOWN`: `pcs`, `kg`, `C62`, `EA`) and
a quantity beside a blank code (`ERR_UNIT_CODE_REQUIRED`). `unitDimension`
(`'mass'`, `'count'`, …; `'record'` and `'code'`) limits the codes to one
dimension. The quantity stays a bare number. Convert free text stored earlier
with `os migrate unit-codes`.

`baseQuantity: { field, factorUsedField, factorField? }` (`'record'` only, same object):
each write of the quantity also stores it in its base unit in `field` (a `readonly`
`number` with a `scale` and its own `unitConfig`: `fixed` where every record has one base
unit, which sums and rolls up) and the factor used in `factorUsedField` (`readonly`,
`scale: 12` or none): 1.5 boxes of 200 store 300 pieces. The factor is the app's
`factorField` value, else 1 for the base unit, else the two units' ratio (one dimension; a
package unit has none); with none the write is refused (`ERR_UNIT_FACTOR_MISSING`), never
converted by 1. A unit change on a record that holds an app factor carries the new factor,
or `null` for the ratio. Earlier records: `os migrate recompute-base-quantities --object <name>` (`--apply` writes).
`field` follows the quantity's field permission as a home amount does; the factors and
unit codes keep their own.

### Lookup (One-to-Many)

<!-- os:check -->
```ts
import { Field } from '@objectstack/spec/data';

Field.lookup('price_book', { // on quote
  required: true,
  lookupFilters: [
    { field: 'is_active', operator: 'eq', value: true },
    // the record being edited: a field, or one lookup hop
    { field: 'valid_from', operator: 'lte', value: { $record: 'quote_date' }, orEmpty: true },
    { field: 'market', operator: 'eq', value: { $record: 'account.market' }, orEmpty: true },
  ],
});
```

**`{ $record: 'path' }`** is the whole `value`, never a member of an `in` /
`notIn` list. A path to one value pairs, like `orEmpty`, only with `eq`, `ne`,
`gt`, `lt`, `gte`, `lte`; one ending at a list (a multi-valued field; on an
action param also an `attachedOnRead` leaf declared `tags`) only with `notIn`.
A field's own filters resolve it in a record form and in a lookup cell of a
line grid that edits child records in place (an entry form's lines, a record
page's body table in edit, `record:line_items`), an action param's own
`lookupFilters` (objectstack-ui → Actions) in the dialog opened on one record;
every other picker host (inline edit, a related list, a bulk action) leaves it
out. In the grid the record is the line, unsaved cells included (started with
Add: its cells and the child's static defaults). A path through the line's
relationship to its parent reads the header as it stands on screen, unsaved
values included, on such a line too. **Empty value:** while the referenced value
is empty (an empty list too) or unreadable, the entry is dropped.
**`orEmpty: true`** also matches a candidate whose column is null. **Not
`dependsOn`:** the picker re-queries when a `$record` field changes; listing it
in `dependsOn` adds an equality filter (`quote_date = …`) on the referenced object. The picker only narrows the choice: a rule the save must
enforce belongs on the server too.

### Autonumber

The `format` is literal text interleaved with `{...}` tokens:

| Token | Renders | Example |
|:-|:-|:-|
| `{0000}` | The counter, zero-padded to that many digits. At most ONE slot. | `CASE-{0000}` → `CASE-0042` |
| `{YYYY}` `{YY}` `{MM}` `{DD}` `{YYYYMMDD}` | Generation date in the request's business timezone | `AD{YYYYMMDD}{0000}` → `AD202606170001` |
| `{field_name}` | Another field's value **on the same record** | `{plan_no}{000}` → `PLAN-001001` |

**The counter resets per "scope"**: everything rendered *before* the `{0000}` slot. `AD{YYYYMMDD}{0000}` restarts each day, `{plan_no}{000}` counts per parent; there is no reset config. A fixed prefix is one global counter.

1. **Every interpolated `{field}` must be `required: true`** and set before the record is created. An empty one makes generation *throw* (compile lint: a non-existent field is an error, an optional one a warning).
2. **Put a delimiter between adjacent variable tokens**: `{section}-{zone}{000}`, not `{section}{zone}{000}`, where `('AB','C')` and `('A','BC')` both render prefix `ABC` and share a counter.
3. **Pad width is a MINIMUM, not a cap.** `{000}` → `001`…`999`, then `1000`.
4. **Only known tokens are interpolated.** Date tokens are **case-sensitive**: `{yyyy}` parses as a `{field}` and renders **empty** (rule 1 applies). Only a spelling no field could have (`{ YYYY }`, `{YYYY-MM}`) is emitted **literally**.

## Choosing a type

Beyond `SKILL.md` § Field Type Selection:

- A yes/no flag is any `is_*`, `has_*`, "done?" or "active?". An unchecked box
  is a value. A box that must be checked (terms, consent) is the rule
  `{ name: 'terms', type: 'script',
  condition: { dialect: 'cel', source: 'record.accepted != true' }, message: 'Accept the terms.' }`.
  The `false` default also lands seeded or imported rows that omit the column on
  `false`, not a null that only looks unchecked.
- A dynamic default may also be `'NOW()'` or a CEL envelope. The console's
  create form shows, as it opens, the ones it can work out: `'current_user'` on
  a `user` field, and a CEL default such as `today()` or a date counted from
  another field, worked out again when a field it reads changes. `'NOW()'`, CEL
  `now()` and an expression that reads what only the server knows (`label()`,
  `current_user.can()`, working days) stay empty until the save. The form does
  not refill a field the person typed in or cleared.
- A record number nobody types (`REQ-0042`) is `autonumber`, never unique
  text: a person who sees only some rows cannot know which numbers are taken.

## Changing a field that has data

Beyond `SKILL.md` trap 1:

| Change | Existing DB on restart |
|-|-|
| add object / field / index | ✅ automatic |
| `storage: { notNull: true }` removed (relax `NOT NULL`) | ⚠️ **never auto-applied**: the drift is `category: 'needs_confirm'` (`relax_not_null`), so `os migrate apply` confirms it |
| `unique` re-scoped global → per-tenant | dev auto-heals; otherwise `os migrate apply` (`replace_unique_index`) |
| type / length change, drop field | `os migrate apply` (`--allow-destructive` for drops / tightenings) |
| rename a field | `renamedFrom: ['old_key']` on the new key: the sync carries the column's values |
| declared index removed, or its columns changed | `os migrate apply` (`--allow-destructive` when it drops, or rebuilds as `UNIQUE`) |

**`required` is the write contract**: the
engine refuses an insert that omits the value. The physical constraint is a
separate opt-in, `storage: { notNull: true }`, the one drift detection
compares. So tightening `required` on a deployed object is safe (existing null
rows stay readable); declaring `storage.notNull` over null rows is a
destructive migration, and is refused beside `requiredWhen`.

Tell-tale: `/meta` reports a field optional (no `required`, no `storage.notNull`)
but a write that omits it fails with a **raw driver error**, not a clean
validation 400: a stale `NOT NULL` column. Preview with
`os migrate plan`, reconcile with `os migrate apply`, or ratify the column
with `storage: { notNull: true }`.
