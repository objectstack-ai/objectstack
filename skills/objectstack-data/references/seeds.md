## Seed Data & Fixtures (`defineSeed()`)

`check:skill-examples` skips every `defineSeed` block here: each seeds an object imported from the app's object files.

> The factory is `defineSeed` — **not** `defineDataset`, the unrelated
> analytics semantic layer (`@objectstack/spec/ui`).

> ⛔ `sys_organization` is platform-bootstrapped — never a seed target; the
> deployment posture decides how many exist (`rules/security.md`
> § Multi-tenancy).

### Quick start

```ts
import { defineSeed } from '@objectstack/spec/data';
import { Status } from '../objects/status.object';

export const statusSeed = defineSeed(Status, {
  externalId: 'code',
  mode: 'upsert',
  records: [
    { code: 'active',   label: 'Active' },
  ],
});

export const SeedData = [statusSeed];
```

### `Seed` fields

| Field | Default | Purpose |
|:-|:-|:-|
| `object` | derived | Auto-set from `objectDef.name` |
| `externalId` | `'name'` | Stable business key every mode matches on (below) |
| `mode` | `'ignore'` | Import strategy (below) |
| `columns` | — | Per-column write policy (below) |
| `env` | `['prod','dev','test']` | Environments where the seed loads |
| `locale` | — (every locale) | BCP-47 tags it loads for; a locale no set of the object names gets none |
| `fallback` | — | `true` on ONE `locale` set per object: also loads for a locale no set names |
| `sample` | — | `false`, the only value: rows the app needs (below). Omit for sample data |
| `dependsOn` | — | Objects it loads after (below) |
| `records` | — | `Partial<Record<keyof object.fields, unknown>>[]` |

A `seed` saved at runtime names its `object` itself. One that resolves to
nothing is refused: `422 INVALID_METADATA` at `object`, "which is not defined".
Correct the name to the object's full name (`crm_lead`, not `lead`) or create
the object first: a draft of it is enough for a draft seed; a live seed needs
it published.

### Import modes

| Mode | Behavior | Use for |
|:-|:-|:-|
| `ignore` | Insert a missing row, leave a matched row as is. | Data the customer owns |
| `upsert` | Insert if missing, unless purged (below); every replay writes declared columns back. | Reference data kept current |
| `update` | Update only existing rows. | Patching existing config |

`insert` / `replace` are refused (every replay re-inserted each record). With
no single natural key, keep the default mode and set a composite `externalId`
(`['team', 'project']`), or `'id'` when the records carry their own ids.

An `update` patch may set columns the seeding dataset leaves unset, or run over
an `ignore` dataset's rows. A column an `upsert` or another `update` dataset
also sets on that key: set it in one only, or (not `secret` / `password`) to one
value in both, else the load refuses the later record where it compares them
(`seed-record-key-repeated`).

A seed replays on each boot, install and re-publish. Only a publish re-inserts
a keyed row a person deleted; `seed-replayer` with `{ reseed: true }` restores
it.

### Rows the app needs — `sample: false`

```ts
defineSeed(ErpSettings, { sample: false, records: [{ name: 'default' }] });
```

For rows the app cannot work without: settings, a default plan a hook reads.
Any other dataset is sample data: it goes when an administrator purges an
installed app's sample data, and no upgrade then inserts a sample row,
`upsert` included, until the sample data is loaded again. Rows with the key
stay, and load on that upgrade and on an install without sample data.

- The dataset's object must be one its own package defines: `os validate` /
  `os build` and the install refuse the key on any other object.
- Link a needed row only to needed rows: `os validate` warns about a link to a
  sample row.
- A server older than the key loads no seed data of the package and ignores
  `engines.platform`. Declare the needed release as a range
  (`engines: { platform: '>=X.Y.Z' }`) and name it in the release notes too.

### Columns the app owns — `columns.FIELD.applyOn`

For a column a job or an admin advances after the first load, declare
`columns: { status: { applyOn: 'create' } }`: written when the seed creates the row, left as the row
holds it on every replay (`update` never writes it).
Each key must be a field of the object or an injected system column —
`defineSeed` refuses one that is not. Same values and meaning as an import
mapping entry's `applyOn` (objectstack-api).

### `externalId` selection

**Never use `id`** for generated UUIDs — they
differ across environments.

Every record carries a value for each `externalId` field. One left blank (no
value, `null` or `''`; whitespace is a value) fails `os validate` / `os build`
and is refused at load in every mode: the result names the object, record
index, field and fix, and the other records still load.

Externally sourced rows key on `'external_id'`.

### Relationship references

For a reference field (`lookup`, `master_detail`, `user`, `tree`), supply the
target record's **natural key**. The loader resolves it, and a reference to
another object orders the load: a child loads after its parent however the
array lists them (array order only breaks ties). A `tree` parent is a row of
the same dataset and may come after its child.

> If a lookup value matches no natural key, the loader falls back to
> resolving it as the target's `id`. Rely on it only for records you didn't
> seed.

```ts
const contacts = defineSeed(Contact, {
  externalId: 'email',
  records: [{
    email: 'john@acme.example.com',
    account: 'Acme Corporation',
  }],
});
```

A `beforeInsert` hook reading a seeded object no lookup links to needs
`dependsOn: ['crm_rating_band']` (object names). Naming the dataset's own
object, one no dataset of the load seeds (misspelt, or `env`/`locale`-scoped
out), or a cycle refuses the whole load; nothing is written.

**Seed rows obey the object's validation rules** (all but `state_machine`); a
refused row never lands. `os validate` / `os build` exit 1 (`--json` too) on
each record a rule refuses, naming its location (`data[0].records[1]`), object,
index and rule. Only text, number, boolean and single-select literals (or a
field absent or `null` with no default) decide a rule. Anything else it reads
(a date, JSON, multi-valued, reference or CEL value, `''`, a formula or
roll-up field), a `beforeInsert` hook on the object or an `update` set leaves
it counted, never refused: the load judges it, and `os verify` fails on each
dropped row. One reading a parent roll-up
(`record.invoice.amount_paid`) sees the total earlier rows left, so children
must fit in record order. ⛔ Never seed the roll-up: a seeded `amount_paid` is
never stored (a warning per dataset); the child rows compute it.

### Dynamic values (CEL)

Any field value may be a CEL expression evaluated at install time against
a single per-load pinned `now`. Never `new Date()`: it ships the author's
clock to every customer.

```ts
import { cel } from '@objectstack/spec';

defineSeed(Opportunity, {
  records: [{
    name: 'Acme Q3 Renewal',
    close_date: cel`daysFromNow(45)`,
    created_at: cel`now()`,
    owner_id: cel`os.user.id`,   // installer
    organization_id: cel`os.org.id`,
  }],
});
```

Scope: `os.user`, `os.org`, `os.env`. Functions and contract:
**objectstack-formula**.

**Determinism gate:** two `os build` runs with no source change must
produce byte-identical `dist/objectstack.json`.

### Seed best practices

In TypeScript use `defineSeed()`, never `SeedSchema.parse()`: it loses compile-time field checks.

A seed row passes the same field
validation as a user's insert; a refused value drops the row its siblings point at.
`os validate` / `os build` refuse such a value first, at the record's field.
So never mask or placeholder a sample value: no `138****4207`,
`***`, `XXX`, `N/A`, `—`, `TBD`. Invent a plausible well-formed one — `+86 138
0013 8000` for a `phone`, `liyy@example.com` for an `email`,
`https://example.com/a` for a `url`; a `select` value is an option `value`,
never its label. Never downgrade a field type (an `address` to `text`) to make a
seed load.

### A file that keeps arriving: a named import mapping

<!-- os:check -->
```ts
import { defineMapping } from '@objectstack/spec/data';

defineMapping({
  name: 'purchase_order_file', targetObject: 'purchase_order',
  mode: 'upsert', upsertKey: ['order_no'],
  fieldMapping: [{ source: 'Order No.', target: 'order_no' }],
  children: [{
    targetObject: 'purchase_order_line', absentLines: 'delete',
    fieldMapping: [{ source: 'Product', target: 'product' }],
  }],
});
```

Register it in `defineStack({ mappings })`. `POST /api/v1/data/:object/import` applies it
with `mappingName` and writes only the columns it maps.

- `children` (one): each file row is one line; a row that fills no document column, or
  repeats its key, belongs to the document above. The lines' object has a `master_detail`
  to the document. A document is written with its lines or not at all.
- `absentLines: 'delete'`: required with `upsert` and `update`, refused with `insert`. The
  file's lines replace the stored ones (a document with no line in the file keeps its own),
  so the lines' object is `sharingModel: 'controlled_by_parent'`.
- `blankKeyFields: ['customer']`: a row blank in that `upsertKey` field matches only a
  record blank there (the price for everybody); without it an upsert creates the row again
  at every import. ⛔ Not a field the object fills itself on create (a default, an
  `autonumber`, `owner_id`): that upsert is refused.
- An `upsertKey` that is `unique: 'company'` on the object is matched among the
  records of the row's own company.
