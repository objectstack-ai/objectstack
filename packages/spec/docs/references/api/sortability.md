# Sortability schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

[#10235] The per-column SORTABILITY projection served with object metadata —
the one signal a grid reads to decide whether a column header offers a sort
click, ruled 2026-08-23 (option A on #10235): the platform serves an explicit
signal, and no consumer re-derives "virtual ⇒ unsortable" from field type.

## Why a served projection, and why it is NOT an authorable key

The shipped grids offered sort clicks the platform cannot honor: a sort on a
`formula` column returned `asc` and `desc` in byte-identical order under a
200 (#6994's measurement), and since #9313/#10234 the same click is refused
loudly (`400 INVALID_SORT`) when the console persists it. The grid needs to
know *before offering the click* — but teaching it "formula means
unsortable" would re-implement the runtime's predicate one repo away, the
shadow-copy drift this ruling exists to end.

So the signal is COMPUTED at serve time from the same spec predicates the
runtime doors and the authoring linter already read, and served beside the
document on the `GET /meta/:type/:name` envelope. It is deliberately not a
key inside the document: `FieldSchema` is `strictObject`, so an undeclared
key on a served field is rejected by name — and declaring it would make it
AUTHORABLE, handing authors a switch the runtime does not read (the exact
declared-≠-enforced shape `resolveInjectedColumnProvenance`'s docblock
records as deliberately rejected).

## The category set, enumerated (closed against the runtime doors)

"Unsortable" is judged by what the two runtime doors —
`assertSortFieldsExist` (`@objectstack/metadata-protocol`, #6994) and
`assertOrderByIsMaterializable` (`@objectstack/objectql`, #7095) — actually
do with an `orderBy` over the name. Four verdicts are REFUSALS, and one
measured degradation is not refused; the projection covers all five, and
one more absence that is a fact about the CALLER, not the column (5.):

1. **Unknown name** — not a field of the object. Refused (`400
   INVALID_SORT`). Encoded as ABSENCE: the projection's domain is exactly
   the served field map plus the always-provisioned `id`, less any field
   the caller's own field permission withholds (5. — which removes nothing
   for every caller but a D4-exempt one), so a name with no entry has no
   platform sort behind it and gets no affordance.
2. **Dotted path** (`account.name`) — crosses into a related record no
   driver joins for. Refused. Encoded as absence too: entries are keyed by
   whole-column field names, and a dotted name can never appear as one.
3. **Virtual type** (`isVirtualSearchField` / `SEARCH_VIRTUAL_TYPES`
   — exactly `formula` today) — computed on read, no driver materialises a
   column. Refused at both doors. Encoded as `sortable: false` with
   `reason: 'virtual-type'`. This is the one per-field STORAGE refusal
   fact (6. is the author's), and it is judged by the same spec predicate
   the linter (`validate-sortable-fields`) and the search axis read — never
   by a local type list.
4. **Unprovisioned injected anchor** (`unprovisionedInjectedColumns`
   — the platform's own injected columns on an ADR-0015 `external` object,
   which registers them and provisions no storage). NOT refused: both doors
   key on `formula` alone, so the sort reaches the driver, finds no column,
   and is silently dropped — measured (#10474) as `asc` === `desc` under a
   200 while a real column reverses. The platform cannot *prove* the verdict
   either way (the remote table may genuinely carry a column of that name),
   so the entry stays `sortable: true` — the enforcement fact — and carries
   `caveat: 'unprovisioned-anchor'` so a consumer can choose a conservative
   affordance without re-deriving federation from the document.
5. **Withheld by the caller's field permission** (ADR-0106 D1/D4, #22250) —
   a field the caller's own field-level security marks unreadable. Refused
   for that caller by the data route's field guard (`403`: filtering or
   sorting on a hidden field would leak its values). Encoded as absence: no
   entry, whatever the caller's class — including a caller exempt from the
   object-schema mask (ADR-0106 D4: `manage_metadata`, `studio.access`,
   `setup.access`), who IS served the field in `item.fields` because
   authoring needs the whole definition. For every other caller the mask
   has already removed the field from `item`, so this is case 1's absence.
6. **Declared unsortable by its author** (`field.sortable: false`, #29896)
   — a stored column the author chose not to offer as a sort (a long text,
   an unindexed column on a large table). Refused at the INGRESS door
   (`assertSortFieldsExist`: `400 INVALID_SORT`) and on the stdio MCP
   `query_records` (`unofferedSortRefusal`, the same envelope), both of
   which judge it by THIS projection rather than by a second reading of the
   key. Encoded as
   `sortable: false` with `reason: 'author-declared'`. Only the literal
   `false` counts: a field with no `sortable` key (or `sortable: true`)
   keeps its storage verdict. A virtual field marked `sortable: false`
   keeps `reason: 'virtual-type'` — the storage fact is the stronger one.
   The engine door (`assertOrderByIsMaterializable`) does NOT judge it: that
   door answers "can a driver order by this column", and a stored column
   can be ordered by, so an in-process caller (a hook, a flow) keeps sorting
   by it. The key governs what the platform OFFERS — the list header, the
   Sort picker, the Data API and the MCP tools — not what the storage can
   do.

## Considered and deliberately NOT members

- `summary` / `autonumber` — the other two `COMPUTED_VALUE_TYPES`. They sort
  CORRECTLY (`summary` is an engine-maintained numeric column — `table.float`
  when #6924 measured it, an exact `table.decimal` on new tables since
  #16318's stated representation — and `autonumber` an engine-assigned
  `table.string`), which is exactly why virtuality is judged by the storage
  predicate and never by the write contract — widening would refuse the two
  types that work. ⚠️ The column TYPE is not what makes them sortable —
  having a PROVISIONED column is — which is why #16318's retype of the
  numeric family moved nothing in this projection.
- `encrypted` / `secret` / `json` / `vector` and the other heavy or masked
  types — every one has a stored column, neither door refuses an ORDER BY
  over one, and the drivers execute it. Marking them unsortable here would
  invent a refusal the runtime does not enforce: the mirror image of the
  declared-≠-enforced drift this signal exists to end. If any of them should
  be refused, that is a runtime-door decision first, and this projection
  follows it automatically through the shared predicate.
- `created_at` / `updated_at` on an object that opted out of audit injection
  (`systemFields: false`): the ingress gate hard-admits both names, but no
  column is provisioned. They are simply absent from the served field map,
  so they get no entry — the projection is allowed to be NARROWER than the
  gate where the gate itself is known to degrade.

## Contract for consumers (the objectui grid is the first)

Offer a sort affordance on a column iff the projection has an entry for the
column's field name and that entry says `sortable: true`. Absence means "no
platform sort behind this name" — never "assume sortable". Do not recompute
any of this from field `type` client-side; the verdicts here are derived
from the same predicates the runtime enforces with, which is the whole
point (the same "derived verdict — do not recompute" contract the
protection envelope's `editable` carries).

> **Source:** `packages/spec/src/api/sortability.zod.ts`

## TypeScript Usage

```typescript
import { FieldSortabilitySchema, ObjectSortabilitySchema } from '@objectstack/spec/api';
import type { FieldSortability, ObjectSortability } from '@objectstack/spec/api';

// Validate data
const result = FieldSortabilitySchema.parse(data);
```

---

## FieldSortability

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sortable** | `boolean` | ✅ | Whether the platform honors an ORDER BY over this field. `false` means the runtime REFUSES the sort (`400 INVALID_SORT`) — render no sort affordance. `true` means the sort is accepted; see `caveat` for the one accepted-but-degradable case. A derived verdict: do not recompute it from field `type` client-side. |
| **reason** | `Enum<'virtual-type' \| 'author-declared'>` | optional | Present exactly when `sortable` is false, naming why. `virtual-type`: the field's type is virtual (computed on read, no stored column), so no driver materialises anything to ORDER BY. `author-declared`: the field declares `sortable: false`, so the Data API refuses a sort on it although a column is stored. |
| **caveat** | `'unprovisioned-anchor'` | optional | Present only with `sortable: true`: the field is a platform-injected anchor on an ADR-0015 `external` object with no storage provisioned behind it. The runtime accepts the sort, but when the remote table carries no such column the ORDER BY is silently dropped (asc === desc under a 200). Consumers may choose a conservative affordance for these entries. |


---

## ObjectSortability

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **fields** | `Record<string, { sortable: boolean; reason?: Enum<'virtual-type' \| 'author-declared'>; caveat?: 'unprovisioned-anchor' }>` | ✅ | Verdict per sortable-addressable column, keyed by field name. The domain is the served field map plus the always-provisioned `id`, less any field the caller's own field permission withholds: a caller exempt from the object-schema mask (ADR-0106 D4) is served such fields in `item` and gets no entry for them; for every other caller the served map already excludes them. A name absent from this map (an unknown field, a dotted path, an unprovisioned audit column, a field the caller may not read) has no platform sort behind it and must get no sort affordance. |

### Nested Shape: `ObjectSortability.fields[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sortable** | `boolean` | ✅ | Whether the platform honors an ORDER BY over this field. `false` means the runtime REFUSES the sort (`400 INVALID_SORT`) — render no sort affordance. `true` means the sort is accepted; see `caveat` for the one accepted-but-degradable case. A derived verdict: do not recompute it from field `type` client-side. |
| **reason** | `Enum<'virtual-type' \| 'author-declared'>` | optional | Present exactly when `sortable` is false, naming why. `virtual-type`: the field's type is virtual (computed on read, no stored column), so no driver materialises anything to ORDER BY. `author-declared`: the field declares `sortable: false`, so the Data API refuses a sort on it although a column is stored. |
| **caveat** | `'unprovisioned-anchor'` | optional | Present only with `sortable: true`: the field is a platform-injected anchor on an ADR-0015 `external` object with no storage provisioned behind it. The runtime accepts the sort, but when the remote table carries no such column the ORDER BY is silently dropped (asc === desc under a 200). Consumers may choose a conservative affordance for these entries. |


---

