# ADR-0061: Record Search Architecture — metadata-driven `$search` resolution

**Status**: Accepted (2026-06-21; Tier 1) — implemented and conformance-closed per this ADR's own bar: server-resolved `$search` executor (`objectql/src/search-filter.ts` + engine wiring), `object.searchableFields` + `$searchFields` narrowing, select label→value mapping; **`search-conformance` ledger** (`dogfood/test/search-conformance.ledger.ts`, ADR-0060 `checkLedger`, proof-required) + **dogfood multi-field HTTP proof** (`showcase-search.dogfood.test.ts`: "retail"→Northwind via `industry`, label mapping, narrowing, terms-AND). Tier 2 (FTS / relevance / external engines) remains deferred — add its ledger row with a proof when a driver ships `fullTextSearch: true`. The amendment of 2027-01-02 ([#48409](https://github.com/objectstack-ai/objectstack/issues/48409): a linked field in the search set is matched by the name of the record it points at) is **declared and not implemented**; until its implementing change lands, such a field is still matched by its stored id.
**Deciders**: ObjectStack Protocol Architects
**Builds on**: ADR-0045 (additive materialization & visibility gate — search must be visibility-aware), ADR-0049 (enforce-or-remove / no unenforced declaration), ADR-0054 (runtime proof per enforced surface), ADR-0060 (conformance ledger as a platform pattern)
**Amended by**: [#29008](https://github.com/objectstack-ai/objectstack/issues/29008) (2026-11-02, ruling record [6573569376](https://github.com/objectstack-ai/objectstack/issues/29008#issuecomment-6573569376), letter A; landed by PR #29385, `29c70cac`) — D2's "Field-level `searchable` stays pruned" is reversed: `FieldSchema.searchable` is honoured on the auto-default branch, the "Default behaviour (normative)" field-resolution row's `auto` arm is read as widened by it, and D5 holds through the flag's hard exclusions; see the amendment note under D2.
**Amended by**: [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) (2027-01-02, by the maintainer's approval of the pull request that adds this entry; **declared, not implemented**) — D4's deferral of "searching the related display name" to Tier 2 is lifted for one step: a linked field in the search set is matched by the name of the record it points at, in Tier 1, in one statement, under the caller's own read of the related object. D2, D3's in-memory fallback (none for the related half), D5, the normative table and Conformance are read accordingly; see the notes of that date under each.
**Consumers**: spec, objectql, driver-sql, driver-memory, driver-mongodb, rest, objectui (`fields`, `plugin-list`, `app-shell`), verify, dogfood
**References**: `docs/audits/2026-06-record-search-liveness.md`; objectui #1860 / #1863 / framework #2125 / #2128 (lookup picker UX that exposed the gap)

## TL;DR

`$search` is a textbook **declared-but-unenforced** surface: `FullTextSearchSchema` is defined and **every** client (lookup picker, list quick-search, ⌘K) sends `$search`, yet **no engine or driver executes it** — a silent no-op. Only the public-form picker actually filters; `$searchFields` is already sent by the client but undocumented and unhonored; three object/view search-metadata shapes have zero data-layer consumers.

Decision: **enforce** record search as one **metadata-driven, server-resolved** capability. The client sends only the query text; the **server resolves which fields to search from object metadata**; a **single resolver feeds all surfaces**, behind a **two-tier executor** (driver `contains` now; native FTS / external engine / relevance later). Migration is **additive** — it turns a no-op into a filter. Ship **Tier 1 + the contract + unify lookup**; defer Tier 2 (index / relevance / server `searchAll`); keep knowledge/vector a separate subsystem.

> **North star**: the client says *what to search for*; the server decides *which fields, how to rank, and what may be seen*. One contract for every surface; the executor is swappable.

## Context

### The declared-but-unenforced failure, again
ObjectStack's defining risk is not a crash but a primitive that is *declarable* yet *inert* (ADR-0049, ADR-0060). Record search is a clean instance: the `docs/audits/2026-06-record-search-liveness.md` evidence shows `$search` (`packages/spec/src/data/query.zod.ts`) parsed but executed by no driver (`driver-sql`/`memory` both `fullTextSearch: false`), so it returns rows unfiltered. AI authorship amplifies this — a model emits `searchableFields` that *looks* wired and nothing reads it.

### The requirement is platform-wide, not "lookup multi-field search"
Search surfaces, all sending the same `$search` today:
- **Lookup picker** (`fields/LookupField`, `RecordPickerDialog`) — type-ahead + dialog.
- **List quick-search** (`plugin-list/ListView`) — already sends `$searchFields` (drift).
- **Global / ⌘K** (`app-shell/CommandPalette` → `react/useRecordSearch`) — client fan-out + client ranking.
- **Public-form picker** (`packages/rest/src/rest-server.ts`) — the only working, scoped path.
- **Structured filters** (FilterUI, grid/report filter bars) — `$filter`/`$contains`, *not* full-text; out of scope here.
- **Knowledge / RAG / vector** — separate semantic subsystem; out of scope here.

Three object/view metadata shapes overlap (`object.searchable`, `object.search`, `view.searchableFields`) with no data-layer consumer — so "collapse to one source of truth" is itself a decision.

## Decision

### D1 — Contract: client sends the query; server resolves fields; `$searchFields` is a *validated override*
The default contract is `$search: string` (plus existing `$filter`/scope). **Field resolution is server-side from metadata.** `$searchFields` is **promoted into the formal `QueryParams`/`FullTextSearchSchema` contract** as an *optional* override and **the server intersects it with the object's allowed searchable set**, silently dropping disallowed fields. Client-decided fields are never the primary path and never widen beyond what metadata permits.

### D2 — Single source of truth for searchable fields
- `object.searchableFields: string[]` is the **canonical** list (shorthand that feeds `object.search.fields`).
- `object.searchable: boolean` is retained as the **on/off gate** (does this object participate in search at all) — orthogonal to *which* fields.
- `view.searchableFields` is a **narrowing override** for a specific surface.
- **Resolution order**: validated `$searchFields` → `view.searchableFields` → `object.searchableFields` → **auto-default** (the name/title field + short-text fields: `text`/`email`/`phone`/`url`; excluding long-text/json/secret/system).
- Collapse the duplicate field list inside `SearchConfigSchema` (it keeps only Tier-2 knobs: analyzer/boost/provider). Field-level `searchable` stays pruned.
  > **Amendment note (2026-11-02, [#29008](https://github.com/objectstack-ai/objectstack/issues/29008) — ruling record
  > [6573569376](https://github.com/objectstack-ai/objectstack/issues/29008#issuecomment-6573569376), letter A; landed by
  > PR #29385, `29c70cac`).** "Field-level `searchable` stays pruned" is reversed: `FieldSchema.searchable` is honoured, not
  > retired, on the **auto-default** branch. With no `object.searchableFields` declared, the resolved set is the type-based
  > auto-default plus every field marked `searchable: true`, of any type except the hard exclusions `secret` / `password` /
  > `vector` (`packages/spec/src/data/search-fields.ts#SEARCH_FLAG_EXCLUDED_TYPES`) and a virtual `formula` field, which
  > has no stored column to scan. The flag is asked before the auto-default's own name, `hidden` and type exclusions
  > (`packages/spec/src/data/search-fields.ts#admittedBySearchableFlag`), so a flagged hidden field or a flagged
  > system-named column joins too; a field whose type is unreadable is not admitted. A declared `searchableFields` stays
  > the **whole** set and the flag is not read on that branch
  > (`packages/spec/src/data/search-fields.ts#resolveSearchFieldResolution`). The `$searchFields` ingress allow-list is
  > this same resolution (`packages/metadata-protocol/src/protocol-query-validation.ts#assertSearchFieldsAreSearchable`),
  > so naming a flagged field is accepted as a D1 override, and a flagged field of a hard-excluded type is still refused
  > `400 INVALID_FIELD`; a field declared `internal: true` (#22646 — ADR-0100's third credential channel, an
  > auth-subsystem one-way hash on a `text` column) is refused at that door before the resolver runs, flag or no flag.
  > The key defaults to `false`, and `false` removes nothing the type-based default already scans:
  > the flag widens the auto-default and never narrows it. The "Default behaviour (normative)" table's field-resolution
  > row is read with its `auto` arm widened the same way — `auto (name + short-text + every field marked searchable: true
  > outside the hard exclusions)`; the row itself is left as written. **D5 re-read:** "Secret / encrypted / PII fields are
  > never searchable (excluded from default, rejected from override)" stays true under the flag, and the hard exclusions
  > are what keep it so: `SEARCH_FLAG_EXCLUDED_TYPES` covers every masked-on-read credential type
  > (`packages/spec/src/data/masked-field-types.ts#MASKED_ON_READ_FIELD_TYPES` — `secret` and `password`; `encrypted` is
  > not a `FieldType`), so such a column marked `searchable: true` is neither scanned nor accepted as an override. The
  > third channel, an `internal: true` column, holds by the pre-existing withhold rather than by
  > `SEARCH_FLAG_EXCLUDED_TYPES`: the engine strips `internal: true` and credential fields from the field map before it
  > resolves the set (`scanFields` in `packages/objectql/src/engine.ts#expandSearchOnAst`, #22646), and the door refuses an explicit override
  > naming one before the resolver runs (above), so the flag never reaches it. The resolver reads no PII marker, before or
  > after this ruling, and the flag changes which fields resolve, not how a search executes: it still runs through the
  > gated `find()` pipeline, so the rest of D5 is untouched.

  > **Amendment note (2027-01-02, [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) — by the
  > maintainer's approval of the pull request that adds this note; declared, not implemented).** A *linked field* is a
  > field whose type is in `packages/spec/src/data/field-value-types.ts#REFERENCE_VALUE_TYPES` (`lookup`,
  > `master_detail`, `user`, `tree`), a platform-provided column of such a type included (`owner_id`). In the resolved
  > set a linked field means **the name of the record it points at** (D4, as amended), as a `select` means its labels.
  > There is no new key and no path. The entry is the field's own name, however it entered the set:
  > `object.searchableFields`, the field's own `searchable: true` on the auto-default branch, a `view.searchableFields`
  > or a page block's `searchableFields` narrowing, or `$searchFields`. A dotted entry stays refused at each of them
  > (`packages/metadata-protocol/src/protocol-query-validation.ts#assertSearchFieldsAreSearchable`; item 3 of
  > [#43828](https://github.com/objectstack-ai/objectstack/issues/43828) refuses a related path in `searchableFields`,
  > and that stands). The type-based auto-default still takes no linked field
  > (`packages/spec/src/data/search-fields.ts#SEARCH_AUTO_EXCLUDED_TYPES` for `lookup` and `master_detail`; `user`
  > and `tree` are in neither of the auto-default's positive lists): each one costs a join, so an author asks
  > for it. **Existing applications change at the upgrade, with no opt-in and no window:** a linked field already in a
  > set is matched by the related name and no longer by a substring of its stored id; a record is found by an id with
  > a filter. An entry that the declarations show can never be matched by name (D4 note, "Not served" (a)) is the
  > error `searchable-field-unsearchable`
  > (`packages/lint/src/validate-searchable-fields.ts#SEARCHABLE_FIELD_UNSEARCHABLE`) at `os validate` and at a save,
  > wherever a set is declared; the implementing change extends lint to a page block's `searchableFields` and to a
  > field's own `searchable: true`, which the linked-field check does not judge today. Where stored metadata still
  > carries it, it contributes no clause; the set is not narrowed and the `$searchFields` door does not move,
  > as for a column that can never hold text (#29394), so that a
  > client which echoes the declaration keeps its answer from the other columns. The warning
  > `searchable-field-by-record-id` (`packages/lint/src/validate-searchable-fields.ts#SEARCHABLE_FIELD_BY_RECORD_ID`)
  > is retired by the implementing change, because its text becomes false. A warning stays where the stack's own
  > metadata shows a cause of "Not served" (b): a declared `afterFind` hook with no `condition` on the related object,
  > as `packages/lint/src/validate-after-find-relation-cap.ts` already reads it. What a linked
  > field in a set means is judged once, in
  > `packages/spec/src/data/search-fields.ts`, and the engine, the door, `searchAll` and lint read that judgment.

### D3 — Two-tier executor behind one `$search` API
- **Tier 1 (this phase)**: the engine expands `$search` into a cross-field predicate pushed to the driver — `driver-sql` reuses existing `$or` + `$contains` (ILIKE, wildcard-escaped); `driver-memory` does in-memory `contains`. New driver capability `textSearch: true`. Matching is **case-insensitive; terms AND-ed, fields OR-ed** (each term must hit some field) — i.e. `FullTextSearchSchema.operator` default. Default is **contains** (not prefix). When a driver lacks `textSearch`, the **engine applies a bounded in-memory fallback** (degraded scale, logged) so search works everywhere.
- **Tier 2 (deferred)**: `pg_trgm` (makes `contains` indexable) / `tsvector` ranked full-text and the external providers in `system/search-engine.zod`; relevance / `boost` / `minScore` / `fuzzy` live here.

### D4 — label↔value and ranking resolve server-side
- For `select`/`status` fields the resolver maps the query to **option values via their (i18n) labels** before matching (Tier 1 — metadata is in-object and cheap). For `lookup`/`reference` fields, searching the related display name needs a join → **Tier 2** (or a denormalized display column).
  > **Amendment note (2027-01-02, [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) — by the
  > maintainer's approval of the pull request that adds this note).** **Declared, not implemented: until the
  > implementing change lands, a linked field in a set is still matched by its stored id, and no reader may take this
  > capability to exist.** The deferral above is lifted for one step. The related read it waited for exists: a
  > nested-relation condition is answered in one statement under the caller's read of the related object (ADR-0139 D3).
  > Ranking stays Tier 2.
  >
  > **What is matched.** For a linked field in the resolved set (D2 note), each term is matched with `$icontains`
  > against the *name* of the related record: the related object's display field as ADR-0079 D4 resolves it
  > (`packages/spec/src/data/display-name.ts#resolveDisplayField`, declared or derived). Terms stay AND-ed and fields
  > OR-ed over the whole set (`packages/objectql/src/search-filter.ts#expandSearchToFilter`), so two words may be met
  > by two columns, one of them related. The stored id is not matched. Where the related object carries the pinyin
  > companion (ADR-0098), the companion joins the related arm as it joins the object's own; its only source is that
  > name. Phone-digit matching and `select` label mapping do not apply to the related arm.
  >
  > **Limits.** One step: the related record's own name, never a name reached through it. Single-valued fields only.
  >
  > **Execution.** A search never reads a list of ids. The cap
  > (`packages/objectql/src/relation-filter-lowering.ts#RELATION_FILTER_ID_CAP`) would refuse a common word, a cut
  > list would drop rows, and the read would fetch the related rows and run the related object's `afterFind` hooks
  > for every search. The related half runs inside the page, count or aggregate statement, joined or correlated on
  > the related key, which is unique: no row is multiplied and the three agree. Its scope is
  > the one the caller's own read of the related object is planned with
  > (D5 note). The statement shape is the driver's, chosen per dialect by measurement. ADR-0139 D3's compile,
  > `field IN (SELECT …)`, is not that shape as it stands: under the `OR` with the object's own columns, PostgreSQL 16
  > took over 5 s for one common letter, where a join on the related key took 27 to 89 ms for that letter and 27 to
  > 208 ms over the four searches of the bar below (hand-written SQL, 2027-01-02; 50,000 records with two linked
  > fields, one of them to 500,000 related records). A change to D3's
  > compile, or a new driver declaration, owes ADR-0139 its own dated note first. **Bar:** on that data set, through
  > the engine, on PostgreSQL with default settings, each page statement and each count statement answers within 0.5 s
  > for a word nothing holds, a rare word, one common letter and three words. The implementing pull request reports
  > the readings and its reviewer judges them; a duration is not a required CI gate. There is no cap on the number of
  > linked fields in a set: the cost measured grows linearly with them.
  >
  > **Not served.** (a) By what the declarations show — the authoring error of the D2 note, and no clause at run time:
  > a multi-valued linked field (until the membership semi-join of
  > [#33877](https://github.com/objectstack-ai/objectstack/issues/33877) exists); a related object whose name is not a
  > stored column of a title-eligible type (ADR-0079 D5, `packages/spec/src/data/display-name.ts#isTitleEligible`) or
  > an `autonumber`, so not a virtual `formula`, a `select` or a linked field; a name that is the record key, which
  > is judged on its own, since `isTitleEligible` admits a stored text `id`; a name that is
  > `internal: true` or a credential (ADR-0100); either object external, or the two on different datasources. (b) By
  > what only the running system shows — the arm matches nothing, and the engine says so once per field and cause at
  > `warn`: a related object that is not registered; every case in which a nested-relation condition keeps the id read
  > (`packages/objectql/src/relation-semi-join.ts#relationSemiJoinServes`,
  > `packages/objectql/src/relation-semi-join.ts#planRelationSemiJoinLeaf`,
  > `packages/objectql/src/relation-semi-join.ts#sameReadDriverOptions`: an `afterFind` hook registered for the
  > related object without a `condition`, whatever the hook does, or with one that holds for this read; an
  > object-scoped middleware; a different tenancy class under a walled posture; driver options of the outer read that
  > differ from the planned read's, the one case that differs per caller). Read auditing registers such a hook
  > (`packages/plugins/plugin-audit/src/read-audit.ts`) and filters nothing: where reads of the related object are
  > audited, nothing is found by its name; it is set in code, so lint does not see it and the `warn` line is the only
  > signal. Also (b): a driver that does not compile the arm. There is no slower path (Prime Directive 5; ruling
  > record [6888468549](https://github.com/objectstack-ai/objectstack/issues/33619#issuecomment-6888468549)). The
  > search itself is not refused, which departs from the loud refusal both texts ask of a driver that cannot run a
  > shape: the caller asked for no such clause, and a refusal would take the object's own columns from every user.
  > The mirror field of `content/docs/data-modeling/schema-design.mdx` stays the remedy for
  > (a), for (b), and for a search by a related field other than the name, but not for a name that is
  > `internal: true` or a credential. A mirror is a field of its own object and carries its own read permission (that
  > page, "Who can read the mirror").
- **Per-object relevance ranking is server-side (Tier 2)**; the client retains only the **cross-object merge sort** for global fan-out (unavoidable without a unified index).

### D5 — Security: search is a thin layer over the gated `find()`
Search runs through the **same query pipeline as `find()`** — RLS, field-level security, and row filters apply automatically; **no separate unguarded search path**. Results respect the **ADR-0045 materialization/visibility gate** (draft vs published). The `$searchFields` override is subset-validated (D1). **Secret / encrypted / PII fields are never searchable** (excluded from default, rejected from override). Public/anonymous search keeps the existing `publicPicker` model (projection + `maxResults` ≤ 50, no enumeration). LIKE wildcards are escaped (driver-sql already does).

> **Note (2026-10-01) — anonymous search retired.** The `publicPicker` model the sentence above keeps is retired by the maintainer's ruling E on [#21079](https://github.com/objectstack-ai/objectstack/issues/21079) ([comment 5933054144](https://github.com/objectstack-ai/objectstack/issues/21079#issuecomment-5933054144), 2026-10-01), which reverses the [#7467](https://github.com/objectstack-ai/objectstack/issues/7467) model (declare `publicPicker`). Anonymous public forms no longer take lookup, `master_detail` or `user` fields: the public-form resolve route leaves them off the anonymous rendering unconditionally, the anonymous record-search route `GET /forms/:slug/lookup/:field` is deleted, and `publicPicker` is a `retiredKey()` tombstone under ADR-0087 D2 (immediate retirement). So there is no public/anonymous record search; the rest of D5 stands. The retirement is [#21180](https://github.com/objectstack-ai/objectstack/issues/21180).

> **Amendment note (2027-01-02, [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) — by the
> maintainer's approval of the pull request that adds this note; declared, not implemented).** The related arm of D4
> (as amended) is the caller's own read of the related object and nothing more. Nobody finds a record by a name, or
> learns of a record, that their own read of the related object would not show them.
>
> 1. **Whether the caller may query the related name** is the security service's answer for the *related* object
>    (`packages/spec/src/contracts/security-service.ts#ISecurityService`: `canReadObject`, `getQueryableFields`; a
>    masked field is readable and not queryable, and a missing answer is read as that contract reads it), asked
>    before the clause is built. It is the rule of #25672 asked about one more object
>    (`packages/objectql/src/search-filter.ts#withholdUnqueryable`), not a second derivation of rights.
> 2. **Which related records count** is the scope that the related object's own `find` is planned with as the caller
>    (`packages/objectql/src/engine-query-lowering.ts#lowerRelationConditions`): its row rules, its sharing and its
>    tenant wall.
> 3. **Where 1 refuses, or the related object's own read refuses when it is planned, the arm is left out silently.**
>    Never the 403 that a caller-written nested condition gets, because the server chose this clause; never the
>    empty-set 400, which says that something was withheld. The field stays in the set with no clause, so the answer
>    is that of a search for a name nobody has. Naming the linked field in `$searchFields` changes none of this. A
>    failure that is not a refusal propagates.
> 4. **`referenceNameVisible` lifts nothing here.** Such a name is shown and not found: "It is display only and never
>    joins the match set" (ruling record
>    [7077827375](https://github.com/objectstack-ai/objectstack/issues/35308#issuecomment-7077827375)).
> 5. **No answer carries anything of the related record** that a read of the row would not carry: no excerpt of the
>    related name and no mark of which field matched.
> 6. **Where nothing restricts the caller's direct read** of the related object (no security service in the
>    deployment, or the explicit system context where there is one), the search finds by the name too. A call
>    without a context is not such a caller where a security service exists: the whole read is refused before any
>    search runs (ADR-0096 D5).
>
> The linked field itself stays under the existing rules for a column of the object. The read list, for every door
> (a list and its count, the candidates of a lookup, an aggregate, `searchAll`, an in-process `find`):
>
> | Caller | Answer | Refusal | Held by |
> |---|---|---|---|
> | reads the related object, its name and the related record | the row is found by the name | none | owed: Conformance note, proofs 1 and 2 |
> | may not read the related object | as for a name nobody has: rows met by the other columns, else none | none | owed: proof 3 |
> | may not query the related name (no field read, or masked) | as for a name nobody has | none | owed: proof 3 |
> | row rules, sharing or the tenant wall hide the related record | not found by that record's name; found by the names of visible ones | none | owed: proof 3 |
> | refused the related record, field declares `referenceNameVisible` | sees the name on the row, does not find by it | none | `packages/rest/src/search-title-reference-name-visible.test.ts` for `searchAll`; owed for the other doors: proof 3 |
> | may not query the linked field itself | unchanged (#25672): the field is withheld from the set | unchanged: the predicate guard judges a field the caller named (403) | `packages/objectql/src/engine-search-queryable-fields.test.ts` |
> | anyone, with a dotted `$searchFields` | none | unchanged: 400 `INVALID_FIELD` | owed: proof 3 |
> | no security service in the deployment | the row is found by the name | none | owed: proof 3 |
> | the explicit system context | the row is found by the name | none | owed: proof 3 |
> | no context, with a security service | none | unchanged: 403 `PERMISSION_DENIED` for the whole read (ADR-0096 D5) | `packages/plugins/plugin-security/src/principal-less-strict-mode.test.ts` |

### D6 — Global search: fan-out now, unified `searchAll` is Tier 2
Global search this phase = **client fan-out over the per-object Tier-1 resolver** (CommandPalette already fans out; it only needs per-object search to actually filter) — zero new server surface. The unified server `searchAll` with cross-object relevance is **Tier 2** (it needs a unified index to rank well). **Knowledge/vector stays a separate subsystem**; "blended" record+knowledge search is future and out of scope, but API-compatible.

### D7 — Migration: one resolver, additive rollout
All surfaces converge on `$search` (+ validated `$searchFields`); client-side field-guessing and the lookup's hardcoded `label+description` local filter are removed; CommandPalette keeps only its cross-object merge. Because every surface **already sends `$search` (today a no-op)**, enabling server execution is **backward-compatible** — it converts a no-op into a filter.

### Default behaviour (normative)
| Dimension | Default |
|---|---|
| Client sends | `$search` string (+ optional validated `$searchFields`) |
| Field resolution order | `$searchFields` (validated) → view → `object.searchableFields` → auto (name + short-text) |
| Matching | case-insensitive; terms AND-ed, fields OR-ed; `contains` |
| `select`/`status` | query mapped to option values via labels (Tier 1) |
| Ranking | per-object server-side (Tier 2); cross-object merge client-side |
| Security | over RLS + ADR-0045 visibility; secret/PII never searchable; override subset-validated |
| Execution | Tier 1 driver `contains` + engine in-memory fallback; Tier 2 trigram/FTS/external |

> **Amended (2026-11-02, [#29008](https://github.com/objectstack-ai/objectstack/issues/29008) — ruling record [6573569376](https://github.com/objectstack-ai/objectstack/issues/29008#issuecomment-6573569376), letter A).** The `auto` arm of the field-resolution row above also includes every field marked `searchable: true` outside the hard exclusions `secret` / `password` / `vector`; the row is left as written and the reading is set out in the amendment note under D2.

> **Amended (2027-01-02, [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) — by the maintainer's approval of the pull request that adds this note; declared, not implemented).** The rows are left as written and are read so. *Field resolution order*: a linked field in the resolved set means the name of the record it points at (D2 note). *Matching*: that name with `contains`, and the stored id not at all (D4 note). *Security*: "over RLS" includes the caller's own read of the related object (D5 note). *Execution*: the related half runs in the same statement, with no id list and no in-memory fallback (D4 note). The Consequences line that defers `lookup`/`reference` display-name search to Tier 2 is read the same way.

### Conformance (ADR-0060 alignment)
`$search` is **"landed" iff** a driver executes it **and** a dogfood proof asserts a multi-field match over the real HTTP API — e.g. searching `"retail"` returns an account matched by `industry`, not `name`. Add a `search-conformance` ledger entry; CI fails if `$search` is declared but no proof resolves (closing the declared-but-unenforced loop).

> **Amendment note (2027-01-02, [#48409](https://github.com/objectstack-ai/objectstack/issues/48409) — by the
> maintainer's approval of the pull request that adds this note).** The amendment of that date is "landed" only when
> its implementing change adds a row to `packages/qa/dogfood/test/search-conformance.ledger.ts#SEARCH_SURFACE` in
> state `enforced`, with its proof. This note adds no row, and until that change nothing of the amendment is
> implemented. The proof it owes, over the real HTTP API and with the real security plugin:
>
> 1. the smallest case of #48409, found in a list and its count, in the candidates of a lookup, and in `searchAll`;
> 2. two words met by two columns, one of them related (`Clara sound`);
> 3. one case per row of the read list under D5, with the answer and the refusal of its row: where the related arm
>    is withheld, the same answer as for a name nobody has, and no 403. The rows for no security service, the
>    explicit system context and no context are proven in process, the others over HTTP; the test named for the
>    `referenceNameVisible` row holds it only once its fixture lists the linked field;
> 4. each "Not served" case of the D4 note: the authoring error, no clause at run time, and the `warn` line;
> 5. more than 1,000 related records matching the word, answered without a refusal;
> 6. a related name found by its pinyin;
> 7. the readings against the bar of the D4 note.
>
> **First consumer:** objectstack-ai/helpdesk#46. **Plan,** in this order after this approval:
>
> 1. a dated note on ADR-0139 for the statement shape (D3's compile, or a new driver declaration), as its own
>    governed pull request. By the readings of the D4 note today's compile cannot meet the bar, so this step is
>    certain, not a contingency;
> 2. one implementing change on #48409: the judgment in `packages/spec`, the expansion and the driver statement, the
>    `$searchFields` door, lint and the authoring texts (`os explain`, `describe`, and the section of
>    `content/docs/data-modeling/schema-design.mdx` that calls the refusal deliberate), the ledger row and the
>    proofs, and a changeset that names the changed meaning and the new error as breaking. It leaves `docs/adr/**`
>    untouched;
> 3. the `skills/**` text, on its own governed card;
> 4. a dated note here that records the landing, with a pointer on ADR-0098 to the related companion.

## Phasing
- **P1 — contract + liveness**: add `object.searchableFields`, formalize `$searchFields` in `QueryParams`/`FullTextSearchSchema`, collapse the duplicate metadata, add the conformance ledger entry.
- **P2 — executor**: objectql `$search` resolver + `driver-sql` `contains` + `driver-memory` fallback + `select` label→value; dogfood proof.
- **P3 — unify**: point lookup / list / ⌘K at the one resolver; strip client field-guessing & local filters; auto-default fields; configure flagship `searchableFields` in showcase.
- **P4 — scale (deferred)**: `pg_trgm`/`tsvector` indexes, relevance/`boost`/`fuzzy`, external engines, server `searchAll`, blended knowledge search.

## Rejected alternatives
- **Renderer-side `$or`/`$contains` across the picker's columns** — duplicates "what's searchable" in the client, leaks value↔label and storage semantics to the UI, doesn't help list/global, can't be indexed, and becomes drift the moment Tier 2 lands. Acceptable *only* as a throwaway P0 stopgap, deleted by P2.
- **Client-decided `$searchFields` as the primary mechanism** — a field-probe oracle, and the cause of today's drift; inconsistent across surfaces.
- **A bespoke per-object search service separate from `find()`** — bypasses RLS / visibility and re-implements query + security.
- **Jump straight to an external engine (ES/Algolia)** — premature at current scale; Tier 1 covers the 90% case; keep the seam for when a tenant needs it.

## Consequences
- **(+)** One consistent, secure, metadata-driven search across every surface; zero-config sensible default; additive, low-risk rollout; a clear, non-blocking path to FTS / relevance / external engines; closes a declared-but-unenforced gap with a conformance proof.
- **(−)** Tier 1 unindexed ILIKE is O(n) on large tables (mitigated by Tier-2 trigram); `lookup`/`reference` display-name search is deferred to Tier 2; cross-object relevance is limited until a unified index exists.
