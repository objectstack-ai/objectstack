# ADR-0079: The record display-name contract — `nameField` is the one canonical primary-title pointer

**Status**: Accepted — implemented. **This file is a RETROACTIVE RECONSTRUCTION written 2026-08-08**, not a contemporaneous record; see [Provenance](#provenance-read-this-before-citing-this-file) before you cite it. · **Amended** (2026-11-04, [#29506](https://github.com/objectstack-ai/objectstack/issues/29506), ruling of record [`6574393684`](https://github.com/objectstack-ai/objectstack/issues/29007#issuecomment-6574393684) on #29007, letter B) — `title-format-retired` is an error since PR #29499; see the note under D3.
- **Decided**: 2026-06-28 (the decision), reconstructed 2026-08-08 (this file)
- **Reconstructed by**: #6634
- **Implemented by**: [#2434](https://github.com/objectstack-ai/objectstack/pull/2434) (foundation — `nameField` + resolver), [#2458](https://github.com/objectstack-ai/objectstack/pull/2458) (designate-only provisioning at the registry seam), [#2463](https://github.com/objectstack-ai/objectstack/pull/2463) (the author-time gate)
- **Builds on**: [ADR-0078](./0078-no-silently-inert-metadata.md) (author-time completeness must not be cloud-only), [ADR-0061](./0061-record-search-architecture.md) (`$search` field resolution reads the display field)
- **Precedent for**: [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md) (`compactLayout` → `highlightFields` follows this ADR's alias mechanics "exactly"), [ADR-0098](./0098-pinyin-search-companion-column.md) (the search companion column is fed by this ADR's resolved display field)
- **Consumers**: `@objectstack/spec` (`data/display-name.ts`, `data/object.zod.ts`, `data/search-fields.ts`, `ai/solution-blueprint.zod.ts`), `@objectstack/objectql` (registry materialization seam, `$search` expansion, search companion), `@objectstack/metadata-protocol` (REST `$searchFields` ingress gate), `@objectstack/lint` (`validate-record-title`, `data-model-rules` R9), `@objectstack/platform-objects` and the first-party plugins/services (41 explicit `nameField:` designations), the `objectstack-data` / `objectstack-formula` skills
- **Addenda**: [2026-10-18 (#24197) — a formula title reads one hop through a reference, and is not sortable or searchable](#addendum-2026-10-18-24197--a-formula-title-reads-one-hop-through-a-reference-and-is-not-sortable-or-searchable)

---

## Provenance — read this before citing this file

**This file was written on 2026-08-08, roughly six weeks after the decision it
records, by reading the code that cites it.** It is a reconstruction. Treat its
*emphasis and phrasing* as this author's, and its *content* as evidence-backed
but second-hand.

Three facts make that disclosure necessary rather than decorative:

1. **The decision is real and contemporaneous; only this file is late.** It was
   taken on 2026-06-28 and implemented across three PRs in two days
   (#2434 / #2458 / #2463). Nothing here is being decided now.

2. **A contemporaneous record exists — in a different repository.** #2434's
   own description ends: *"ADR: `objectstack-ai/cloud`
   `docs/adr/0079-record-display-name.md`."* The decision record was authored
   in the sibling `cloud` repo while every consumer of the decision was built
   here. That is why `docs/adr/0079-*` has never existed in this repo's
   history — not a loss, a **cross-repo split**. This file deliberately reuses
   the original's slug (`record-display-name`) so the two are recognisably one
   record.

   ⚠️ **The reconstruction could not be checked against that original.** The
   `cloud` repo was not reachable from the session that wrote this file. Where
   this document and the cloud original differ, **the cloud original is the
   decision** and this file is the bug — say so in an issue and this file gets
   corrected.

3. **Why write it here at all, rather than a pointer.** 77 files in *this*
   repo cite `ADR-0079` (measurement in #6634), and every other `ADR-NNNN` they
   cite resolves to `docs/adr/` *here*. A reader who follows the convention
   lands on nothing. A pointer to a repo most readers of this one cannot open
   is not an improvement on nothing; the decision has to be *readable* at the
   end of the citation.

**What is reconstructed vs. what is quoted.** Every clause in
[Decision](#decision) is traceable to a citing site, quoted or cited by
`file:line`. The [Context](#context) section is inference from the
implementation and the three PR descriptions. [What this
reconstruction does NOT settle](#what-this-reconstruction-does-not-settle) is
the honest residue: places where the 77 citing sites are silent, or where they
use one word for two different states. Those are **not** decided here.

---

## Context

A record's human name — what shows on a card, a lookup chip, a breadcrumb, an
approval notification, a search result — was, before this decision, a
render-time guess. Two object-level keys competed (`displayNameField`, a
render-only `titleFormat` template), neither was required, and consumers each
re-derived a title from whatever they found.

That is the ADR-0078 failure shape applied to identity: an object with no
resolvable title parses, "renders", and reports success — and every record it
holds is anonymous. The cost is asymmetric for an AI author, which is the
argument ADR-0078 makes in general and which lands hardest here, because the
symptom (records displaying as raw IDs) appears only in a UI a build never
opens.

The specific defects the implementation names:

- **`titleFormat` is unqueryable by construction.** It is a render-only
  template. `packages/lint/src/validate-record-title.ts` states the
  consequence: *"titleFormat is a render-only template the server cannot return
  or query"*. A title the server cannot return cannot be sorted on, searched,
  or sent in a notification body — so a title expressed only as a template is
  not a title, it is a client-side decoration.
- **A guessed title cannot be relied on by the layers underneath the UI.**
  `$search` expansion, the REST `$searchFields` ingress gate, the pinyin search
  companion column, and approval/notification display enrichment all need *one*
  answer to "what is this record called", computed the same way at every seam.
- **Two spellings, no canon.** `displayNameField` existed; nothing said it was
  the authority, and nothing stopped a third spelling appearing.

---

## Decision

### D1 — A record's title is a structural invariant, not a render-time hint

Every object has exactly **one** primary title field, and it is a **real stored
field** — `text`-ish, `autonumber`, or a `formula` whose result type is `text`.
Not a template, not a client-side composition.

> "A record's human title is a STRUCTURAL INVARIANT: every object has exactly
> one primary title field, which is a real STORED field (text / autonumber /
> formula whose result is text)."
> — `packages/spec/src/data/display-name.ts`

### D2 — `nameField` is canonical; `displayNameField` is a deprecated alias

`nameField` is the object-level pointer to the primary title field.
`displayNameField` is **accepted as a parse-time alias**, never as a second
contract:

- `ObjectSchema.parse` / `.safeParse` / `.create()` copy `displayNameField` onto
  `nameField` when `nameField` is absent
  (`normalizeNameFieldAlias`, `packages/spec/src/data/object.zod.ts#normalizeNameFieldAlias`,
  installed on the parse path at `packages/spec/src/data/object.zod.ts` and reached by `create()` at
  `packages/spec/src/data/object.zod.ts`).
- **Both keys are preserved on the parsed output** — deliberately, for
  cross-repo consumers and older tests that still read the old spelling
  (`packages/spec/src/data/object.zod.ts#displayNameField`).
- The schema's own text marks the direction: `displayNameField` describes
  itself as `[DEPRECATED → nameField]` (`packages/spec/src/data/object.zod.ts#nameField`).

This is the alias mechanic ADR-0085 later adopted verbatim: *"Mechanics follow
ADR-0079's `displayNameField → nameField` precedent exactly: `compactLayout` is
accepted as a parse-time alias, copied onto `highlightFields`, both preserved on
output, describe marks the old key deprecated."*
(`docs/adr/0085-object-semantic-roles-over-surface-hint-blocks.md`)

### D3 — `titleFormat` is retired in favour of `nameField`

> **Amendment (2026-11-04, #29506).** The diagnostic is no longer advisory.
> Under the ruling of record on #29007 (6574393684, letter B), PR #29499
> (`3557366c02`) made `title-format-retired` an **error**: the metadata save
> gate (`422 INVALID_METADATA` on an active save, a draft promotion and a
> restore) and `os validate` / `os build` / `os lint` refuse an object that
> declares `titleFormat`, and the fix is `nameField`. The key is refused, not
> removed: the schema still parses it, so a stored object that carries it keeps
> loading and reading until its next save. The decision below stands; the
> "deprecated and lint-warned" and "advisory, not an error" sentences and their
> citation describe the code before #29499, and D8's "never errors" no longer covers this rule
> (`packages/lint/src/validate-record-title.ts`, `validateTitleFormatRetired`).

`titleFormat` is deprecated and lint-warned, and an explicit `nameField` takes
precedence over it. It **still parses** — existing metadata keeps loading — so
the diagnostic is advisory, not an error:

> "`title-format-retired` — flags an object that declares a `titleFormat`. That
> key is a render-only template the server can neither return nor query;
> ADR-0079 retires it in favour of `nameField`. The schema still parses it
> (existing metadata keeps loading), so this is advisory, not an error."
> — the #2463 changeset (`.changeset/adr-0079-record-title-gate.md`, since
> consumed by the release)

**Migration is stated, not left to the author**: a single-field title becomes
`nameField: '<field>'`; a **composite** title that must be queried (matched by
an import, sorted, searched) becomes a stored computed field (a non-formula
field with an `expression`, written on write), designated as the `nameField`,
the remedy addendum item 9 states for sort and search and ruling record
6308445871 extends to import; a `formula` field with `returnType: 'text'`
designated as the `nameField` stays legal for a title shown for display only
(`packages/lint/src/validate-record-title.ts`; the worked example is
`content/docs/data-modeling/formulas.mdx`).

### D4 — One resolution order, shared by every consumer

    nameField  ??  displayNameField  ??  deterministic derivation

An **explicit pointer is honored even when the field it names is not
title-eligible** — the author asserted it, and eligibility gates *derivation*
only (`display-name.ts:resolveDisplayField`).

Derivation, restricted to title-eligible fields, is ranked:

1. name-ish **exact**, in priority order — `name` > `title` > `subject` >
   `label` > `full_name` > `display_name` (so `name` beats `title` regardless of
   declaration order);
2. name-ish **affix** — `*_name` / `*_title` / `name_*`, by declaration order;
3. the **first** title-eligible field by declaration order.

The two runtime seams that consume it compute it identically, and each says so
where it does:

- `packages/objectql/src/engine.ts` — *"[ADR-0079] `nameField` is the
  canonical primary-title pointer; `displayNameField` is the deprecated alias
  (still honored)"*, feeding `expandSearchToFilter`.
- `packages/metadata-protocol/src/protocol.ts` — *"[ADR-0079] Same
  precedence the engine's search expansion applies"*, feeding the REST
  `$searchFields` ingress gate.

That duplication is intentional and is the point: **one precedence, asserted at
both seams, so the request gate and the query engine cannot drift.**

### D5 — Title eligibility is a fail-closed allowlist

Eligible: `text`, `textarea`, `email`, `url`, `markdown`, `html`, `richtext`,
plus `formula` when its result type (`returnType`, or `valueType` for
cross-repo compatibility) is `text`. Everything else is ineligible, and an
**unknown/new field type is ineligible by default** — a positive allowlist, so
a field type added later cannot silently become a title
(`display-name.ts:TITLE_ELIGIBLE_TYPES` / `isTitleEligible`).

Two judgement calls are recorded rather than left implicit:

- **`email` is eligible, `phone` is not.** *"`phone` is deliberately excluded (a
  phone number is not a title); `email` IS eligible (commonly the human handle
  on identity-ish objects)"* (`packages/spec/src/data/display-name.ts`).
- **`autonumber` is a valid primary but is never *derived*.** *"an autonumber is
  a valid primary only when an author points at it explicitly … not something we
  silently pick"* (`packages/spec/src/data/display-name.ts`).

### D6 — A record never renders as "Untitled"; the floor is `Record #<id>`

`resolveRecordDisplayName` returns the value at the resolved field, and falls
back to a stable `Record #<id>` — *"NEVER a bare 'Untitled'"*
(`packages/spec/src/data/display-name.ts#viewTitleField`). A view may override the object's choice for one
render via `viewTitleField` (e.g. a list view labelling rows by another column);
that override is per-render and does not change the object's title.

### D7 — Provisioning is designate-only at the materialization seam

`SchemaRegistry.registerObject` runs `provisionPrimary(schema, { synthesize:
false })` — for **owned** objects only, after `applySystemFields`
(`packages/objectql/src/registry.ts`).

- Where a title-eligible field already exists, `nameField` is **designated** —
  so it is reliably populated for normal / user-built / AI-built objects.
- Where nothing is eligible, the object is left **exactly as-is**. No `name`
  column is synthesized here, because that is a schema migration on dozens of
  title-less system tables.
- **Extensions must not redesignate the owner's title** — hence owned-only.

The `synthesize: true` half of `provisionPrimary` exists and guarantees a
primary by adding a `name` text field, but is deliberately **not** wired at this
seam (#2434's "Staged (deliberate)" section, kept as the `TODO(ADR-0079)` that
#2458 then resolved in the designate-only direction).

### D8 — The author-time gate is advisory by design

> **Amended (2026-11-04, #29506).** `title-format-retired` is an error since #29499; see the
> amendment under D3. This section's "never errors" and its quotation now describe `title-unresolvable` alone.

`@objectstack/lint`'s `validate-record-title` reports two warnings —
`title-format-retired` (D3) and `title-unresolvable` (`objectTitleCompleteness`
returns `status: 'none'`) — and **never errors**:

> "Both are warnings: the auto-provision transform and the id floor mean a green
> build never ships a fully title-less object."
> — `packages/lint/src/validate-record-title.ts`

It runs on `os build` / `os validate` / `os lint`, the MCP authoring surface and
hand authoring — *not* only on the cloud graph-lint path. That is ADR-0078's
"not cloud-only" principle applied
(`packages/lint/src/validate-record-title.ts`, `packages/lint/src/authoring-rules.ts`).

### D9 — There is exactly one title pointer; a second is not a tolerable alias

`primaryField` was read as a title pointer by two lint rules and was **removed**,
not declared, in #6326. The reasoning is recorded at
`packages/lint/src/data-model-rules.ts`:

> "The maintainer ruled remove, not declare: `nameField` is ADR-0079's one
> canonical title pointer and a second parallel pointer contradicts 'one Zod
> source per metadata type' (Prime Directive #7). Do not reintroduce it as a
> tolerated alias — a consumer-side `??` for a key the producer rejects is
> exactly the second de-facto contract Prime Directive #12 bans."

Note the asymmetry with D2, because it is the whole distinction: a **producer-
side, parse-time, both-keys-preserved** alias with a stated deprecation
(`displayNameField`) is the sanctioned migration mechanic; a **consumer-side
`??`** for a key the schema rejects (`primaryField`) is a banned second
contract. Same-looking code, opposite verdicts.

### D10 — Downstream: the name field leads the search set by ORDERING only

Search-adjacent consumers read the resolved display field, but it does not
buy the field an exemption from their own exclusion rules. `$search` field
resolution leads with the display field **as ordering, never as membership**
(`packages/spec/src/data/search-fields.ts`, #4483) — the concrete failure
that forced the distinction being D7's designate-only pass setting `nameField:
'id'` on tables whose only textual column is the primary key, which had turned
`$search` into a substring scan over the primary key. The ADR-0098 pinyin
companion column likewise takes *only* the resolved display field as its source
(`packages/objectql/src/search-companion.ts`, `packages/objectql/src/search-companion.ts`).

---

## Status of the surface today (2026-08-08)

| Key | Spec status | Ledger (`packages/spec/liveness/object.json`) |
|:---|:---|:---|
| `nameField` | canonical, `.optional()` | `live` — "ADR-0079 canonical record-title pointer" |
| `displayNameField` | deprecated alias, still parsed and preserved | `live` — "still read by objectui RecordDetailView + `resolveDisplayField` back-compat" |
| `titleFormat` | deprecated, still parsed, lint-warned | `live` — "objectui (`{{record.field}}` interpolation)" |

41 first-party objects across `platform-objects`, the plugins and the services
carry an explicit `nameField:` with an `[ADR-0079]` comment.

---

## What this reconstruction does NOT settle

These are places where the 77 citing sites are **silent, or use one word for two
states**. They are recorded as open, not resolved by this file. Deciding any of
them needs a maintainer, and — for the first three — probably the cloud original.

1. **When, if ever, does `nameField` become required?** #2434 recorded "No hard
   `.refine()` requiring a title (would reject existing metadata)" and
   `packages/spec/src/data/object.zod.ts` still says *"Optional at the schema level for now
   (a hard required-refine is staged)"*. Two months on, "staged" names no
   trigger and no criterion. Nothing in the tree says what would make it fire.

2. **When is the `displayNameField` alias retired?** Its own precedent argues
   for a deadline and does not have one: ADR-0085 copied this alias mechanic for
   `compactLayout`, ran it for *"one deprecation window"*, and retired it in
   framework#2536. `displayNameField` has run since 2026-06-28 with no window
   declared, and the ledger records a live cross-repo reader (objectui
   `RecordDetailView`), so retiring it is a cross-repo change, not a local one.

3. **"Retired" is used for a key that is still live.** D3's citations call
   `titleFormat` *retired*; the liveness ledger records it `"status": "live"`,
   the schema parses it, and objectui still interpolates it. Under ADR-0049's
   enforce-or-remove vocabulary "retired" normally means *gone*. Here it means
   *deprecated, lint-warned, still parsed, still read cross-repo*. The citations
   are consistent with each other about the behaviour and inconsistent about the
   word.

4. **`code` is name-like to lint and not to spec.** `packages/lint/src/data-
   model-rules.ts`'s `NAME_LIKE_FIELDS` includes `code`; spec's derivation
   set (`display-name.ts:NAME_ISH_EXACT`) does not. So an object whose only
   name-ish field is `code` passes lint's R9 "has a title face" check while
   `resolveDisplayField` will not derive `code` as its title (it may still be
   picked by tier 3, as the first title-eligible field — but by a different rule
   and a different priority). Whether the two sets are meant to be the same set
   is not stated anywhere; this reconstruction does not assume they are.

---

## Alternatives considered

Reconstructed from what the implementation rejected; not an exhaustive record of
the 2026-06-28 discussion.

- **Keep `titleFormat` as the composite-title mechanism.** Rejected: a template
  the server can neither return nor query cannot be sorted, searched, or put in
  a notification. Composite titles are expressible without it, as a text formula
  field designated `nameField` (D3), which the server *can* return and query.
- **Require `nameField` immediately (hard `.refine()`).** Rejected as staging,
  not on the merits — it would reject metadata that already exists (#2434). See
  open question 1.
- **Synthesize a `name` column wherever no title is derivable.** Rejected at the
  registry seam: it is a DB migration on every title-less system table. The
  capability is kept behind `provisionPrimary`'s `synthesize` option for
  authoring-time use (D7).
- **Let each consumer derive a title for itself.** Rejected implicitly by
  building one shared pure module and having both search seams assert they use
  the same precedence (D4). The alternative is drift that shows up as a request
  gate and a query engine disagreeing about what is searchable.
- **Accept `primaryField` as an additional tolerated alias.** Rejected
  explicitly by the maintainer in #6326 (D9).

---

## Addendum (2026-10-18, #24197) — a formula title reads one hop through a reference, and is not sortable or searchable

Records ruling 6245544505 (letter A, direction (a), on `objectstack-ai/cloud#2925`),
shipped by #24274 (`d537a318b`) and #24307 (`1bf5f6e17c`). It states what is on
`main` after those two changes and decides nothing more; no section above is edited.
The ruling, verbatim:

> The formula read path preloads one hop of the referenced fields a formula
> names (page-batched, as validation rules do); lint admits one hop and refuses
> two; a title formula over lookups sorts and searches by its stored value or is
> declared unsortable — written as an ADR-0079 note.

**The read path** (`find`, `findOne`, and the insert and update responses;
`packages/objectql/src/engine.ts`):

1. A formula field reads ONE hop through a reference field (`lookup`,
   `master_detail`, `user`, `tree`), as `record.FIELD.RELATED`. The read path
   preloads the related fields the formula names once per page, with one batched
   read per reference field and never one per row, under the reader's own
   permissions.
2. A related record that is missing, or that the reader may not read, leaves the
   formula `null` with a reported reason, never a computed fallback; the reason
   does not say which of the two held. An empty reference is not a missing
   record: the formula is evaluated over the empty value.
3. A second hop, and a reference read both through and as a plain value, are
   refused by the lint (`traversal-multi-hop`, `traversal-bare-and-traversed`)
   and read `null` with the same reason at run time. A related object's own
   formula that reads a hop of its own reads `null` when it is itself read as a
   hop.
4. Field-level security on the carrying object's own reference column does not
   stop the hop: formulas are computed before the field mask is applied to the
   result, as for any own column a formula reads. The control for a related name
   a reader may not see is field-level security on the formula field itself.

**Hook bodies** (`packages/runtime/src/sandbox/body-runner.ts`, the hook face):

5. `ctx.title()` evaluates the object's title formula over the in-flight record
   state the hook fires on, and serves its one hop the way a read does: one
   batched read per reference field, on the body's own `ctx.api` channel. That
   is the channel's identity (SYSTEM under `runAs: 'system'`) and its open
   transaction's connection. So a title over lookups names the related records
   the in-flight foreign keys point at, and a related record that channel may
   not read, a missing one, or a second hop leaves the title `null`, as the REST
   read of the same record shows no title.
6. A channel that cannot read (a `runAs: 'user'` hook whose trigger resolved no
   user) serves no hop: a title over the record's own columns resolves, and a
   title over a reference answers `null`.
7. Field-level security on the title field itself is not applied to
   `ctx.title()`.
8. `ctx.title('FIELD')` answers the related record's title exactly as its
   `findOne` served it, that record's own one-hop title included.

**Sort and search — the ruling's "declared unsortable" arm:**

9. A formula value, a composite title over lookups included, is stored nowhere;
   it is computed on each read. A sort by it is refused (`400 INVALID_SORT`). A
   search cannot reach it: a request's `searchFields` naming it is refused
   (`400 INVALID_FIELD`), a `searchableFields` entry naming it is dropped, and
   the auto-default search set never includes it. An object that needs to sort
   or search by its composite title must store the value in a field of its own,
   written when its sources change.

**What this qualifies above, without editing it:**

- The first bullet of [Alternatives considered](#alternatives-considered) says a
  text formula `nameField` is something the server *can* return and query. For
  a title formula over lookups, the server returns it (items 1 and 5) but cannot
  sort or search by it (item 9).
- D1 lists a text `formula` among the "real STORED" title fields. It is a
  declared field of the object, but no column holds its value (item 9).
- The surfaces this addendum describes are the engine read path and the
  hook-body title accessor. It makes no statement about any other consumer of
  a record's title.

---

## Addendum (2026-12-27, #46116) — a stored computed field reads its one hop with the platform's rights

Records ruling
[8116174726](https://github.com/objectstack-ai/objectstack/issues/46116#issuecomment-8116174726)
on #46116. Items 1 to 4 of the addendum of 2026-10-18 keep governing
`formula` fields; no section above is edited.

1. A stored computed field (a field that is not a `formula` and declares an `expression`) reads its
   one hop with the platform's rights on every write that computes it: create, update by id, update
   by condition, import, flow, and `os migrate stored-expressions`. The stored value is a fact of the
   record, as a roll-up is a fact of its parent. It does not depend on what the writer may read;
   item 7 is the one limit.
2. What a reader is served is decided on read. A reader who may not read a field the expression
   reads, on the record or on the linked object, is not served the stored field, in a record, a
   write response, a filter, a sort, a group or an aggregate. The field's own field-level security
   applies beside that.
3. A linked record that is not shared with a reader does not withhold the stored field from them:
   the stored value is a copy this record holds. The build says so where it can see it, and the
   control is field-level security on the stored field.
4. No write is refused, and no stored value is replaced by blank, because the writer may not read an
   input; item 7 is the one limit. A linked record that does not exist still computes blank.
5. The acting user, the acting user's permissions and the clock in a stored expression remain those
   of the write.
6. A `formula` field is unchanged: computed on each read, under the reader's own permissions.
7. Which linked records the hop may read follows the reference. A write that is not a system write
   may set a `master_detail`, `lookup` or `user` field only to a record the writer's own read returns
   (the write's reference check, #29029), so a hop through one of them reads the linked record as it
   stands. A reference of any other type is not held that way; today that is `tree`. A hop through it
   reads the linked record only when the writer's own read returns that record. The read asks for
   the record alone, so a field of it the writer may not read is still computed (item 1). A linked
   record that read does not return computes blank, as one that does not exist does. So a value read
   through a tree parent that is not shared with the writer is stored blank. An update by condition
   stores a computed value only when its patch moves that value (#24619), so a value it does not
   move stays as stored. The limit is on that writer's write: a system write, the repair run
   included, reads the parent whatever is shared. One plan can hold both kinds of hop; each
   reference decides for itself. A reference type added later is read the same way until the
   reference check holds it to the writer's read.
