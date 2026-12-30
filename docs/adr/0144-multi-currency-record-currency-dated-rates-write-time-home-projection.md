# ADR-0144: Multi-currency — a record currency in a sibling code field, dated exchange rates, and a home-currency amount computed and stored at write

**Status**: Accepted — 2026-10-28, ruled on objectstack#27119 (ruling [`6465431966`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6465431966), decision batch #421 item 2, #27119 Q1 = 乙-现在). `docs/adr/**` is Tier H (Prime Directive #14): this record lands by an authorised approval and the maintainer's merge. **This record declares; it implements nothing** — no schema, no code, no changeset. The children of epic #8345 implement it. · **Amended** (2026-11-09, [#31743](https://github.com/objectstack-ai/objectstack/issues/31743), maintainer ruling A, recorded in [`6739066323`](https://github.com/objectstack-ai/objectstack/issues/31743#issuecomment-6739066323), 「同意」): a `record`-mode amount on a `master_detail` child may name its parent's code field through that `master_detail` and so follows the parent's currency (D2); a `summary` rolled up through that same `master_detail` is admitted in the parent's currency (D6); and once a record has a child that follows it, a change of the record's code field is refused (the lock the ruling asked this amendment to pick, D2; writing the same code again, or a first code over a blank one, passes). The amendment declares and implements nothing; #31910, #31911 and #31912 implement it. See the dated notes of 2026-11-09 under D1, D2 and D6. · **Amended** (2026-12-22, [#42881](https://github.com/objectstack-ai/objectstack/issues/42881), maintainer ruling C, recorded in [`7957706910`](https://github.com/objectstack-ai/objectstack/issues/42881#issuecomment-7957706910) and amended by [`7968256517`](https://github.com/objectstack-ai/objectstack/issues/42881#issuecomment-7968256517)): while the database holds a record of an organization's home currency, a change or a clear of `localization.currency` is refused, whether or not anything still uses it (D4). See the dated note of 2026-12-22 under D4. · **Amended** (2026-12-25, [#45512](https://github.com/objectstack-ai/objectstack/issues/45512), maintainer ruling recorded in [`8066834206`](https://github.com/objectstack-ai/objectstack/issues/45512#issuecomment-8066834206), 「沿用原单汇率,锁定原单」): a record that reverses, credits, returns or writes off another may take that record's stored exchange rate through `homeAmount.rateFrom`, and the original then locks (D5). The amendment declares and implements nothing; #45512 implements it. See the dated notes of 2026-12-25 under D1, D5, D8 and D9.

- **Decided by**: the maintainer, 2026-10-28T09:29Z, on #27119, verbatim and untranslated: 「同意立专题卡」 — the epic
  form the director seat proposed for 乙-现在. Per the ruling, the maintainer had read the design record
  [`6464438764`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6464438764), the workload list
  [`6464936321`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6464936321) and the seat's answers
  in the summon chat. The ruling's own text is the authority this record executes; where the two differ, the ruling
  wins and this record is corrected. The unit of parameter 4 was ruled afterwards, on 2026-10-28, in ruling
  [`6469382727`](https://github.com/objectstack-ai/objectstack/issues/27185#issuecomment-6469382727) on #27185. The maintainer chose the option 「小数点后 12 位(推荐)」.
- **Builds on**: [ADR-0104](./0104-field-runtime-value-shape-contract.md) D1 (a `currency` value is a bare number,
  kept here). [ADR-0112](./0112-error-code-vocabulary-and-ledger.md) governs every refusal that answers on the wire.
  Three of them need new codes, a blank record currency code, a missing rate and an unset home currency
  ([Open items](#open-items) 4 and 9): ADR-0112 sets their codes and envelope, and all three are registered in its
  extension ledger (`packages/spec/src/api/error-code-ledger.zod.ts#ERROR_CODE_LEDGER`, under `@objectstack/objectql`).
  *Note (2026-11-04):* until Open item 4 settled by refusal (`ERR_HOME_CURRENCY_UNSET`, PR #28302, `6762dd91`) this
  sentence named two codes and called them "the only ledger additions"; the third code is that settlement's, and the
  "only" claim is dropped.
  "At build" in D1 and D6 covers the declared aggregates: a `summary` roll-up refuses at registration and a dataset
  measure at compile, with existing codes (`INVALID_METADATA` at registration, `DATASET_INVALID` at compile). An ad-hoc
  aggregate is never built, so it meets the same rule at the request door (the ObjectQL aggregate-by-field-type door
  and the analytics cube measure door, D6) with an existing ADR-0112 catalog code, `INVALID_FIELD`.
  [ADR-0029](./0029-kernel-object-ownership-and-platform-objects-decomposition.md) D1, D3 and D6 (a first-party
  capability owns its `sys_*` objects, one owner per object, and `platform-objects` is being decomposed) and
  [ADR-0028](./0028-metadata-naming-and-namespace-isolation.md) (Deferred; the `sys` namespace design it records)
  govern where `sys_exchange_rate` may live. #27185 settles its owner against them (D3).
- **Amends**: no decision. ADR-0104 gains a dated note at the end of its D1 section: multi-currency keeps D1's
  bare-number value. For the `CurrencyValueSchema` retirement, the note points to #27182 (PR #27233), which carries its
  own note under D1's "Reality wins" paragraph.
- **Evidence**: epic [#8345](https://github.com/objectstack-ai/objectstack/issues/8345), with its measurement round
  [`6041378776`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6041378776) and the spec seat's
  shape verdict [`6041482631`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6041482631);
  [#27119](https://github.com/objectstack-ai/objectstack/issues/27119) (design record, workload rows, ruling); this
  record's card [#27183](https://github.com/objectstack-ai/objectstack/issues/27183). Every claim below about current
  behaviour cites a file or symbol as read on `origin/main` at `cdec7473`; the dated notes of 2026-11-04 (Open items
  2, 3, 4, 6 and 9, D9) read `origin/main` at `f68b47ca`, and each names the pull request that landed its answer.

---

## TL;DR

- An amount field in the new `record` mode names, through `currencyField`, a text field on the same object with
  `valueDomain: 'iso_4217_currency'`. That field holds each record's currency. The amount stays a bare number
  (ADR-0104 D1).
  *Amended (2026-11-09, #31743):* an amount on a `master_detail` child may instead name its parent's code field,
  spelled `<master_detail field>.<parent code field>`, and then follows the parent's currency. A change of the
  parent's code field is refused while such a child exists; the same code again, or a first code over a blank one,
  passes (D2).
- `sys_exchange_rate { currency, rate, effective_date, source }` holds dated rates against the organization's home
  currency, which is `localization.currency`. In v1, rows are entered by hand or imported. A provider feed is an app flow
  that writes rows.
- At write, the engine converts the amount at the document date's rate. The amount field's `homeAmount` declaration
  names the stored home field (`homeAmount.field`) that receives the result, and the author-declared field that stores
  the rate used. A missing rate refuses the write. A corrected rate reaches stored
  rows only through an explicit recompute.
  *Amended (2026-12-25, #45512):* a record that names another through `homeAmount.rateFrom` converts at that
  record's stored rate, so a reversal cancels its original. The original's date and currency then lock (D5).
- A raw aggregate over a record-mode field refuses at build unless it groups by the code field. Consolidated totals
  read the stored home field.
  *Amended (2026-11-09, #31743):* a `summary` rolled up through the same `master_detail` its children's amounts
  follow is admitted, in the parent's currency (D6).
- There is no CEL conversion function, no platform or tenant switch, no injected column and no fixed field name.
  Metadata never names the home currency.
- Delivery comes in three releases. R1 ships the record currency, the refusals and the per-row display. R2 ships the
  rates, the projection and the recompute. R3 is proof and polish. R1 and R2 each ship as one Version Packages release.
  *Note (2026-11-04):* 18.3.0 shipped R1 and the R2 core (the rate table, the `homeAmount` key, the write-time
  projection and the home-currency lock) in one Version Packages release, by ruling `6539345871`, letter A′; the
  recompute, the import check and the home field's display follow as R2.1. See D9.

## Provenance — what is ruled here, and what is not

Three kinds of text feed this record. Each section says which kind it carries.

1. **Ruled.** Ruling `6465431966` fixes shape C′, sub-questions Q0–Q4, parameters 1–4, the five design rules, the
   release pairing and the commitment. Ruling `6469382727` on #27185 fixes parameter 4's unit. [Decision](#decision)
   carries only these two. It quotes them wherever the wording matters. Ruling `6539345871` on #8345 (2026-10-31)
   amends D9's release gate (letter A′) and settles [Open item](#open-items) 2's `datetime` day (letter B); D9 and
   Open item 2 carry it as dated notes, and nothing else in [Decision](#decision) rests on it. Ruling A on #31743
   (recorded in [`6739066323`](https://github.com/objectstack-ai/objectstack/issues/31743#issuecomment-6739066323),
   maintainer 「同意」, 2026-11-09T11:34Z) amends D2 and D6. It made a condition part of the ruling: the amendment
   itself picks what happens when a parent's currency changes after child rows exist. The pick, a lock on the
   parent's code field, is the spec seat's, recorded with its reasons in the claim
   [`6739159874`](https://github.com/objectstack-ai/objectstack/issues/31743#issuecomment-6739159874) on #31743. It
   lands with this amendment, under the amendment's Tier H approval. D1, D2 and D6 carry both as dated notes of
   2026-11-09. The ruling of 2026-12-25 on #45512 (recorded in
   [`8066834206`](https://github.com/objectstack-ai/objectstack/issues/45512#issuecomment-8066834206)) amends D5 and
   picks the lock on the record named. The key's spelling and the rules around it are the seat's, on contract review
   [`8064864974`](https://github.com/objectstack-ai/objectstack/issues/45512#issuecomment-8064864974), and land under
   this amendment's Tier H approval.
2. **Analysis the ruling read.** This is the design record `6464438764`, the workload rows `6464936321`, the
   measurement round `6041378776` and the shape verdict `6041482631`. They supply the context, the shapes considered
   and the per-card plan. A detail that appears only there is not ruled. This record lists such details under
   [Open items](#open-items) or as a card's draft, never as a decision.
3. **Readings.** Current behaviour, measured at `cdec7473` and cited by file or symbol. The dated notes of
   2026-11-04 read `origin/main` at `f68b47ca` the same way.

**Two numberings meet here.** #27119 is a decision batch, and two of its items are also called Q1 and Q2. #27119 Q1
asks when multi-currency starts, and the answer was 乙-现在. #27119 Q2 asks for one rule for an unknown currency, and
the answer was X, in its first record `6464202770`. The shape's own sub-questions Q0–Q4 come from the measurement
round: Q0 asks where a record's currency lives, Q1 covers rates, Q2 the home currency, Q3 conversion timing and Q4
aggregation. The ruling names them by topic ("Q0 A", "rates A", "home currency A", "conversion timing A",
"aggregation A"). In this record, **Q0–Q4 always mean the sub-questions**. The batch items are spelled "#27119 Q1" and
"#27119 Q2 X".

## Context

### 1. What the platform has today (read at `cdec7473`)

- **A currency value is a bare number** (ADR-0104 D1). `currencyConfig` has two modes
  (`packages/spec/src/data/field.zod.ts#CurrencyConfigSchema`). In `fixed` mode the field has one currency,
  `defaultCurrency`. In `dynamic` mode (the default) amounts display in the tenant default currency. The describe says
  "Neither mode is a per-record choice: the value is a bare number either way." No key, column or value carries a
  record's currency.
- **A `fixed` field with no code becomes a yuan field.** `defaultCurrency` defaults to `'CNY'` (same schema).
  #27157 (#27119 Q2 X) requires the code and drops the default. It is a member of R1 and a blocker of M0-1.
  *Note (2026-10-28):* #27157 landed in PR #27218 (`0cd578f7`). On `main`, `defaultCurrency` has no default, and a
  `fixed` config without a code is refused.
- **The tenant currency is the `localization.currency` setting**
  (`packages/services/service-settings/src/manifests/localization.manifest.ts#localizationSettingsManifest`, key
  `currency`). It has tenant scope, no platform default and `valueDomain: 'iso_4217_currency'`. It may be unset. It is
  mutable and keeps no history: probe B of the measurement round saw a change relabel every stored `dynamic` amount.
- **The ISO 4217 value domain exists** (`packages/spec/src/shared/value-domain.zod.ts#isValueDomainMember`). It checks
  membership in `CURRENCY_FRACTION_DIGITS`
  (`packages/spec/src/data/currency-fraction-digits.ts#CURRENCY_FRACTION_DIGITS`). Only that table's key set is read.
  Its fraction-digit values have no reader.
  *Note (2026-11-04):* the values have their reader since PR #28302 (`6762dd91`): the write-time home projection
  rounds the home amount to them ([Open item](#open-items) 3), through the table's export from `@objectstack/spec/data`
  (`packages/spec/src/data/index.ts`). They are CLDR fraction digits, a checked-in `currencyData` snapshot as the
  table's own header records, not ISO 4217 minor units: for about seventeen codes the two differ (`IQD` 0 against 3;
  `HUF`, `COP`, `IDR`, `PKR` and other codes whose minor unit CLDR records as unused, 0 against 2).
- **No conversion is implemented.**
  `git grep -n -i -E "exchange.?rate|fx_rate|currency_conversion|convertCurrency" -- packages/ ':!*.test.ts'` prints 0
  lines. Control: `git grep -c currencyConfig -- packages/spec/src/data/field.zod.ts` prints 13.
- **The CEL standard library is pure.** Its header says: "Nothing registered here may be handed a resolver, a lazy
  getter or any other callback into the host" (`packages/formula/src/stdlib.ts`). That purity keeps
  `objectstack build` byte-stable, so a formula function cannot read a rate table.
- **`CurrencyValueSchema` is still exported** from `packages/spec/src/data/field.zod.ts`, marked `@deprecated`,
  together with its `CurrencyValue` type, although ADR-0104 D1 says it "is deleted". #27182 retires it, in PR #27233.
- **Today's numbers are silently wrong** (from the measurement round's probes over a real ObjectQL engine; the scratch
  files were run and deleted and are not re-run for this record). The probes model a record currency the way authors
  do today, as a sibling text field. `sum` over a USD row of 100 and an EUR row of 100 answers `200 "USD"`. A `summary`
  roll-up over USD 100 and JPY 15000 answers `15100`. A derived measure across a `fixed` USD field and a `fixed` EUR
  field answers 200 with no currency. Grouping by the code gives correct per-group values, but the column carries one
  currency, so every group gets the same label.

### 2. The pull

One named overseas port and terminal customer (2026-08) needs three things:

1. invoice in the customer's currency;
2. reconcile at the rate of the document's date;
3. consolidate in one home currency.

In-tree author pull is zero. The measurement round counted 17 currency fields in `examples/**` at `3d9188502e`, and
none has a record currency. The hold of 2026-10-08 ended with this ruling (乙-现在: now, as an epic). The commitment,
as ruled: "R1 (about 4–5 agent-days) is the delivery the customer can rely on; R2 starts after the customer confirms
the consolidation terms (home currency, rate source, which date drives the rate)."

### 3. The shapes considered

The spec seat's verdict `6041482631` put four shapes to the maintainer. The design record `6464438764` argued them
again against how Dynamics 365, Odoo, NetSuite, SAP, Salesforce and Airtable model currency.

| Shape | What it is | Outcome |
|:--|:--|:--|
| A | Guard rails only: refuse today's silent cross-currency arithmetic | Rejected. It meets none of the three needs, and it cannot see the sibling-text workaround it would push authors into. |
| A′ | A, plus a declared record currency (`record` mode and a code field) and the grouped-aggregate refusal | Rejected as the end state. Invoicing works but consolidation does not. The design record advised against stopping here because the contract would have to change again after M0. |
| B | Dated rates and a CEL `convertCurrency()` | Rejected. It conflicts with the stdlib purity invariant. A formula is virtual and aggregates refuse it, so the converted amount can never be totalled. |
| **C′** | A′, plus `sys_exchange_rate` and a home amount computed at write and stored with its rate. No formula function. | **Ruled.** It meets all three needs. Existing aggregate readers total the stored home field without any change to the reader. |

The ruling chose C′. The reasons in the Outcome column are the analysis', not the ruling's.

Q0, where the record currency lives, had four options of its own:

- **A, a sibling code field.** Ruled.
- B, a hidden column injected by the platform. It is implicit and invisible to AI authors and to build validation.
- C, a value object `{amount, currency}`. It overturns ADR-0104 D1, migrates every stored currency column and revives
  `CurrencyValueSchema`.
- D, the status quo of one `fixed` field per currency. It cannot serve an open set of currencies.

## Decision

Every decision in this section comes from the ruling, and its words are quoted wherever the reading matters. A line
that cites the design record, a workload row or a card is context for the decision above it, and names its source.

### D1 — Shape C′

> "a record-mode amount field points at an ISO 4217 code field on the same object; a platform rate table by effective
> date; the home-currency amount computed AT WRITE from the document date's rate and STORED with the rate used; a
> missing rate refuses the write; a raw aggregate over a record-mode field refuses at build unless grouped by its code
> field; consolidation reads the stored home field. No CEL conversion function."

D2–D6 answer its sub-questions. D7 covers its parameters, D8 the design rules from the summon and D9 the release
pairing.

*Note (2026-11-09):* the quote above is ruling text and stays as ruled. Two of its clauses are amended by ruling A on
#31743: "an ISO 4217 code field on the same object" (see the note under D2) and "a raw aggregate over a record-mode
field refuses at build unless grouped by its code field" (see the note under D6).

*Note (2026-12-25):* the ruling on #45512 amends a third clause, "from the document date's rate", for a record that
names another (see the note under D5).

### D2 — Q0: the record currency lives in a sibling code field (letter A)

- An amount field declares `currencyMode: 'record'`. Its `currencyField` names a text field on the same object with
  `valueDomain: 'iso_4217_currency'`. That field's value is the record's currency.
- The amount's value stays a bare number, so ADR-0104 D1 is kept, not superseded. `record` is a third mode alongside
  `dynamic` and `fixed`.

> **Amended (2026-11-09, #31743) — a child follows its parent's currency through `master_detail`.** Maintainer
> ruling A, recorded in [`6739066323`](https://github.com/objectstack-ai/objectstack/issues/31743#issuecomment-6739066323),
> verbatim: "`currencyField` may name `<master_detail field>.<parent code field>`, so a child follows its parent's
> currency by construction". The first bullet above stands as written for every other amount. A one-segment
> `currencyField` names a code field on the same object. The two-segment form is admitted only when its first segment
> is a `master_detail` field of the amount's own object and its second names, on that field's target object, a code
> field of the kind the first bullet requires. The ruling names `master_detail` only, so a path through a `lookup`
> stays refused. Such an amount reads its record's currency from its parent row. The child stores no code of its own,
> and the explicit stored value of D8 rule 4 is the parent's code.
>
> **When a parent's currency changes after child rows exist, the parent's code field locks.** The record of the
> ruling states its condition, verbatim: "The amendment must state what happens when a parent record's currency
> changes after child rows exist. It picks one of these two, in the amendment itself, and does not leave the choice to
> the objectql child card:"
>
> - "the parent's code field locks once it has children; or"
> - "the children's home-currency projections are rewritten in cascade."
>
> The pick is the lock, the spec seat's, in claim
> [`6739159874`](https://github.com/objectstack-ai/objectstack/issues/31743#issuecomment-6739159874). Once a record
> has at least one child row whose amount's `currencyField` follows it through `master_detail`, an update that changes
> the record's code field, to another code or to blank, is refused. The seat's reasons, verbatim:
>
> - "D5 stores each conversion with its rate at write, and a cascade would re-rate stored history."
> - "D4 already locks the home currency once it is used."
> - "A cascade would make one parent write fan out without bound."
>
> The refusal is `VALIDATION_FAILED` / 400, the record-write envelope, answered before anything is written, with one
> `invalid_value` finding on the parent's code field. `invalid_value` is the finding D4's lock also carries, inside
> the settings write's own `SETTINGS_VALIDATION` envelope, for a well-formed value that the system's state refuses
> (`packages/services/service-settings/src/settings-service.ts`, where a write predicate's refusal becomes
> `invalid_value`). The message names the child object or objects whose rows follow the code. It says that the code
> can change once no child row follows it. Like D4's lock, "follows" is read at each write and never recorded, so
> the lock lifts once the last following child row is gone. **A child row in the recycle bin still follows its
> parent** ([ADR-0148](./0148-recycle-bin-separate-store-restore-under-original-ids-retention-in-days.md)): the lock
> counts it until the row is restored or purged. A restore writes the snapshotted row back as it was, with no
> projection (ADR-0148 D2), so a row deleted on its own, restored after its parent's code changed, would carry a home
> amount converted from a code its parent no longer holds. Not chosen: refusing such a restore instead, since the
> child stores no code and its snapshot carries none to compare the parent's against. Writing the same code again is not a change. Neither is
> setting a code on a record whose code is blank, the counterpart of D4 passing the first setting of an unset home
> currency: a child amount beside a blank code is refused at its own write (`ERR_CURRENCY_CODE_REQUIRED`, D8 rule 4),
> so no child has been converted from a code the parent never had. The lock is the engine's, on the record-write path
> every door shares, so REST, import, flows and bulk updates all meet it. Not chosen: rewriting the children's home
> amounts in cascade, for the three reasons above.

*Note (2026-11-09):* a metadata save that re-points a stored `record`-mode amount's `currencyField` answers 409
`DESTRUCTIVE_CHANGE` with the finding `currency_field_repointed` unless the caller sets `force`; the rule and its
reason are in the note under D5. It is not the lock above: the lock refuses a record write that changes the value of
a parent's code field, while the finding answers a metadata save that changes which field holds an amount's code.

### D3 — Q1: dated rates live in `sys_exchange_rate` (letter A)

- `sys_exchange_rate { currency, rate, effective_date, source }` is a platform system object.
- In v1, rows come from manual entry and import. Provider feeds come "by an app flow", which writes rows; the
  platform ships no feed.
- A missing rate refuses (D5).
- Which package owns the object is #27185's to settle against ADR-0029 D1, D3 and D6 and ADR-0028
  ([Open item](#open-items) 11). Workload row M1-1 and the epic's territory name `packages/platform-objects/src`,
  which ADR-0029 D6 is decomposing.

### D4 — Q2: the home currency is `localization.currency`, locked once used (letter A)

- The organization's home currency is the existing `localization.currency` setting. There is no second currency
  setting.
- It is locked "once a rate row or a home-amount declaration exists". M1-3 (#27198) builds the lock.
  `service-settings` has no write-side guard today that can refuse a value change on engine state (workload row M1-3).
  `config-change-audit.ts` runs after the fact, and the write-path predicate `providesConfidentiality` concerns secret
  posture, not a value change.

> **Amended (2026-12-22, #42881) — a record of the home currency locks it too.** Maintainer ruling C, recorded in
> [`7957706910`](https://github.com/objectstack-ai/objectstack/issues/42881#issuecomment-7957706910) and amended by
> [`7968256517`](https://github.com/objectstack-ai/objectstack/issues/42881#issuecomment-7968256517); the
> maintainer's words, verbatim and untranslated: 「记录过币种就永远不许改」. The second bullet's condition gains one
> more. While the database holds a record of the organization's home currency, a change or a clear of
> `localization.currency` is refused, whether or not any registered object or rate row still uses it: rows that an
> uninstall kept hold amounts already converted into the recorded currency. Where none uses it, the refusal and the
> Localization settings page state that lock with its reason. A save no longer ends a record. The two automatic ends
> of a record stay, by the maintainer's 「同意」 in the amending record. The record is described in
> [ADR-0007](./0007-settings-manifest-and-kv-store.md)'s note of 2026-12-20 and in the header of
> `packages/services/service-settings/src/localization-currency-record.ts`, which also states when a record ends. In
> [Consequences](#consequences), "keeps today's behaviour" holds only while no record stands.
>
> **Amended (2026-12-28, #46460) — with no record, stored data locks it, not a declaration.** Maintainer ruling,
> recorded in [`8142681234`](https://github.com/objectstack-ai/objectstack/issues/46460#issuecomment-8142681234); the
> maintainer's words, verbatim and untranslated: 「管理员确认，首笔金额后锁定」. The second bullet's "a home-amount
> declaration exists" is read as follows while the database holds no record of the organization's home currency:
>
> - A change of `localization.currency` is accepted while the organization has no exchange rate and no stored row
>   in any object that declares a home amount. An installed app that declares one locks nothing until its first row.
>   A boot writes a record only where such a row or a rate exists.
> - Any stored row holds the lock, an empty amount included, and so does a row in the recycle bin: both can come to
>   carry an amount without a new insert. The rows read are the organization's own and those of no organization.
> - A table that cannot be read is not "no rows": the change is refused, and the refusal says which objects could not
>   be read (`constraint.lockedBy: 'unread'`, the same `SETTINGS_VALIDATION` error).
> - The first row and the record are one unit of work where the driver has transactions: the row is converted into
>   the code that is recorded with it, and a record is written only with a stored row, so none is ever taken back.
>   A save that meets a first writer's open unit waits, and is refused whole once that unit has committed: no
>   setting named in that save is stored.
> - **The lock row.** A save and a first writer exclude each other on one row per organization, and one for the
>   deployment, in `sys_platform_setting` under the internal namespace `internal:home-currency-hold` (key as the
>   record's, value `"hold"`). It is the row a unit of work locks; it records nothing and decides nothing. A boot
>   and a new organization make it, a unit that finds none makes its own, and it is never deleted, a deleted
>   organization's included, as that organization's record is not. Deleting one by hand loses nothing: the next unit
>   makes it again. No settings page or settings API lists it (the namespace has no manifest); the diagnostic grid
>   over `sys_platform_setting` shows it beside the record's row.
> - **Known limit, accepted by the zone.** Where no unit can cover the write (a driver without transactions, as the
>   remote Turso transport, or an object on another datasource), the record is written after the row as before, and
>   a save of the currency made at the very moment of the first amount is not held apart: the row keeps the code it
>   was converted into, and the record may name the saved one. Before this amendment that save was refused, because
>   the declaration alone locked.
>
> Unchanged, by the condition in
> [`8142698182`](https://github.com/objectstack-ai/objectstack/issues/46460#issuecomment-8142698182): while a record
> stands, the change is refused as the note above says, declaration or not, and the record's two automatic ends
> judge as they did. A database that already holds a record is not released by this amendment.

### D5 — Q3: the conversion runs at write and is stored with its rate (letter A)

- At write, the engine computes the home-currency amount "from the document date's rate". It stores the result in the
  declared home field "with the rate used".
- "A missing rate refuses the write." Because the write refuses, no fallback value is stored in place of the missing
  one. The design record (§5) lists the fallbacks it rejected: a 1:1 rate, 「最近一条」, and a null home amount. What
  counts as missing in the first place is [Open item](#open-items) 2.
- A corrected rate reaches stored rows only through "an explicit recompute operation". Changing a rate row does not, on
  its own, rewrite stored home amounts.
- The declaration key is `homeAmount`. The ruling: "the `homeAmount` key never ships ahead of the engine".
  `homeAmount` is the declaration on the amount field, and `homeAmount.field` names the stored home field.
- **Whenever `homeAmount` is declared, both its document-date pointer and its rate pointer are required.** D1 stores
  the amount "with the rate used", and D8 rule 2 lets that rate live only in a field "declared by the app author and
  referenced by pointer". The conversion runs "from the document date's rate", and under the same rule the document
  date is an author-declared field named by a pointer, with no default for the engine to guess. Workload row M2-1 and
  #27191's card body draft the rate pointer as optional (`rateField?`). This record corrects that to required. Only the
  spelling of the two pointers is #27191's ([Open item](#open-items) 1).

> **Amended (2026-12-25, #45512) — a record that names another takes that record's stored rate.** The ruled
> clause (D1, restated in the first bullet above): "the home-currency amount computed AT WRITE from the document
> date's rate and STORED with the rate used". The maintainer's ruling, recorded in
> [`8066834206`](https://github.com/objectstack-ai/objectstack/issues/45512#issuecomment-8066834206), verbatim and
> untranslated: 「沿用原单汇率,锁定原单」. The option's text gives the rule, 「冲销单指明原单,用它当时的汇率,重算后仍抵平」,
> and the lock, 「原单被冲销后,日期和币种不能再改」. The exception is this and no more: for an amount whose record
> names another through `homeAmount.rateFrom`, the rate is the named record's stored rate, not the document date's.
> A record that names none converts as before. The engine alone still computes a stored home amount.
>
> **The pointer.** `rateFrom` is optional and spelled `LOOKUP.AMOUNT`, beside `rateDate` and `rateField`. `LOOKUP`
> is a single-valued `lookup` of the amount's own object that writes out `deleteBehavior: 'restrict'`: the default
> clears it when the named record is deleted, and the amount would then convert by its date. A `master_detail` is
> refused. `AMOUNT` is a `record`-mode amount with its own `homeAmount` on the object the lookup references.
> Amounts that share one `rateField` must take their rate through the same lookup, from amounts that share one
> too: one column cannot hold two rates. The object's parse judges `LOOKUP`, and `AMOUNT` where the lookup
> references that same object (`packages/spec/src/data/object.zod.ts#refuseDishonestHomeAmount`). The stack judges
> `AMOUNT`, and so does the engine registry at a save, an install and a reload, extensions included
> (`packages/objectql/src/record-currency-aggregate-door.ts#recordCurrencyFollowRefusal`). `currencyField` is not
> widened: its path through a `lookup` stays refused (D2). Units get no twin (`unitConfig.baseQuantity`,
> [ADR-0158](./0158-units-of-measure-standard-unit-table-org-units-quantity-unit-declaration-base-quantity.md)).
>
> **The write.** With the lookup filled, the stored rate is the named record's, unrounded. The document date is not
> read, so a blank one passes and no rate row is needed. An amount in the home currency is judged the same way. An
> update that fills, clears or re-points the lookup converts again. Cleared, the amount converts by its date, at
> the rate the table holds then. An amount equal to the named one, or its exact opposite, stores the named home
> amount with that sign. This is the single exception to "never a copied-in number" (header of
> `packages/objectql/src/home-amount-projection.ts`): a reversal must cancel its original to the last digit,
> whatever a second division would give. The recompute applies it too. Part credits each round once, so their
> home amounts need not sum to the original's.
>
> **Refusals.** None falls back to the document date. A named record the writer's read door does not return
> answers `reference_not_found` on the lookup, as a missing one does, whichever organization holds it. So does a
> system write that names a missing record. Only a record the door returned is judged further: `invalid_value` on
> the lookup (`VALIDATION_FAILED` / 400) when it is the record itself, belongs to another organization, stores no
> rate or is in another currency, or when its currency cannot be read. No message states a value of the named
> record, and no error code is new. The engine reads the named record's rate and home amount itself: the writer's
> field permissions on that record play no part in what is stored. What it stores on the follower is from then on
> governed by the follower's field permissions. For administrators: give a follower's rate and home fields the
> same field permissions as the original's.
>
> **The lock.** The ruling picks the lock over leaving the original free to change, where one edit would leave the
> pair apart. No cascade is this amendment's own reading, for D2's reason: a cascade "would re-rate stored
> history". While a row names a record through such a lookup, an update of that record is refused when it changes
> its document date, its currency or the record it follows itself, or when it would convert the amount again at
> another rate than the stored one, or at none. The ruling names the first two; the others move the same stored
> rate. The answer is D2's `invalid_value`, before anything is written. Its limits: the same value again, or a
> first date or code over a blank one, passes where the stored rate stays the same or where none was stored. A
> follower in the recycle bin counts, as in D2. The lock lifts once no row names the record. For a write refused
> as converting at another rate, the remedy is to recompute first, then write: the explicit recompute is not
> held, for the record it writes and nothing else. Where the write would leave the amount no rate, the remedy is
> to reverse the record with a new one. A `validate()` preview sees no converted rate, so it names neither
> refusal; the write does. A delete is `restrict`'s to refuse, on live rows. A follower restored after its
> original was deleted returns as stored: a write that converts it answers `reference_not_found`, and a recompute
> skips it for the first reason below.
>
> **The recompute.** Amounts that name no record convert first, then the others, the shortest chain first. Under
> `--since`, an amount that names a record is in the window when the record its chain ends at is, so a pair moves
> together. One whose chain reaches no end, by a loop or a missing record, is in every window. Two skip reasons
> are added: a named record that gives no rate, and a loop. A record that names itself is refused at write and the
> lock stops a longer loop, so a loop stands only in rows the engine did not judge. A run covers one object and
> does not write followers on another: the report names them and counts those that store another home amount or
> rate than a write would now. Until that count is zero the run is not complete, as with a skipped row: the
> command exits non-zero and the audit entry carries the count
> (`packages/objectql/src/home-amount-recompute.ts#homeAmountRecomputeComplete`).
>
> **Removing or re-pointing `rateFrom`** on a stored amount converts nothing, and the next write or recompute would
> convert each follower at another rate. The save answers 409 `DESTRUCTIVE_CHANGE` with a finding of its own, lifted
> by `force`, as `currency_field_repointed` is (note below).

*Note (2026-11-09):* re-pointing a stored amount's code field is a destructive change. D5 converts at write and stores
the result "with the rate used". A stored home amount changes only when a write of its row projects again (one that
touches the amount, its code, its document date, the home field or the rate field) or through "an explicit recompute
operation", and a metadata save is neither. An amount's value is a bare number (ADR-0104 D1), so a metadata save that
points a `record`-mode amount's `currencyField` (D2) at another code converts nothing: every stored row keeps its
number and is read in the currency the new pointer holds, and any stored home amount and rate stay converted from the
code the old pointer gave. The Phase 3a destructive gate of the metadata save
(`packages/metadata-protocol/src/protocol-write-face.ts#detectDestructiveObjectChanges`) raises the finding
`currency_field_repointed` when an `object` save changes a stored amount's non-blank pointer to another non-blank
pointer, in all four directions between a sibling code field and the two-segment `master_detail` path of the D2
amendment. Pointers compare as written, so the same pointer saved again raises nothing. The save is refused before
anything is written, 409 `DESTRUCTIVE_CHANGE` with the finding in its `issues`, unless the caller sets `force`
(`?force=true` on the metadata `PUT`; a door that accepts no `force` names its own way in the message,
`packages/metadata-protocol/src/protocol-write-face.ts#destructiveChangeRemedy`). The finding has its own code. It is
the sibling of `currency_mode_to_record` ([Open item](#open-items) 13), not a `field_type_change`, which fires only
when a field's `type` changes. Like its sibling, it reads no row, fires only where a previous version of the object
exists, and is lifted by the same `force`. The message names the remedies that exist. For a sibling pointer, rows
whose new code is blank take the code backfill of Open item 13, `os migrate record-currency-codes` or, with no shell,
`POST /api/v1/meta/_migrate-record-currency-codes`. A path pointer has no backfill, since the child stores no code;
that edge stays open as Open item 14. When the amount declares `homeAmount` before and after the save, the message
names `os migrate recompute-home-amounts`, the explicit recompute operation of the third bullet and a shell command
with no REST door, to re-derive the stored home amounts from the new code. That holds for a sibling pointer. For a
path pointer the command fails on `main`: it projects the dotted pointer as a column, which the engine refuses
`INVALID_FIELD` / 400 before any row is read, so no home amount is re-derived until #31911 resolves the parent's code
there. When the save drops `homeAmount`, the message says nothing re-rates them. Landed by #31949 in PR #31969
(`33ab84f9`).

*Note (2026-11-11):* the wait above is resolved by #31911 in PR #32216 (`193491823`). `os migrate
recompute-home-amounts` now selects a path pointer's `master_detail` column instead of the dotted pointer, reads each
page's parents as a write reads them, and converts each row from its parent's code
(`packages/objectql/src/home-amount-recompute.ts#recomputeHomeAmounts`). A row whose parent holds no code, or names a
parent the run cannot read, is listed as `code_blank`, and the remedy names the parent's code, not
`os migrate record-currency-codes`. So the recompute that the `currency_field_repointed` message names runs for a path
pointer as it does for a sibling pointer. The code backfill still refuses a path pointer, `INVALID_FIELD` / 400 before
any row is read (`packages/objectql/src/record-currency-backfill.ts`); that is the third edge of Open item 14.

*Note (2026-12-29):* maintainer ruling of 2026-12-29, asked 「原金额对某人隐藏时，本位币金额要不要自动跟着隐藏？」:
「自动跟着隐藏」. The stored home amount (`homeAmount.field`) follows the field-level security of the amount that
declares it, as a computed field follows its inputs
(`packages/plugins/plugin-security/src/field-masker.ts#readComputedFieldInputs`): a reader who is not served the amount
whole is not served its home amount, and no key turns that off. The rate field, the code and the document date keep
their own permissions, so the advice of 2026-12-25 above now reads: give a follower's amount and rate the same field
permissions as the original's.

### D6 — Q4: raw aggregates over a record-mode field refuse, and consolidation reads the home field (letter A)

- A raw aggregate over a record-mode amount refuses at build unless it groups by that amount's code field.
- Consolidated totals aggregate the stored home field. The home field is an ordinary stored currency field, so the
  aggregate readers that exist today total it without any change to the reader (design record §7). Those readers are
  the ObjectQL aggregate, `summary` roll-ups, analytics datasets and cubes, grid footers and metric tiles.
- The workload rows place the refusals in existing doors: the ObjectQL aggregate-by-field-type door and `summary`
  registration (M0-2, #27186), and the analytics cube measure door (M0-3, #27187).

> **Amended (2026-11-09, #31743) — a roll-up through `master_detail` over children that follow their parent is
> admitted.** Ruling A, verbatim: "A `summary` rolled up through that same master_detail is single-currency by
> construction, and is admitted in the parent's currency." A `summary` totals the children of one parent. When the
> child amount's `currencyField` follows that parent through the `master_detail` the `summary` rolls up through (see
> the note under D2), every row it reads is in the parent's currency. The roll-up is then not a raw aggregate across
> currencies, and the first bullet does not refuse it. It is admitted only through that very `master_detail` field.
> A `summary` over a child amount that has its own code field, or one that rolls up through any other relation, is
> refused as the first bullet says. The admitted roll-up is in the parent's currency, the code the parent's code field
> holds, and the lock under D2 keeps that true once children exist. How the `summary` field spells its currency is
> #31910's to settle against this note. Every other aggregate over such a child amount is unchanged: the ObjectQL
> aggregate and the analytics dataset and cube measures keep the first bullet. Whether grouping by the
> `master_detail` field, or by the parent path, counts there as grouping by the code field is
> [Open item](#open-items) 14. Consolidation still reads the stored home field (second bullet).
>
> **Execution (2026-11-09).** The amendment changes no code. At `origin/main` `6a8f4151`, these sites enforce D2 and
> D6 as first written, and each refuses what the amendment admits until its child lands:
>
> - `packages/spec/src/data/field.zod.ts#refuseRecordModeKeyMismatch` requires `currencyField` under `record`, and
>   `packages/spec/src/data/object.zod.ts#refuseDishonestRecordCurrencyField` refuses a pointer that names no code
>   field of the same object. `packages/spec/src/data/object.zod.ts#refuseDishonestHomeAmount` compares the pointers
>   of amounts that share a rate field.
> - `packages/objectql/src/validation/record-currency-code.ts#recordCurrencyFieldOf` reads the pointer as a sibling
>   field name. Its readers are `packages/objectql/src/validation/record-currency-code.ts#recordCurrencyPairs` (the
>   blank-code guard of D8 rule 4), the write-time projection
>   (`packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`), the code backfill
>   (`packages/objectql/src/record-currency-backfill.ts#backfillRecordCurrencyCodes`) and the aggregate door.
> - `packages/objectql/src/record-currency-aggregate-door.ts#recordCurrencySummaryRefusal` refuses every `summary`
>   over a `record`-mode child amount at registration, in both registration orders.
>
> The children, each `Blocked-by: #31743`:
>
> - [#31910](https://github.com/objectstack-ai/objectstack/issues/31910) (`domain:spec`): the two-segment
>   `currencyField` and the `summary` admission in the schema.
> - [#31911](https://github.com/objectstack-ai/objectstack/issues/31911) (`domain:server`): resolving the parent's
>   code in objectql's projection, code guard, backfill and roll-up, and the lock under D2.
> - [#31912](https://github.com/objectstack-ai/objectstack/issues/31912) (`domain:ui`): the Console draws the child
>   amount and the roll-up in the parent's currency.

### D7 — Parameters 1–4 (the workload's defaults, uncontested)

| # | Parameter | Ruled value |
|:--|:--|:--|
| 1 | Backfill when a historical rate is missing | Report and skip the row, and apply the rest |
| 2 | Who edits `sys_exchange_rate` | Organization admins only |
| 3 | Rate direction | "1 home unit = `rate` units of the foreign currency" |
| 4 | Precision of `rate` | "12 significant decimals", ruled as **scale 12** (ruling `6469382727`) |

- **Parameter 3 as arithmetic.** An amount `A` in currency `X`, whose rate row says `r`, is `A ÷ r` home units. The
  home amount is the record amount **divided by** `rate`. Workload row M2-2 writes the projection as
  "amount × rate", which is the inverse convention, and #27192's card body repeats the product. That card's own
  two-minute check is the division: USD 10,000 at 0.1389 gives ¥71,994.24. #27192 follows parameter 3.
- **Parameter 1 governs the recompute and backfill** (M2-3, #27193). It does not govern the write path, where D5's
  refusal holds.
- **Parameter 4's unit** comes from ruling [`6469382727`](https://github.com/objectstack-ai/objectstack/issues/27185#issuecomment-6469382727) on #27185: "scale 12 — twelve digits after the
  decimal point, total precision 24, decimal arithmetic, never float". The `rate` column is a decimal with precision 24
  and scale 12.

### D8 — Design rules recorded from the summon

1. **No platform or tenant switch.** "the declaration `currencyMode: 'record'` is the switch". Nothing turns
   multi-currency on for an organization or a deployment.
2. **No injected columns and no fixed field names.** "every currency-related field is declared by the app author and
   referenced by pointer". The naming convention (`currency_code`, `AMOUNT_home`, `AMOUNT_rate`) is guidance in
   `skills/**`, "never a contract".
   *Note (2026-12-25):* `homeAmount.rateFrom` (D5) is one more such pointer, to fields the author declares.
3. **"Enabled currencies" are derived, not a setting.** They are the home currency, plus every currency with a rate
   row, plus the codes already used.
4. **The form pre-fills the organization's currency at the renderer, and the stored value is always explicit.** This
   record reads the rule to mean that the organization's currency reaches a new record only as a pre-filled value the
   user submits, and that the server never fills in the code. #27186's refusal of a blank code (drafted as
   `ERR_CURRENCY_CODE_REQUIRED`, workload row M0-2) is the enforcement that makes the reading true.
5. **Metadata never names the home currency.** "the home field is a `dynamic`-mode currency field", so it displays in
   `localization.currency`, as every `dynamic` field does.

   The measurement round and the design record (§9, §10) drafted the home field as `fixed` to the home currency. Rule
   5 replaces that with `dynamic`, and workload row M2-1 already reads `dynamic`. #27191 builds on the ruled `dynamic`.

### D9 — Release pairing (the only half-state risk)

As ruled:

- **R1** = #27157 + this ADR + M0-1..M0-4 "in ONE Version Packages release (a published `record` mode without the
  refusals and the per-row display is worse than today)".
- **R2** = M1 + M2-1..M2-3 (+ M3-2's read-only display) "in ONE release (the rate table's only reader is the
  write-time projection; the `homeAmount` key never ships ahead of the engine)". M1 "is therefore developed in parallel
  but released with M2".
- **R3** = "the rest of M3".

The cards that carry each release are listed in the epic #8345 body:

| Release | Ruled members | Cards |
|:--|:--|:--|
| R1 | #27157, the ADR, M0-1..M0-4 | #27157; #27183 (this record, numbered M3-4 in the workload rows); #27184 M0-1; #27186 M0-2; #27187 M0-3; #27188 M0-4 |
| R2 | M1, M2-1..M2-3, M3-2's read-only display | #27185 M1-1; #27190 M1-2; #27198 M1-3; #27191 M2-1; #27192 M2-2; #27193 M2-3; #27196 M3-2 |
| R3 | the rest of M3 | #27195 M3-1; #27197 M3-3 |

The epic body also files three cards that the ruling's pairing does not list. Under R1 it files #27182, the
`CurrencyValueSchema` retirement (the ruling calls it a prerequisite, and M0-1 is blocked by it), and #27189, the M0-5
docs page. Under R2 it files #27194, M2-4. Those placements are the epic PM's, not the ruling's. The epic PM marks each
R1 and R2 pull request "⛔ not released alone — pairs with …". Under Prime Directive #15, the maintainer merges
Version Packages, and the epic body says that happens only when a pair is complete.

*Note (2026-11-04):* amended by ruling [`6539345871`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6539345871) on #8345, letter A′,
maintainer 「同意」 (2026-10-31T05:03Z). **18.3.0 carries R1 and the R2 core together.** Version Packages #26517
waited for PR #28302 and PR #28297 to land, and its version commit `83d7e4ae` (merged 2026-11-03) consumed
`sys_exchange_rate` (#27185, PR #27246 `194e66c0`), `currencyConfig.homeAmount` (#27191, PR #28096 `73b72709`), the
write-time home projection (#27192, PR #28302 `6762dd91`) and the `localization.currency` lock (#27198, PR #28297
`291bf44a`); each package's `## 18.3.0` section names its entry (`packages/objectql/CHANGELOG.md`,
`packages/spec/CHANGELOG.md`, `packages/platform-objects/CHANGELOG.md`,
`packages/services/service-settings/CHANGELOG.md`), and so does `content/docs/releases/v18/18-3.mdx`. The pairing
rule above holds as written: no declaration shipped without the engine that fills it. What the ruling changes is the
release gate of ruling [`6522614678`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6522614678) on #8345 (letter A, 2026-10-30: R2 is
built now and released once the customer confirms the consolidation terms of Context §2), in one respect: the R2 core
was released ahead of that confirmation, because the three terms are configuration axes — `localization.currency`,
the rate table's `source` values, the author's `rateDate` pointer — that the engine hard-codes none of, so the
customer has no R2 rows to recompute. **R2.1** is #27193 (the recompute), #27190 (the import check) and #27196 (the
home field's read-only display), released in a later Version Packages; none is a half-state, since the home and rate
fields are `readonly` and render as such. Not chosen: A (merge #26517 before #28302, the half-state this section
forbids), B (hold #26517 until the customer confirms), C (a registration-time refusal of `homeAmount` as a release
switch in code).

*Note (2026-12-25):* "the `homeAmount` key never ships ahead of the engine" binds `homeAmount.rateFrom` too (D5):
the key, the engine and the recompute ship in one release. The Console's preview line
(`ui/packages/fields/src/widgets/homeAmountPreview.tsx#HomeAmountPreview`) belongs in that release: until it reads
the pointer, it shows the date's rate while the save stores another.

## Non-goals

These are outside this decision, and each would need a decision of its own. The first eight are the workload rows'
"What is not in this list", each "a capability with no pull in tree". The last comes from the design record §13.

- A CEL `convertCurrency()`. The shape rules it out (D1), and it conflicts with the purity rule in the header of
  `packages/formula/src/stdlib.ts`.
- Read-time conversion.
- A built-in provider feed (ECB or similar). An app flow writes rows instead (D3).
- N×N pair rates. Every rate is against the home currency.
- A per-user display currency.
- Period-end revaluation and unrealised FX gains.
- More than one home currency per organization (multi-entity consolidation).
- Locale rounding rules.
- Rates shared across organizations at platform level. The design record §13 calls this "another decision, not this
  phase".

D8 already excludes a switch, injected columns, fixed field names and a setting for enabled currencies.

## Consequences

- **`record` and `homeAmount` are additive.** `record` is a new mode, `dynamic` and `fixed` keep their meaning and
  stored rows are not touched. R1's one narrowing of what an author can write is #27157's: a `fixed` field must name
  its code. Each consumer's semver is its own changeset's to declare, not this record's.
- **Two steps cannot be undone once used** (design record §13). One is the home-currency lock. The other: an object
  with record-mode amounts and a home field returns to a single currency only through a data migration.
- **Today's relabel hazard closes where the feature is used** (the measurement round's Q2 recommendation). Once the
  lock holds, a change to `localization.currency` can no longer relabel stored amounts. An organization with no rate
  row and no home-amount declaration keeps today's behaviour.
  *Amended (2026-12-22, #42881):* that last sentence holds only while the database holds no record of the
  organization's home currency; while a record stands, the change is refused (D4).
  *Amended (2026-12-28, #46460):* and with no record, a home-amount declaration alone no longer locks: the lock
  holds from the first exchange rate or the first stored row of a declaring object (D4).
- *Amended (2026-11-09, #31743):* **a child can follow its parent's currency, and the parent's code then locks.** The
  amendment admits two declarations that D2 and D6 refused: the two-segment `currencyField` and a `summary` through
  that `master_detail`. Both are additive, and nothing an author wrote before changes meaning. Its one new refusal is
  on data: a change of a record's code field is refused while a child row follows it, a binned row included; the
  same code again, or a first code over a blank one, passes (D2). That refusal binds only
  records with such children, so no stored row is touched. It is not a third step that cannot be undone, because it
  lifts once the following child rows are gone. Each child's changeset declares its own semver.
- **Every converting write adds a rate lookup.**
- **The fraction-digit values may get their first reader.** That depends on [Open item](#open-items) 3.
  *Note (2026-11-04):* they did, in PR #28302 (`6762dd91`): the write-time home projection rounds to them, read as
  CLDR fraction digits rather than ISO 4217 minor units ([Open item](#open-items) 3;
  `packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`).
- **The docs start from a true baseline.** #27158 (closed) removed the two docs claims of exchange rates and a stored
  currency code. At `cdec7473`, `git grep -n -E "Money with exchange rates|Store amount \+ currency code" -- content/docs`
  prints 0 lines. The M0-5 currency page (#27189) builds on that baseline.

## Open items

The ruling does not decide the items below. Each belongs to the card named, and is settled under that card's review.
Where a source leans one way, the lean is quoted here, not adopted. This record is amended with each answer.

1. **The spelling of the document-date pointer and the rate pointer** (#27191). Only the names are open. Both
   pointers are required whenever `homeAmount` is declared (D5, from D1 and D8 rule 2). The optional `rateField?` of
   workload row M2-1 and #27191 is corrected to required. Workload row M2-1 drafts the names `rateDate` and
   `rateField`; in that draft, `rateDate` is "a `date`/`datetime` field on the same object (⛔ no default)". The design
   record §6 says the document date must not default to `created_at` (「⛔ 不默认 created_at」).
   *Note (2026-10-31):* settled: the pointers are spelled `rateDate` (the document date) and `rateField` (the rate
   used), the names workload row M2-1 drafts, landed in PR #28096 (`73b72709`). Beside them `homeAmount.field` names
   the home field, and all three are required with no default
   (`packages/spec/src/data/field.zod.ts#HomeAmountSchema`). `rateDate` names a `date` or `datetime` field on the
   same object (`packages/spec/src/data/object.zod.ts#HOME_AMOUNT_RATE_DATE_TYPES`) and `rateField` a `number` field;
   both the home and the rate field declare `readonly: true`, and the object judges what each pointer names
   (`packages/spec/src/data/object.zod.ts#refuseDishonestHomeAmount`). Review: contract review
   [`6526217217`](https://github.com/objectstack-ai/objectstack/pull/28096#issuecomment-6526217217) on PR #28096.
2. **Which row counts as "the document date's rate"** (#27192). The ruling says "a platform rate table by effective
   date". Workload row M2-2 and the measurement round read this as the row with the latest `effective_date` on or before
   the document date. The measurement round also rules out a "nearest-future rate". The design record §5 says
   「⛔ 不取最近一条」 (do not take the most recent row). The predicate fixes what counts as missing, and #27192 pins it
   with tests.
   *Note (2026-11-04):* settled, as workload row M2-2 read it: the row is the organization's `sys_exchange_rate` row
   for the record's currency with the latest `effective_date` on or before the document date; a later row never
   applies, and no row in force refuses `ERR_EXCHANGE_RATE_MISSING` (D5, item 9). Landed in PR #28302 (`6762dd91`):
   the engine reads `where: { currency, effective_date: { $lte: onOrBefore } }` with `onOrBefore` the document day,
   `orderBy: [{ field: 'effective_date', order: 'desc' }]`, `limit: 1`, as a system read in the row's own
   organization, so one organization's rate never converts another's amount
   (`packages/objectql/src/engine.ts#homeAmountServing`); a row whose `rate` is not a positive decimal counts
   as missing, and a batch asks the table once per organization, currency and day
   (`packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`, `#memoizeHomeAmountServing`). The document
   date is the day of the field `homeAmount.rateDate` names: a `date` value is its own day; a `datetime` value is its
   calendar day in the organization's `localization.timezone`, UTC when the setting is unset or unknown to the host,
   never the writer's request zone, so a REST write, an import and a flow pick the same rate for the same stored
   instant — ruling [`6539345871`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6539345871) on #8345, letter B
   (`packages/formula/src/home-amount-arithmetic.ts#documentDateOf`; the zone rides the same settings bridge as the
   home currency, item 4). Not chosen: A, the UTC day now and the organization's zone as a later card, a semantic
   change over stored rows once released. A foreign-currency amount with a blank document date is refused
   `VALIDATION_FAILED` with `required` on the date field (item 9). Review: contract review
   [`6539117549`](https://github.com/objectstack-ai/objectstack/pull/28302#issuecomment-6539117549) and its delta
   [`6539668963`](https://github.com/objectstack-ai/objectstack/pull/28302#issuecomment-6539668963) on PR #28302.
3. **Arithmetic and rounding of the home amount** (#27192). The design record §5 and workload row M2-2 round to the
   minor units of the home currency's ISO 4217 code, read from `CURRENCY_FRACTION_DIGITS`. The epic body's risk note
   says money is computed in minor-unit integers or decimals, not floating point (「浮点算钱用最小单位整数或 decimal」).
   Neither point is in the ruling.
   *Note (2026-11-04):* settled, with one correction to the sentence above: the digit count is CLDR's, not ISO 4217's.
   Landed in PR #28302 (`6762dd91`). The home amount is the record amount divided by the rate (D7 parameter 3), in
   exact scaled-decimal arithmetic over `BigInt` with no float step, rounded **once, half away from zero** (accounting
   `HALF_UP`; `1.005` stores `1.01`, `-0.125` stores `-0.13`) to the home currency's fraction digits, and stored as the
   rounded decimal's own spelling, the bare number ADR-0104 D1 requires
   (`packages/formula/src/home-amount-arithmetic.ts#divideToPlaces`, `#divideRoundHalfAwayFromZero`, `#toScaledDecimal`;
   moved there unchanged from `packages/objectql/src/home-amount-projection.ts`, which imports them back, on 2026-11-08
   in #31609, so the form's live home-amount preview reads the engine's one copy).
   The rate is stored in `homeAmount.rateField` **unrounded**, as the rate row holds it, so the
   stored home amount reproduces from the stored amount and rate
   (`packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`); a `scale` declared on that field reaches
   display only, since every numeric column takes the one `decimal(65, 30)` representation
   (`packages/spec/src/data/numeric-column-representation.ts#numericColumnFor`), and whether the spec should refuse a
   `rateField` scale below 12 is spec-lane work the review escalated, not decided here. The digit count is
   `CURRENCY_FRACTION_DIGITS[home]`, which is **CLDR's fraction digits** (`currencyData`, a checked-in snapshot), not
   ISO 4217 minor units: for about seventeen codes the two differ — `IQD` 0 where ISO 4217 says 3; `HUF`, `COP`, `IDR`,
   `PKR` and other codes whose minor unit CLDR records as unused 0 where ISO 4217 says 2 — and CLDR's count applies
   (JPY 0, USD and CNY 2, KWD 3; USD 10,000 at 0.1389 into CNY stores 71994.24). The table is exported from
   `@objectstack/spec/data` for this one reader (`packages/spec/src/data/index.ts`). The contract review flagged the
   "ISO 4217 minor units" wording and recommended CLDR
   ([`6539117549`](https://github.com/objectstack-ai/objectstack/pull/28302#issuecomment-6539117549), F1 and should-fix S2); ruling `6539345871` ordered that
   wording corrected per S2 before #28302 merged, and this note carries the same correction.
4. **A home-amount declaration or a converting write while no home currency is set** (#27192, #27198).
   `localization.currency` may be unset (its manifest entry says `required: false`, and there is no platform
   default). The ruling locks the setting once used. It does not say what happens while the setting is unset. The sources rule out a
   silent default (design record §9: no CNY default).
   *Note (2026-11-04):* settled by refusal: a converting write while `localization.currency` is unset, or holds no
   ISO 4217 code, is refused `ERR_HOME_CURRENCY_UNSET` / 400 before anything is written, and no default is stored or
   assumed (`packages/objectql/src/home-amount-projection.ts#HomeCurrencyUnsetError`, thrown by
   `packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`). Landed in PR #28302 (`6762dd91`). The
   contract review judged the refusal against D5's rejected fallbacks (a null home amount is the one D5 rejects) and
   D8 rule 5 (no place in metadata for a default), and gave the condition its own code because its remedy, setting
   the setting, differs from a missing rate's, adding a row
   ([`6539117549`](https://github.com/objectstack-ai/objectstack/pull/28302#issuecomment-6539117549), ③.1;
   `packages/spec/src/api/error-code-ledger.zod.ts#ERROR_CODE_LEDGER`). The engine reads the setting for the row's
   organization through `ObjectQL.setHomeLocalizationResolver`
   (`packages/objectql/src/engine.ts#setHomeLocalizationResolver`), which `ObjectQLPlugin` wires to the `settings`
   service's `localization.currency` and `localization.timezone` in one grouped read (`packages/objectql/src/plugin.ts`):
   no `settings` service, or an unregistered namespace or key, reads as unset and refuses, while any other settings
   error is the write's failure, never an unset setting. The refusal is at write, not at registration: a `homeAmount`
   declaration is admitted while the setting is unset, and the first converting write refuses. The lock (#27198, PR
   #28297 `291bf44a`) refuses a change to a set value once a rate row or a home-amount declaration exists (D4) and
   passes the first setting of an unset value: nothing has been converted into a currency that does not exist
   (`packages/services/service-settings/src/localization-currency-lock.ts#localizationCurrencyWritePredicate`).
5. **The unit of parameter 4.** Settled, and moved to D7: scale 12, ruling `6469382727` on #27185. The entry stays so
   that the numbers of the items below do not change.
6. **A record currency equal to the home currency** (#27192). Workload row M2-2 reads "same-currency-as-home ⇒ rate
   1, no lookup". The ruling does not say whether such a write needs a rate row.
   *Note (2026-11-04):* settled as the row reads it: a record currency equal to the home currency converts at rate `1`
   with no rate lookup, so no rate row is needed and none is read; the home amount is still rounded to the home
   currency's fraction digits (item 3), and the rate field stores `1`
   (`packages/objectql/src/home-amount-projection.ts#projectHomeAmounts`, the arm where the code equals the home
   currency). Landed in PR #28302 (`6762dd91`).
7. **Uniqueness and audit of rate rows** (#27185). The design record §5 and the measurement round make rows unique per
   organization, currency and date. Workload row M1-1 says "unique (currency, effective_date); tenant scope;
   admin-only permission set; audit on". Parameter 2 fixes only who edits.
8. **A row that a backfill skips** (#27193). Parameter 1 skips and reports a row whose historical rate is missing,
   which leaves that row's home field unconverted. The design record §5 warns that `sum` silently ignores an empty home
   amount. #27193 decides how the gap stays visible after the report.
9. **Refusal codes and messages** (#27186, #27187, #27192). The workload rows draft `ERR_CURRENCY_CODE_REQUIRED` and
   `ERR_EXCHANGE_RATE_MISSING`. The codes and their envelope follow ADR-0112. The missing-rate refusal names the
   currency and the date (design record §5, workload row M2-2).
   *Note (2026-11-04):* settled: three codes are registered in ADR-0112's extension ledger under
   `@objectstack/objectql` (`packages/spec/src/api/error-code-ledger.zod.ts#ERROR_CODE_LEDGER`), each a 400 answered
   before the driver is asked to write the row. `ERR_CURRENCY_CODE_REQUIRED`, a `record`-mode amount beside a blank
   code (#27186, PR #27339 `57c51aab`;
   `packages/objectql/src/validation/record-currency-code.ts#RecordCurrencyCodeRequiredError`, whose `field` names
   the code field to fill). `ERR_EXCHANGE_RATE_MISSING`, no rate row in force on the document date (item 2): the
   message names the currency, the date, the home currency and Setup → Exchange Rates, and says a missing rate is
   never replaced by 1, by a later rate or by an empty home amount
   (`packages/objectql/src/home-amount-projection.ts#ExchangeRateMissingError`). `ERR_HOME_CURRENCY_UNSET`, no usable
   home currency (item 4; `packages/objectql/src/home-amount-projection.ts#HomeCurrencyUnsetError`). The last two
   landed in PR #28302 (`6762dd91`). Two further refusals reuse the existing `VALIDATION_FAILED` vocabulary rather
   than a new code: `required` on the document-date field when a foreign-currency amount has no document date, and
   `invalid_value` when one predicate update would convert the matched rows to different home amounts, which one
   statement cannot store, so those rows are updated by id
   (`packages/objectql/src/home-amount-projection.ts#settleBulkHomeAmounts`). The analytics doors (#27187) refuse
   with existing codes, as the Status block says. `validate()` previews the same projection and answers each refusal
   as the row's finding with the same code, so a dry run refuses what the write refuses
   (`packages/objectql/src/engine-references-and-master-detail.ts#previewHomeAmounts`,
   `packages/objectql/src/engine-validate.ts`). With the third code, the Status block's "only ledger additions"
   sentence is corrected above.
10. **Which aggregates count as "raw"** (#27186, #27187). The sources list `sum`, `avg`, `min` and `max`; `count`
    reads no amount. The per-row `currency` on grouped analytics results (workload row M0-3) is the contract half of
    #27187.
11. **The owner package of `sys_exchange_rate`** (#27185). Workload row M1-1 and the epic's territory name
    `packages/platform-objects/src`. ADR-0029 D1, D3 and D6 give a first-party capability ownership of its `sys_*`
    objects and decompose `platform-objects`, and ADR-0028 (Deferred) records the `sys` namespace design. #27185
    settles the owner against them.
    *Note (2026-10-30):* settled: `@objectstack/platform-objects` owns it (D3's one owner per object), landed in PR
    #27246 (`194e66c0`). The table's one reader is the ObjectQL engine's write path, present in every composition that
    can write a record, so it has no on/off capability boundary of its own (ADR-0029 D2) and no service or plugin
    package would own it; it registers with the engine-facing infrastructure objects `sys_migration` and `sys_secret`,
    and workload row M1-1 names the same package. Settlement:
    [`6511509227`](https://github.com/objectstack-ai/objectstack/issues/27185#issuecomment-6511509227) on #27185.
12. **Whether today's cross-currency arithmetic between `fixed` fields of different codes is refused** (epic #8345).
    Two shapes: a measure `currency` that contradicts a `fixed` field's code, and a derived measure over two different
    `fixed` codes, which Context §1 counts among today's silently wrong numbers. The ruling on #27119 did not decide
    this: the ruled D1 sentence names only record-mode fields. The epic PM seat decided, in
    [`6485365183`](https://github.com/objectstack-ai/objectstack/issues/27187#issuecomment-6485365183) on #27187, that
    the R1 analytics card #27187 confines its compile guards to record-mode amounts; PR #27338's commit `507ed8f9` is
    the tree evidence. The general `fixed`-versus-`fixed` guard stays undecided. The authority is the maintainer's, and
    epic #8345 carries the question
    ([`6485374827`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6485374827)).
    *Note (2026-10-30):* settled: the maintainer ruled both shapes refused at dataset compile, letter A
    ([`6486427200`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6486427200) on #8345).
    Card #27579 landed it in PR #27991 (`6dc06b2e`): a measure `currency` that differs from its `fixed` field's code,
    and a derived measure, whatever its op, over two different `fixed` codes answer `DATASET_INVALID`; a `count`
    operand is not compared. A `fixed` code is not judged against `localization.currency`, and `currency` over a
    `dynamic` field still wins.
13. **An amount field switched to `currencyMode: 'record'` on an object that already holds rows** (#27577). A
    `dynamic` or `fixed` field that turns `record` leaves its stored rows with an amount beside a blank code. No row is
    refused for resting (ADR-0113 D1): the D8 rule 4 write guard refuses the next write that touches the pair
    (`ERR_CURRENCY_CODE_REQUIRED`), and until the code is written the row shows a plain number, falls into the null
    group of a grouped aggregate and sits outside every currency-paired filter. PR #27339's contract review
    ([`6490309706`](https://github.com/objectstack-ai/objectstack/pull/27339#issuecomment-6490309706), item ③)
    escalated whether the switch is refused while such rows exist or a backfill is owed; this record decided neither.
    *Note (2026-10-30):* settled: the maintainer ruled letter B
    ([`6492000994`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6492000994) on #8345): the
    switch is allowed and owes an explicit backfill, landed in PR #28128 (`a3d24c99`). The operator runs
    `os migrate record-currency-codes --object <object> --field <amount> --code <ISO 4217>`, which writes the given
    code into every row that holds an amount beside a blank code (dry run by default, `--apply` writes; the code is
    never derived, D8 rule 4), and the metadata save that makes the switch answers the existing 409
    `destructive_change` with the finding `currency_mode_to_record`, lifted by the existing `force`. The finding reads
    no row and fires only where a previous version exists, so a package registered at boot is not refused. The ruling
    left open how a cloud-managed tenant without a CLI reaches the backfill; open beside it: the run walks every
    organization under the unscoped system context and writes the one `--code` into each one's codeless rows (no
    organization-scope flag, no per-organization count), so on a multi-organization deployment, where `dynamic`
    amounts displayed in each organization's own `localization.currency`, that code can be wrong for some of them
    (PR #28128's review should-fix S1, escalated to the epic PM).
    *Note (2026-11-06):* ruled, letter C, A now and B as its own card
    ([`6670707546`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6670707546) on #8345,
    2026-11-05). A landed in PR #30737 (`e2bcd5c1`, card #30674): the backfill runs one organization at a time.
    `backfillRecordCurrencyCodes` takes `organizationId`, under which the walk and every `engine.update` run as
    `{ isSystem: true, tenantId }` and filter on the row's own `organization_id`, and the report counts per
    organization; with no organization given the rows are walked once read-only, and more than one organization among
    them is refused `VALIDATION_ERROR` / 400 (`field: 'organizationId'`) before any write, the refusal listing each
    organization's codeless row count; `allOrganizations` is the explicit way to write the one code into every
    organization's rows, and the option pair, a blank organization and an organization on an object that stores none
    are refused before any row is read
    (`packages/objectql/src/record-currency-backfill.ts#backfillRecordCurrencyCodes`, `#resolveScope`, `#organizationsRefusal`, `#walkCodelessRows`).
    The CLI exposes both as `os migrate record-currency-codes --org <id>` and `--all-organizations`, an exclusive
    pair, and prints the refusal's counts with both flags as the remedy
    (`packages/cli/src/commands/migrate/record-currency-codes.ts#MigrateRecordCurrencyCodes`);
    `os migrate recompute-home-amounts --org <id>` takes the same shape and is never refused without it (ruling
    item 3; `packages/objectql/src/home-amount-recompute.ts#recomputeHomeAmounts`). No organization's
    `localization.currency` is read by the backfill, in its refusal or anywhere in its run (D8 rule 4). B is a tenant-admin door,
    card #30675: a REST twin of the command shaped on `POST /meta/_migrate-stored`, calling the same engine function,
    always scoped to the caller's organization, preview unless `apply: true`, behind the maintenance-door switch. Not
    chosen: A alone, since a cloud-managed tenant still reads a remedy it cannot run; B alone, since a self-hosted
    multi-organization CLI still writes one code everywhere; D, operations running it for good, contrary to the
    `_migrate-stored` rationale and ADR-0134 D2; deriving the code from `localization.currency`, which D8 rule 4
    forbids and which a `dynamic` tenant currency, having no history, could not answer. **Interim, not the answer:**
    until #30675 lands, a cloud-managed tenant's backfill is run by platform operations on request, with `--org`. This
    item stays open on its B half until that card lands.
    *Note (2026-11-09):* the B half has landed. #30675 closed as completed with PR #30809 (`0cba0ce2`), and
    `POST /api/v1/meta/_migrate-record-currency-codes` is on `main`
    (`packages/rest/src/meta-record-currency-backfill-route.ts`): scoped to the caller's current organization, a
    preview unless `apply: true`, behind the `metadata.endpoints.maintenance` switch. The interim above has ended, and
    the item is settled.
14. **Edges of a child that follows its parent's currency** (#31911, #31910; opened 2026-11-09 by the amendment of
    D2 and D6). Ruling A and the lock under D2 do not decide three edges:
    - **A child row that moves to another parent** whose code differs. The lock binds the parent's code field, not
      the child's `master_detail` value. The lean, not adopted here: such a move changes the child's currency the way
      a write of its own code field changes a sibling-code amount's currency today, and the write projects again.

      *Note (2026-11-11):* adopted. The maintainer ruled A on #31911, recorded in
      [`6768756192`](https://github.com/objectstack-ai/objectstack/issues/31911#issuecomment-6768756192), choosing
      「A Re-project (Recommended)」: a child row moved to a parent whose code differs re-projects its home amount from
      the new parent's code. PR #32216 (`193491823`) implements it. On an update, the `master_detail` field is the input
      that moves a following amount's currency
      (`packages/objectql/src/validation/record-currency-code.ts#recordCurrencyInputOf`), so a write that re-parents
      the row is judged by the blank-code guard and projected again from the new parent's code
      (`packages/objectql/src/home-amount-projection.ts#homeAmountsTouched`). The lean above is now the rule. The
      other two edges below stay open.

      *Note (2026-11-11):* the parent read is stricter than the reference check. Before any currency verdict, a
      following amount's parent is read first through the writer's read door, then elevated within the organization
      (`packages/objectql/src/engine-references-and-master-detail.ts`, `parentRows`;
      `packages/objectql/src/validation/record-currency-code.ts#followParentCurrencyCodes`). That read also covers two
      values the reference check exempts
      (`packages/objectql/src/engine-referential-integrity.ts#assertReferencesResolve`): (a) on an update that
      touches only the amount or its document date, the parent the row already holds; (b) a parent id that a service
      verb vouches for (`isVouchedReference`). Both fail closed. A parent the writer's read door does not return is
      answered `reference_not_found` on the `master_detail` field, and a parent that a system writer's elevated read
      does not find is answered `ERR_CURRENCY_CODE_REQUIRED`. Neither answer states a currency. The review of record
      accepted this as the conservative reading of its finding F1 (nit F6 in
      [`6775262964`](https://github.com/objectstack-ai/objectstack/issues/32216#issuecomment-6775262964) on PR
      #32216), and the carry to this record names it the conservative reading of D2 and D5
      ([`6775317822`](https://github.com/objectstack-ai/objectstack/issues/31957#issuecomment-6775317822)).
    - **Grouping that makes a raw aggregate single-currency.** Does an ObjectQL aggregate, or a dataset or cube
      measure, over such a child amount that groups by the parent path (the code field reached through the
      `master_detail`) count as grouped by its code field (D6's first bullet)? That half is #31911's reading of D6.
      Grouping by the `master_detail` field itself would widen D6 past ruling A, so that half takes a maintainer
      ruling.

      *Note (2026-11-11):* the parent-path half has its reading. PR #32216 (`193491823`) refuses a raw ObjectQL
      aggregate (`sum`, `avg`, `min` or `max`; `count` and `count_distinct` pass) over such a child amount whatever it
      groups by: grouping by the parent path does not count as grouping by the code field
      (`packages/objectql/src/record-currency-aggregate-door.ts`, module header), since the engine reads the dotted
      key as a column of the child and measured USD 100 and EUR 100 under two parents summed to 200 in one null
      group. The `master_detail` half still takes a maintainer ruling, so this edge stays open.
    - **The code backfill** (item 13) for an amount whose code lives on the parent. The command writes a code into the
      amount's own object today.

## Verification notes

Each reading below was taken at `cdec7473`. To re-check one, run its command on a newer `origin/main`. The comment
says what the command printed at `cdec7473`.

```bash
git grep -n "Neither mode is a per-record choice" -- packages/spec/src/data/field.zod.ts      # 1 line
git grep -n "default('CNY')" -- packages/spec/src/data/field.zod.ts                           # 1 line; #27157 landed 2026-10-28 in PR #27218 (0cd578f7), after which the one match is a docblock line recording the old default
git grep -n "export const CurrencyValueSchema" -- packages/spec/src/data/field.zod.ts         # 1 line, until #27182
git grep -n "may be handed a res" -- packages/formula/src/stdlib.ts                            # 1 line
git grep -n -i -E "exchange.?rate|fx_rate|currency_conversion|convertCurrency" -- packages/ ':!*.test.ts'   # 0 lines
git grep -n "valueDomain: 'iso_4217_currency'" -- packages/services/service-settings/src/manifests/localization.manifest.ts   # 1 line
```

## References

- Ruling: [#27119 `6465431966`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6465431966).
- Design record: [#27119 `6464438764`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6464438764).
- Workload rows and parameters: [#27119 `6464936321`](https://github.com/objectstack-ai/objectstack/issues/27119#issuecomment-6464936321).
- Measurement round and shape verdict: [#8345 `6041378776`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6041378776),
  [#8345 `6041482631`](https://github.com/objectstack-ai/objectstack/issues/8345#issuecomment-6041482631).
- Epic and children: [#8345](https://github.com/objectstack-ai/objectstack/issues/8345). The cards executing
  #27119 Q2 X outside the epic: #27156, #27157 (also a member of R1), #27158, #26939.
