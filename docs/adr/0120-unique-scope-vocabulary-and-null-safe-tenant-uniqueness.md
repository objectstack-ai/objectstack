# ADR-0120: Uniqueness scope is an explicit vocabulary — declared-index organization scoping and NULL-safe per-organization uniqueness

**Status**: Accepted (2026-08-04, maintainer decision on #4986 / #5030; proposed same day) — implementation not started; the 17.x wave (D7) is the first work package, the protocol-18 items (D2 conversion, bare-`true` rejection) are deliberately deferred to the 18 train · **Amended** (2026-11-01, extending ruling record [`5934879010`](https://github.com/objectstack-ai/objectstack/issues/21185#issuecomment-5934879010) rule 2, maintainer 「同意」) — S10's no-oracle promise is scoped to `'organization'` uniqueness; the record `id` is the one deployment-global key, and a create that collides on it is a recorded, accepted existence signal; see the note under the business-requirement matrix · **Amended** (2026-12-27, [#44085](https://github.com/objectstack-ai/objectstack/issues/44085)): D1 gains a third scope, `'company'`, one holder per company by the company the record itself names. Ruled: only the same company is compared (record [`8057218844`](https://github.com/objectstack-ai/objectstack/issues/44085#issuecomment-8057218844)). The word and the rest are proposed in the note under D1, which also says what this reverses
**Deciders**: ObjectStack Protocol Architects (maintainer decision requested on #4986)
**Amends**: the #3696 decision *"a declared index is materialized verbatim — no tenant column is injected"* as recorded in `packages/spec/src/data/object.zod.ts` (`IndexSchema`), `content/docs/data-modeling/indexing.mdx` §*Two ways to say "unique"*, `content/docs/references/data/object.mdx`, the `syncDeclaredIndexes` doc block in `packages/drivers/driver-sql/src/sql-driver.ts`, and lint R10 `unique/double-declaration` (`packages/lint/src/data-model-rules.ts`). Per Prime Directive #13 this reversal is itself a decision and is recorded here — **the verbatim contract is not abolished; it becomes the `'global'` arm of an explicit vocabulary, and every stored declaration keeps its exact current physical shape.**
**Builds on**: [ADR-0087](./0087-metadata-protocol-upgrade-contract.md) (D2 conversion layer — this ADR adds one entry), [ADR-0078](./0078-no-silently-inert-metadata.md) (no declarable-but-inert keys — `unique: 'global'` on a declared index is today documented as "changes nothing"; this ADR makes it load-bearing), [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove — #5030 is a declared-but-unenforced unique constraint), [ADR-0048](./0048-cross-package-metadata-collision.md) (the `COALESCE(col, '')` canonical index key part this ADR reuses), [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) (tenancy posture), [ADR-0113](./0113-required-write-contract-vs-column-constraint.md) (precedent: two look-alike spellings split into explicit, separately-owned contracts)
**Consumers**: `@objectstack/spec` (`IndexSchema`, `UniqueScopeSchema`, conversion registry), `@objectstack/lint` (R10 + one new rule), `driver-sql` (`uniqueIndexesFromFields`, `normalizeDeclaredIndex`, schema-drift both sides, migration planner), `@objectstack/cli` (`os migrate plan` duplicate pre-flight), docs, and every AI metadata author reading the generated JSON Schema
**Surfaced by**: [#4986](https://github.com/objectstack-ai/objectstack/issues/4986) (same intent, two spellings, two semantics — dev stop-work report and PM retraction in the issue thread), [#5030](https://github.com/objectstack-ai/objectstack/issues/5030) (tenant-composite UNIQUE is void on NULL tenant rows — measured, not inferred), [#4698](https://github.com/objectstack-ai/objectstack/issues/4698) (origin instance 2), [#3696](https://github.com/objectstack-ai/objectstack/issues/3696) (the decision being amended), [#4884](https://github.com/objectstack-ai/objectstack/issues/4884) (COALESCE key-part parsing infrastructure this ADR reuses)

---

## TL;DR

Uniqueness on this platform materializes in exactly two physical shapes — the verbatim
column list ("one holder across the whole installation") and the organization composite
("one holder per organization") — and the vocabulary names exactly those two
boundaries. (A third, posture-resolved boundary word was designed and **rejected** —
maintainer ruling: too easy for AI authors to confuse; the rare scenario it served is
handled at the deployment seam instead. See Alternatives and §Posture portability.)
But the authoring surface expresses the choice through
*position*: field-level `unique: true` means per-organization, a declared index means
installation-wide. An author who does not know the convention writes a declared
`{ fields: ['name'], unique: true }` on an organization-scoped object, intends
per-organization, silently gets installation-wide, and no gate says a word (#4986). One
layer down, the per-organization meaning itself is broken where the organization column
is NULL: SQL UNIQUE is NULL-distinct, so on single-org stacks — where the
kernel-injected `organization_id` exists and is always NULL — **every field-level
`unique: true` enforces nothing at all** (#5030, measured).

This ADR replaces position-encoded intent with an **explicit scope vocabulary**, and makes
the per-organization meaning **NULL-safe**:

| # | Decision | One line |
|---|---|---|
| D1 | Scope is said, not inferred | `unique: 'global' \| 'organization'` on **both** spellings; bare `true` on a *declared index* is deprecated (17.x warn → protocol 18 reject) |
| D2 | Stored metadata converts losslessly | ADR-0087 D2 entry rewrites declared-index `unique: true → 'global'` — byte-identical physical shape, **zero drift** |
| D3 | Per-organization unique survives NULL | organization key part materializes as `COALESCE(organization_id, '__global__')` — fixes #5030 for field-level and new `'organization'` indexes alike; ships in 17.x |
| D4 | Tightening migrates through ceremony | `recreate_index` drift + duplicate pre-flight, routed **per index class** — declared/differ-visible through `os migrate plan`, runtime-managed/differ-excluded through `os migrate duplicates` (2026-08-22 amendment); auto-apply only on a clean probe |
| D5 | Authoring gates carry the contract | new lint rule for unscoped declared uniques (authoring-time checkable, no tenancy guessing); R10 rewritten in the new vocabulary |
| D6 | Written surfaces tell one truth | the five #3696 surfaces, the pin tests, and the false single-tenant claim in `UniqueScopeSchema` are updated in the same wave |
| D7 | Staged over 17.x → 18 | additive in 17.x, rejection + conversion at protocol 18 |
| D8 | Freeze until accepted | no unilateral driver-sql semantic change before this ADR is accepted (standing PM order on #4986) |

Governing principles. From ADR-0113: **when one spelling carries two meanings, do not
pick a winner — split the vocabulary and make the author state intent.** From
ADR-0049/0078: a unique constraint that validates clean but enforces nothing is the worst
of the four outcomes; every scenario below must end in either a real constraint or a loud
rejection, never a silent no-op. And a third, stated by the maintainer on #4986 and
binding on every decision here: **app metadata is posture-portable.** The same app
package must run unmodified under every tenancy posture — `single | group | isolated`
(ADR-0105 D1) — and under database-per-customer deployment (an environment-level
choice invisible to metadata); the author states the *business boundary* of a
constraint (per-organization vs installation-wide) — never the posture,
which the author cannot know. See §Posture portability below.

## Context

### The two-spelling collision (#4986)

Field-level `unique: true` on a tenant-scoped object materializes as a composite
`(organization_id, field)` — unique *within* the tenant (#3696). A declared
`indexes: [{ fields, unique: true }]` materializes over exactly the listed columns —
platform-wide. Both are deliberate, and the #3696 rationale for the verbatim arm is
sound: many declared indexes are legitimately platform-wide (a DNS hostname, a reserved
slug, an external provider id, every engine dedup key), and the author already spelled
the columns out.

What #4986's investigation established (stop-work report, verified by the PM and again
by this ADR's author against `main`):

- The verbatim behavior is **contract, not accident** — written on five surfaces and
  pinned by `sql-driver-unique-tenancy.test.ts` (*"leaves declared object-level indexes
  exactly as authored"*).
- The originally-ruled fix — inject the tenant column in `normalizeDeclaredIndex` —
  would have silently rewritten **nine engine-owned idempotency/dedup keys**
  (`sys_job.name`, `sys_notification.dedup_key`, `http_delivery (source, dedup_key)`,
  `sys_presence.session_id`, `sys_email_template (name, locale)`,
  `notification_delivery` / `_receipt` / `_subscription` / `_preference`) into
  composites that, on the NULL tenant rows sudo writers produce, **enforce nothing**
  (see #5030 below) — converting real platform-wide constraints into no constraints,
  with dev `autoMigrate: 'safe'` applying the downgrade at boot.
- Yet the authoring hazard is real: nothing warns the author whose declared unique was
  *meant* per-tenant. The existing lint (R10) fires only when both spellings appear on
  the same column, and authoring-time tenancy inference is impossible by design —
  `organization_id` is kernel-injected at registration, not authored
  (`data-model-rules.ts` says so in its own comment).

So the defect is not in either semantics; it is that **intent is encoded by position**,
and one of the two positions reads as the other's synonym.

### The NULL hole (#5030)

`applySystemFields` supplies `organization_id` unconditionally (only
`managedBy: 'better-auth'` objects are exempt); the multi-tenant switch governs only
whether the column is *indexed*, not whether it exists. On a single-tenant stack the
column therefore exists and is NULL on every row. `computeTenantField` still reports it
as the tenant field, `uniqueIndexesFromFields` still builds `(organization_id, field)`,
and SQL's NULL-distinct semantics make `(NULL, 'dup@example.com')` insertable any number
of times. Measured outcome: **on single-tenant deployments, every field-level
`unique: true` is a silent no-op.** The same hole applies to platform-global rows
(tenant column NULL) on multi-tenant stacks, and to the hand-written legacy composites
(`sys_team ['name','organization_id']`, `sys_business_unit ['code','organization_id']`,
`sys_member ['organization_id','user_id']`) on any row where the tenant column is NULL.

The `UniqueScopeSchema` doc block's exemption — *"the tenant column is constant, so the
composite index degenerates to the single-column one"* — is false when the constant is
NULL: it degenerates to **no constraint**. This is exactly the ADR-0049/0078 class:
declared, documented, validated clean, unenforced.

### Why these two issues are one ADR

Any scope vocabulary whose `'organization'` arm materializes as a NULL-distinct composite
would ship a per-organization option that silently enforces nothing on single-org stacks —
the new vocabulary would be *born* violating ADR-0078. Conversely, fixing #5030 without
the vocabulary leaves the #4986 trap armed. D1/D2 and D3 are therefore one decision
set: **the vocabulary and its enforcement land together.**

### Terminology: why the authorable words avoid "tenant"

"Tenant" is overloaded on this platform, in ways that collide exactly for the
portable-app author this ADR serves:

- **Row-level organization scoping** — the `organization_id` column, RLS, shared
  tables (ADR-0093/0095/0105). Postures: `single | group | isolated` (ADR-0105 D1).
- **Database-per-customer** — each customer's environment carries its own database.
  Explicitly an environment/deployment choice with **no object-level config**
  (`tenancy.strategy` was retired saying exactly this); invisible to metadata.

An authorable `'tenant'` would read differently under each sense. The vocabulary
therefore uses the product's own noun: **`'organization'`** (the boundary is the
organizations feature, whatever the physical topology), plus **`'global'`** for the
whole installation. Rules: the abbreviation `'org'` is
not accepted (the platform spells it out — `organization_id`); `'tenant'` is not
accepted as an alias (PD #12 — one contract, no dialects; the schema's rejection
message for it names `'organization'`). Prose in this ADR says *per-organization* for
the business boundary; "tenant column" / `tenantField` survive only as the historical
physical names inside driver internals, which are not authorable surface and are not
renamed here.

## Business-requirement matrix

The full inventory of uniqueness needs this platform must express, with the spelling and
the materialized truth before and after this ADR. "Void" means the index exists but
constrains nothing on the rows named. (Requested scope for this ADR: cover *all* known
business situations in one pass — this table is that pass; a scenario missing here is a
review gap to be raised on the PR.)

| # | Business need (example) | Spelling today | Enforced today | Spelling after | Enforced after |
|---|---|---|---|---|---|
| S1 | Per-tenant unique field — contact email unique per org | field `unique: true` | MT rows: yes · **single-tenant / NULL-org rows: void (#5030)** | unchanged (`true` stays valid; `'organization'` accepted as explicit synonym) | **always** (D3) |
| S2 | Platform-wide unique field — `stripe_customer_id`, DNS hostname, device identity | field `unique: 'global'` | yes | unchanged | yes |
| S3 | Per-tenant **composite** — case `code` unique per `(org, department)` | declared `['organization_id','department','code']` (author must know to add the org column) | non-NULL rows: yes · NULL-org rows: void | declared `{ fields: ['department','code'], unique: 'organization' }` | **always** (D3); legacy spelling S6 |
| S4 | Platform-wide composite — dedup key `(source, dedup_key)` on `http_delivery` | declared `unique: true` (verbatim) | yes — including NULL-org rows | auto-converted to `'global'` (D2), byte-identical | yes, unchanged |
| S5 | Engine idempotency keys written by sudo (org NULL) — `sys_job.name`, `sys_notification.dedup_key`, + 7 more (#4986 inventory) | declared `unique: true` | yes — these depend on verbatim single/multi-column shape | `'global'` via D2, **zero drift** | yes, unchanged |
| S6 | Legacy hand-written tenant composite — `sys_team ['name','organization_id']` | declared `unique: true`, org column listed | non-NULL rows: yes · NULL-org rows (single-tenant stacks): **void** | converts to `'global'` (D2, zero forced drift); advisory lint suggests the `'organization'` respelling (D5c) | unchanged until the author opts into `'organization'`; then always (via D4 ceremony) |
| S7 | Single-org deployment (incl. each db-per-customer database), any per-organization unique | any organization-scoped spelling | **all void** (#5030 headline) | same spellings | **all real** — NULL bucket constrained (D3) |
| S8 | Mixed population — platform template rows (org NULL) + per-org override rows in one object | field `unique: true` | per-org rows: yes · template rows: unconstrained **among themselves** | unchanged | NULL rows form one platform bucket, unique among themselves (D3) — matches the "NULL = the platform tenant" reading the write path already uses (`GLOBAL_TENANT`) |
| S9 | Autonumber + uniqueness — per-organization sequences (`PROD-00001` per org) | declared composite with org column (docs warn against global) | as S3/S6 | `'organization'` scope pairs with the per-organization sequence by construction | always; optional follow-up lint: `'global'` unique over an autonumber field is flagged |
| S10 | Cross-tenant existence-oracle avoidance (#3696 security rationale) | field `true` only | leaks via S3/S6 NULL-void edge? No — leak was global-index rejections; fixed for fields | `'organization'` extends the no-oracle property to declared composites | a tenant's insert can no longer be rejected by (or reveal) another tenant's values on any `'organization'` index — not the record `id`, which is deployment-global (2026-11-01 amendment below) |
| S11 | Tenancy-less objects — `tenancy` disabled or `managedBy: 'better-auth'` (no tenant column) | all spellings | single-column / listed columns | unchanged; `'organization'` degrades to listed columns alone, exactly as field-level `true` already does | unchanged |
| S12 | Non-unique indexes (`unique: false` / omitted), `partial`, index `type` | verbatim | n/a | untouched — this ADR governs *unique scope* only; `'organization'` composes with `partial` (both key-part forms already parse, #4884) | n/a |
| S13 | **Posture-portable app package** — one metadata app, deployed under `single`, `group`, and `isolated` postures (and db-per-customer environments) | field `true` (void on single-org, #5030) or hand-written org composite (author must know the convention *and* the posture trap) | varies by posture; `single`: **void** | `'organization'` for per-org rules — states the business boundary, not the posture | **correct under every posture** — per-org under `group`/`isolated`, deployment-wide under `single` (§Posture portability) |
| S14 | **Company-wide rule in a portable app** — material code / chart of accounts unique across the whole customer company (集团) | inexpressible portably: verbatim is right under `group` but crosses customers under `isolated`; org composite is right under `isolated` but per-subsidiary under `group` | whichever the author guessed — wrong under the other posture | `'global'` (right for the `single`/`group` family the scenario lives in); under `isolated` the deployment seam surfaces it as an explicit decision — confirm or rewrite to `'organization'` (AI-authored install adjustment, §Posture portability) | `single`/`group`: company-wide ✓ · `isolated`: never lands silently — decided at install, not guessed at authoring |

Two properties of this table are the ADR's acceptance criteria:

1. **No cell says "void" in the After columns.** Every declared intent is either enforced
   or loudly rejected (ADR-0049/0078).
2. **Every Before→After transition in S4/S5/S6 is byte-identical on disk** unless the
   author edits metadata (S6 opt-in) — the conversion is semantic bookkeeping, not a
   migration.

> **Amendment (2026-12-27, [#44085](https://github.com/objectstack-ai/objectstack/issues/44085), proposed with the
> note of this date under D1).** The matrix gains a row. **S15**: a number that each company's own system issues,
> such as an ERP invoice number, in an organization with several companies. Spelling today: none. Field `true`
> refuses the second company's number, and an index the app declares over the company column checks nothing for a
> record without a company. Spelling after: `unique: 'company'`. Enforced after: always, and records without a
> company form one group. Both properties above hold with it. No cell says "void": where the scope cannot be built, it
> is refused or reported as a constraint that is not enforced (the note under D1 names the cases). S4, S5 and S6 stay
> byte-identical: no stored declaration changes meaning.

> **Amendment (2026-11-01, extending ruling record [`5934879010`](https://github.com/objectstack-ai/objectstack/issues/21185#issuecomment-5934879010) rule 2) — S10's no-oracle promise covers `'organization'` uniqueness only. The record `id` is the one deployment-global key, and a create that collides on it is a recorded, accepted existence signal: one refusal, the same for every visibility of the row that holds the id.**
>
> S10 promises that a tenant's insert is no longer rejected by, and no longer reveals, another
> tenant's values on an `'organization'` index (and on field-level `unique: true`, its
> synonym). It does not reach the primary key, and it cannot: `id` is not a scoped `unique`
> declaration, it is the row's address — one id space per object across the whole deployment,
> under every posture. A create that names an `id` already held collides on a key that is
> global by construction, the same oracle §*Posture portability* records for a `'global'`
> unique. The facts recorded:
>
> - **Every create door accepts a caller-supplied `id`, and a fresh one lands as given:**
>   `POST /data/:object`, `POST /data/:object/batch` with `operation: 'create'`, `createMany`,
>   the cross-object `POST /batch`, import in `insert` mode and in `upsert` mode (an upsert
>   whose match, run as the caller, finds no row creates), and clone's `overrides.id`; and
>   `POST /data/:object/batch` with `operation: 'upsert'` for a row naming an `id` the caller
>   cannot read or an `id` that names no row (added by the dated note at the end of this
>   amendment).
> - **A create that collides on `id` answers `409 UNIQUE_VIOLATION` and writes nothing**, on a
>   store that enforces the primary key — the SQL-family drivers do (`driver-sql`, and
>   `driver-sqlite-wasm` and `driver-turso`, which extend it); `driver-memory`, the
>   development and test driver, not a production store, declares no primary key, so a
>   duplicate `id` lands there (its docblock in
>   `memory-driver.ts`). On a per-row door the row's own
>   error carries the same code. The answer names no organization and no owner.
>   > **Note (2027-01-01, topic [#47610](https://github.com/objectstack-ai/objectstack/issues/47610)).** What this record says of `driver-memory` and of MongoDB
>   > is history from 19.2 on, which ships without either driver (maintainer's decision of 2027-01-01).
> - **The answer is identical whether the row holding the id is visible to the caller, hidden
>   from the caller inside the caller's own organization (row-level security, the org-wide
>   default), or held by another organization.** The holder never shapes the refusal.
> - **What leaves is one fact — "this id exists in the deployment" — and it is bounded by the
>   unguessability of ids, not by the refusal's shape.** The SQL driver mints a 16-character
>   nanoid (96 bits) and the importer a UUID, so the signal needs an id the caller already
>   holds; ids do travel (URLs, exports, share links, notifications, webhook payloads). No
>   refusal shape can bound it, because an id nobody holds answers `201`.
>
> **Ruled.** Ruling record `5934879010` (2026-10-01, rule 2, on the upsert door) answers an
> upsert whose conflict lands on another organization's row with the `UNIQUE_VIOLATION` that
> `create()` answers for the same collision — "ADR-0120 records that oracle as the accepted
> cost of a 'global' key" — and binds "⛔ No new code, and ⛔ no message, field or detail that
> says the row belongs to another organization". On 2026-11-01 the maintainer extended that
> rule (「同意」 to the analysis and option table below, given in the PM seat's session; this
> note is its record) from upsert to **every create door** listed above, and to the
> **same-organization half**: a row hidden in the caller's own organization answers like a
> visible one. Ruling record
> [`5985885287`](https://github.com/objectstack-ai/objectstack/issues/21771#issuecomment-5985885287)
> (a by-id update or delete answers a row the caller cannot read exactly as a nonexistent id)
> is untouched: a create naming a held id has no "nonexistent" answer to give, because the key
> it names is taken.
>
> Options considered and rejected:
>
> - **a — refuse a caller-supplied `id` from a non-system caller (`400`), b — strip it
>   silently** (reported in `droppedFields`): both break id-preserving import round-trips and
>   every client keyed by the ids it was handed, and the importer's own pre-minted ids would
>   need an exemption that re-opens the same door.
> - **c — allow it only by capability** (Modify All, or a new "preserve record id"
>   permission): leaves the cross-organization half open to every holder and adds a permanent
>   permission key.
> - **d — per-organization primary keys:** every driver's key and every by-id address
>   changes — a migration of the whole data layer to close one fact.
> - **e — answer a hidden-row collision as an authorization refusal:** cannot close it; an id
>   nobody holds answers `201`, so any refusal stays distinguishable from a fresh id.
>
> Peer platforms carry the same shape: Microsoft Dataverse and ServiceNow both accept a
> caller-supplied record id on create and refuse a duplicate.
>
> **What this binds.** ⛔ No create door answers a collision on `id` differently by the
> visibility of the row that holds it, and ⛔ none adds a message, field or detail naming the
> holder's organization or owner. Closing the signal is a new decision — a superseding ADR or
> a further amendment here — and the bar it must clear is the one a–e failed: import
> round-trips keep working without an exemption that re-opens the door. Callers read the
> contract in
> [`http-protocol.mdx` §*Create Record*](../../content/docs/protocol/kernel/http-protocol.mdx);
> it is pinned at the HTTP door, on `POST /data/:object`, batch create and the cross-object
> `POST /batch`, by
> [`create-caller-id-collision.dogfood.test.ts`](../../packages/qa/dogfood/test/create-caller-id-collision.dogfood.test.ts)
> (same organization, the stock showcase) and
> [`create-caller-id-collision-walled.dogfood.test.ts`](../../packages/qa/dogfood/test/create-caller-id-collision-walled.dogfood.test.ts)
> (another organization, `isolated` and `group`).
>
> **Amendment (2026-11-01, ruling record
> [`5985885287`](https://github.com/objectstack-ai/objectstack/issues/21771#issuecomment-5985885287)
> applied to the per-object batch `upsert` by commit `7b62f0a77`) — `POST /data/:object/batch`
> with `operation: 'upsert'` is a create door for a row naming an `id` the caller cannot read,
> and joins the list above.**
>
> The by-id upsert matches on the row's `id`, read as the caller — the object-level read
> admission, then the caller's own read of that id, under the context its write runs with. A
> row the caller can read is matched and takes the update arm, where the engine still judges
> the write. A row the caller cannot read is, on the write doors, a row that does not exist
> (ruling record `5985885287`), so it takes the create arm: the same insert and the same row
> answer as `operation: 'create'` naming that `id`. Every fact above holds for that arm, which no
> readable row enters, and two are particular to it:
>
> - **A held `id` the caller cannot read meets the collision, never a match.** Import `upsert`
>   matches on the mapping's declared key fields; this door's match key is the `id` itself, so
>   the only answer a held-but-unreadable `id` can get here is the create's: `409
>   UNIQUE_VIOLATION` on a store that enforces the primary key, the same row error a batch
>   create naming that `id` carries, identical whether the row is hidden inside the caller's
>   organization or held by another one. A caller without the create grant gets the create's
>   refusal instead, the same for a held `id` and for one that names no row.
> - **On `driver-memory` the create arm lands a second row with that `id`**, as every create
>   door does there; when that driver runs with persistence (its opt-in `persistence` option,
>   a custom adapter included), the duplicate is also written to that development store.
>   Accepted as the same residual: the development and test driver declares no primary key.
>
> Pinned at the HTTP door, atomic and not, by
> [`upsert-by-id-caller-read.dogfood.test.ts`](../../packages/qa/dogfood/test/upsert-by-id-caller-read.dogfood.test.ts)
> (the stock showcase, and a walled two-organization boot), and at the protocol seam by
> [`protocol.upsert-existence.test.ts`](../../packages/metadata-protocol/src/protocol.upsert-existence.test.ts).

## Posture portability: one app package, every tenancy posture

The constraint that shapes the vocabulary (maintainer requirement, #4986): a metadata
app is authored **once** and must run unmodified under every tenancy posture —
`single | group | isolated` (ADR-0105 D1) — and under database-per-customer
deployment, which is an environment-level choice invisible to metadata (inside each
such database the app simply runs whichever posture that environment configures). The
author can decide the *business rule* — which boundary a value is unique within —
because that question has a posture-independent phrasing. The author cannot decide,
and must never be asked to encode, the posture the app will be deployed into.

Both words are posture-invariant *physically* — the same declaration materializes the
same way everywhere:

| Declaration | `single` | `group` (集团 — one corporate family, many orgs, one DB) | `isolated` (租户隔离 — orgs are separate customers) |
|:---|:---|:---|:---|
| `'organization'` | one D3 bucket → deployment-wide | unique within each subsidiary/plant org | unique within each customer org |
| `'global'` — the whole installation, unconditionally | = installation | = the group (the whole corporate family) | **crosses customers** — correct only for infra/dedup keys and genuinely platform-wide reservations (hostnames, external ids); an app business rule almost never means this |

The residual, and its deliberate special handling:

- **"Unique across the whole company" is posture-VARIANT** (S14): under `group` it
  means the installation; under `isolated` it means one organization. A third,
  posture-resolved word (`'company'`) was designed for it and **rejected** —
  maintainer ruling: it is the one word that cannot be used without first
  understanding the posture spectrum, exactly the cognitive load an AI-authored
  vocabulary must not carry, and the scenario (an ISV app with company-wide keys
  shipping across both posture families) is rare (Alternatives #6). Instead: the
  author writes `'global'` — correct for the `single`/`group` family the scenario
  lives in — and the `isolated` deployment seam catches the mismatch below.
- **`'global'` is physically posture-invariant but not *safety*-invariant**: under
  `isolated`, a `'global'` unique on an app business object is almost always meant
  company-wide, not cross-customer — deployed there it both over-constrains and
  becomes a cross-customer existence oracle (S10). Decided (2026-08-04): this is a
  **hard install-time gate**, not an advisory — installing an app that carries
  `'global'` uniques on non-`sys` objects into an `isolated` environment stops and
  lists each index; the installer (typically an AI agent) either confirms it as
  genuinely platform-wide or rewrites it to `'organization'`, and the confirmation
  is recorded in the install manifest (ADR-0104 attestation style) so it is never
  re-asked. `os doctor` / `os migrate plan` keep the same check as an advisory for
  the two cases the gate cannot reach — installs that predate it, and environments
  whose posture changed after install. Never a boot warning (#4884 discipline). The
  benign mirror direction — `'organization'` under `group` constraining
  per-subsidiary rather than group-wide — is under-constraint within one company,
  carries no leak, and is left to the app's install notes.

**Posture transitions are rare, and deliberately not automated** (maintainer ruling,
#4986). A deployment's posture is chosen at setup and effectively never changes; when
it does (an acquisition merges `isolated` customers into a `group`; a `single`
customer enables `group`), that is a planned re-platforming event, not something the
runtime should handle behind anyone's back. With the two-word vocabulary this is now
trivially cheap: **no index shape reads the posture, so a posture change has zero
automatic schema consequences.** What changes is the advisory picture — `'global'`
uniques on app objects become decision points under `isolated` (above), and any scope
rewrites the new posture calls for surface as ordinary D4 drift (`recreate_index`
gated by the duplicate pre-flight, e.g. two merging companies holding the same
material code). Executing the move is an explicit migration task, and per ADR-0087's
operating assumption the migrator is an AI agent: it reads the `os doctor` /
`os migrate plan` output, writes the upgrade script, and applies it deliberately.

Corollary for acceptance: the conformance suite boots the **same fixture app** under
all three postures and asserts each S-row's enforcement in each — posture portability
is tested, not assumed. Transitions get exactly one smoke assertion: a posture flip
by itself emits zero drift ops, and the `isolated`-posture advisory lists a seeded
`'global'` business unique — the listing an AI-authored deployment adjustment starts
from. No transition matrix beyond that.

## Decisions

### D1 — Scope is an explicit vocabulary on both spellings

`UniqueScopeSchema` becomes `boolean | 'global' | 'organization'`, shared by
field-level `unique` and `IndexSchema.unique`:

- **Field-level**: `true` keeps meaning organization-scoped (unchanged since #3696 —
  it is documented, unambiguous, and ubiquitous; churning every schema for symmetry
  would be cost without safety). `'organization'` is accepted as its explicit synonym;
  `'global'` unchanged. Non-normative guidance (decided 2026-08-04): official
  examples, scaffolding, and generators emit `'organization'` rather than `true` in
  new code — the explicit spelling becomes the standard organically, and bare `true`
  stays valid indefinitely.
- **Declared index**: `'global'` = today's verbatim semantics — materialized over
  exactly the listed columns. `'organization'` = the driver prepends the tenant key part
  (D3 form) to the listed columns at registration, where tenancy is known — same shape
  family as field-level composites. On an object with no tenant column, `'organization'`
  degrades to the listed columns alone, mirroring field-level behavior (S11).
- **Deliberately no third word.** A posture-resolved `'company'` boundary ("unique
  within the customer-company that installed the app") was designed and **rejected**
  by maintainer ruling: it would be the one word in the vocabulary that cannot be
  used without first understanding the posture spectrum — exactly the cognitive load
  an AI-authored surface must not carry — for a scenario (S14) that is rare. The
  scenario is handled at the deployment seam instead (§Posture portability;
  Alternatives #6 records the full design).

  Both words name business boundaries, never postures — the same declaration is
  correct under every deployment shape, which is what lets one app package serve all
  of them.

  **Bare `true` on a declared index is retired**: deprecation warning in 17.x (D5a),
  rejected at protocol 18 with a prescriptive error naming the replacements. It is the
  one spelling whose meaning was positional, and it is the trap #4986 documents; an
  explicit statement is cheap for the author and eliminates the class.

> **Amendment (2026-12-27, [#44085](https://github.com/objectstack-ai/objectstack/issues/44085)): a third scope,
> `'company'`. One holder per company, by the company the record itself names.**
>
> **Ruled.** Uniqueness "in company" compares records by their own company and does not read the writer's company:
> rule 4 of record
> [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417),
> quoted under [ADR-0117](./0117-owning-business-unit-record-stamp.md) D5. Only the same company is compared, and the
> companies above it are not: the maintainer, 2026-12-25, 「只比同一家公司」, record
> [`8057218844`](https://github.com/objectstack-ai/objectstack/issues/44085#issuecomment-8057218844).
>
> **Proposed.** Everything else in this note: the word, the group of records without a company, the key, where the
> scope may be declared, what a move or a fill does on a collision, what a refusal says, and how a declaration
> changes. Approving the pull request that carries this note approves it.
>
> **What this reverses.** D1 says "Deliberately no third word", and the TL;DR, §Posture portability and the
> Consequences speak of two words. From this note on there are three. Prime Directive #13 allows the reversal through
> the Status line, which now carries it. Alternatives #6 is not reopened. Its `'company'` took its meaning from the
> tenancy posture and stays rejected. This one reads a column of the record, so it means the same under every
> posture, and D1's "never postures" holds for all three words. One reason given for that rejection applies to any
> third word: it can be confused with `'organization'`. No gate catches that mistake. `'company'` written where
> `'organization'` was meant lets two companies hold the same value. "When to use it" below is the only defence.
>
> **The need (row S15, in the note under the matrix).** Two companies of one organization each run their own ERP, and
> each ERP issues an invoice INV-001. Both must be stored. `'organization'` refuses the second, and `'global'` is
> wider still.
>
> **What it compares.** The value of the platform's column `owning_company_id` on the record
> ([ADR-0117](./0117-owning-business-unit-record-stamp.md) D1, the notes of 2026-12-24 and 2026-12-25).
>
> **Records without a company are one group.** Two of them cannot hold the same value. One of them and a record of a
> company can. So an organization that has no companies gets exactly what `'organization'` gives, and one app package
> serves customers with and without companies. This is the one key part whose empty value does not exempt the record.
> An empty value in any other field the author listed still does, as on every unique
> (`packages/spec/src/data/unique-null-distinct-conformance.ts`).
>
> **The key.** In SQL it is `(organization_id, COALESCE(owning_company_id, '__none__'), X)`, where X is the field, or
> the listed fields of a declared index.
>
> - The company part takes D3's form because a UNIQUE treats NULLs as distinct. The raw column would check nothing
>   where there is no company, which is the hole of #5030 again. As in D3, storage stays NULL and the literal exists
>   in the key alone. No business unit may take the literal as its id: its create refuses it, as organization
>   creation refuses `'__global__'`.
> - A declared index may list `owning_company_id` itself: the index of today that S15 names does. Under `'company'`
>   that listed column is the folded company part, never a second raw one, so the group of records without a company
>   is kept. It stays where the author listed it, as a listed organization column does
>   (`packages/drivers/driver-sql/src/schema-drift.ts#normalizeDeclaredIndex`). Its position changes nothing that is
>   refused. It fixes the generated name of the index (`buildIndexName`) and the form the differ compares.
> - The organization part is the plain column
>   ([ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D1), so a record left without an
>   organization is exempt, as under `'organization'` since that decision. An object with no organization column
>   has no such part (S11).
> - ADR-0131 D13 retires the `__global__` sentinel and D3's `COALESCE`. That is the organization fold: an empty
>   organization is not a state (ADR-0131 D1), so that fold has nothing left to hold. An empty company is a state.
>   ADR-0117's rule 2 ends in "empty" (line 6), and a record of an organization without companies can be nothing
>   else. The company fold is therefore new, D13 does not retire it, and it stays. Since ADR-0131 D1 no generator
>   marks the organization key part NULL-safe, and the folded form is read vocabulary only
>   (`packages/drivers/driver-sql/src/schema-drift.ts#organizationKeyPartSql`). With `'company'` the sync writes a
>   folded part again. The cost: what D13 retires for the organization stays for this one column, with a second
>   reserved literal, a folded key part in every driver and in the differ, and a refusal that names no field
>   (below).
> - The differ reads the company part as the sync's own, as it reads D3's organization part
>   (`packages/drivers/driver-sql/src/schema-drift.ts#isSyncReproducibleIndex`), so declared and actual compare in
>   one form. Any other folded column stays runtime-managed, as the note of 2026-08-22 under D4 says.
> - PostgreSQL and SQLite take the company part as an expression in the key, and MySQL as a functional key part. A
>   server without those (MariaDB, MySQL before 8.0.13) carries the same key in a generated column, built as the
>   driver's hash shadow is. That route is new. Today the shadow is entered only after a server refuses a text key
>   part (`packages/drivers/driver-sql/src/sql-driver-schema-sync.ts#syncDeclaredIndexes`), its digest knows the
>   organization literal alone (`packages/drivers/driver-sql/src/schema-drift.ts#hashShadowDigestSql`), and on such
>   a server a folded key is built over the bare columns and reported at `error` level
>   (`packages/drivers/driver-sql/src/sql-driver-schema-sync.ts#createNullSafeUniqueIndex`). No server falls back to
>   the raw column: a key that cannot be built folded is not built, and is reported as a constraint that is not
>   enforced.
> - SQL Server and Oracle are not among them. The driver serves them for federation only and builds no table or
>   index there (`packages/drivers/driver-sql/src/sql-driver.ts#assertDialectEmits`), and a federated object is
>   `external`, where the scope is refused (below).
> - MongoDB serves one organization, so its key is `(owning_company_id, X)`. A missing company is one key value
>   there, and no literal is needed. The memory driver folds the empty company the same way.
>
> **Where it may be declared.** On a field (`unique: 'company'`) and on a declared index
> (`{ fields: ['erp_ref'], unique: 'company' }`), on an object that has the platform's company column with storage
> behind it (`packages/objectql/src/owning-company-stamp.ts#carriesOwningCompany`): `ownership: 'user'`, which is the
> default, and not a managed or `sys_` object, not `systemFields: false`, not `external`. The object's own
> declaration answers this, so it is known when the metadata is written. On any other object the declaration is
> refused at parse and at registration, as an app's own field named `owning_company_id` is. The company part never
> degrades to another scope, as the organization part does in S11.
>
> An object extension may declare it for the object it extends. The extension's own text does not say what that
> object is, so it is judged against the object: by `defineStack` and lint where the stack holds it, and at the
> registry merge in every case. There a declaration on an object without the column is not built, and is named at
> `error` level as a constraint that is not enforced.
>
> **When to use it.** For numbers that a system of one company issues: an ERP invoice number, an external order
> number. A customer name, an email address or a tax number names something the whole organization shares, so it
> stays `'organization'`. A rule over the whole customer company (S14's "company-wide", 集团) is not this scope
> either: it stays `'global'`.
>
> **When a record changes company.** The key holds the stored value and follows the record. Only a move changes that
> value (ADR-0117, rule 3). A move, or the fill of an old record, that would give a company a second holder of the
> value is refused for that record alone: the preview of a move names it, and a fill leaves the record without a
> company and lists it. A collision can only happen once a `'company'` index exists, so the order of landing says who
> brings this behaviour. If the move ([#44086](https://github.com/objectstack-ai/objectstack/issues/44086)) or the
> fill ([#44087](https://github.com/objectstack-ai/objectstack/issues/44087)) has landed before the scope is
> enforced, the wave that makes it enforced adds the refusal of the one record, the preview line and the list to
> them. If one of them lands later, its own card carries them. Moving a company in the tree changes no key. Changing
> a unit's kind changes none either: records that still name the unit stay one group, apart from the records without
> a company, until they are moved. Deleting a unit that records name is refused.
>
> **What a refusal says.** The same `409 UNIQUE_VIOLATION` as under the other scopes. The message names the author's
> field only where the store's own sentence names it as a column, and an index name is never read as a column (the
> ruling on #6544, `packages/types/src/unique-violation.ts#uniqueViolationField`). On this key no store does. The
> company part is an expression, so SQLite and MySQL name the index, and PostgreSQL prints a key that holds an
> expression, which that reader does not read. No column is read from a refusal of the memory or MongoDB driver under
> any scope. So the message names no field and no scope: it is the general sentence, `duplicate_record` in
> `packages/spec/src/system/operation-message.ts`. Naming the field and the scope through a lookup from the refused
> index to its declaration is a wider contract. It is left to the implementing wave as its own proposal and is not
> promised here. The refusal names no record, no owner and no other company. The organization part stays in the key,
> so S10 holds as it does for `'organization'`. Existence is not hidden between companies: a writer who names another
> company at create gets the same refusal. `'organization'` tells as much today about the whole organization, and a
> company is recorded on the record, not walled off (ADR-0117, rule 5).
>
> **Note of the same date (group topic [#43915](https://github.com/objectstack-ai/objectstack/issues/43915), ruling records [`8115276143`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8115276143) and [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)).**
> The last clause above describes stage 1. From stage 2 the company marked on a record can decide who reads and
> changes it (ADR-0117 D6, note of 2026-12-27). Nothing of this amendment changes with it: the refusal names no
> record, no owner and no other company. In an organization with two or more companies, a writer who names at create
> a company he does not reach is refused for that reason, before uniqueness is judged (ADR-0117 D2, note of
> 2026-12-27, proposed there). So "gets the same refusal" then holds only for a company he reaches.
>
> **Changing a declaration.** From `true`, `'organization'` or `'global'` to `'company'` is a relaxation: two records
> that collide on the new key already collided on the old one. It goes the way the existing relaxing replacements go
> (the note of this date under D4). One change to `'company'` is a tightening: that of an index which lists
> `owning_company_id` itself. Its old key held the raw column, which exempts a record without a company, and the new
> key holds those records as one group. It takes D4's duplicate pre-flight, as the way back does.
>
> **In the implementing wave.** D6 applies: the spec accepts the word no earlier than the SQL, MongoDB and memory
> drivers enforce it, and both schemas, their refusal texts, the docs and the pin tests take it in that wave. R10
> (D5b) reads `'company'` beside a wider unique on the same single column as a contradiction. S15 joins the posture
> fixture of the acceptance tests: the key reads no posture, so a posture flip still emits no drift. Import matching
> on such a field counts the company too. That is
> [#44091](https://github.com/objectstack-ai/objectstack/issues/44091) and is not decided here.
>
> **Note of the same date: MongoDB later.** The paragraph above lets the spec accept the word only when all three
> drivers enforce it. This one part is proposed anew: the SQL and memory drivers enforce the word in that wave, and
> the MongoDB driver refuses it, because no live MongoDB server could be reached to prove its index. There an object
> that declares `'company'` is not served: every read and write of it is refused with a sentence that says why.
> Matrix invariant 1 (Acceptance tests) knows two outcomes for a spelling, an enforcing index or a rejection at
> validate, and forbids a silent third. This is a third outcome, and it is not silent: the declaration validates, no
> index is built, and the object answers nothing but the refusal. What the invariant protects holds, because no unique
> goes unenforced in silence. Read invariant 1 with this note for `'company'` on MongoDB, until
> [#46239](https://github.com/objectstack-ai/objectstack/issues/46239) lifts the refusal after a live run.

Why not silently flip bare `true` to mean `'organization'` after conversion: external
examples, old snippets, and AI training corpora still carry bare `true` with
platform-wide intent; re-meaning it would spring the #4986 trap in mirror image, with
the failure mode inverted and still silent. Rejection is loud, prescriptive, and
authoring-time checkable **without tenancy inference** — which is what makes it
enforceable at lint/publish at all (the #4698 dead-end).

### D2 — One ADR-0087 D2 conversion entry; stored metadata never breaks

New conversion `declared-index-unique-scope` (`toMajor: 18`): every declared-index
`unique: true` in stored/loaded metadata rewrites to `unique: 'global'`. Lossless by
construction — `'global'` *is* the current semantics — so the physical index shape is
byte-identical and schema-drift sees **nothing**. Applies on every seam ADR-0087
defines, including `applyConversionsToStoredItem` for `sys_metadata` rows at rest.
Fixture: the S4/S5 shapes. The nine-key inventory (S5) is the regression corpus: the
conversion's test asserts their expected-index output is identical before and after.

Field-level `unique: true` is **not** converted — it is not deprecated (D1).

### D3 — Organization key part materializes NULL-safe: `COALESCE(organization_id, '__global__')`

All organization-scoped unique materializations — field-level `true`/`'organization'`
and declared `'organization'` — use `COALESCE(organization_id, '__global__')` as the
organization key part instead of the raw column. NULL-organization rows collapse into
one platform bucket, unique among themselves (S7, S8); non-NULL rows are untouched.

The literal is `'__global__'` — a maintainer decision (2026-08-04), flipped from this
draft's earlier `''` — for two reasons: **the constraint-violation error becomes
self-describing** (`Key (COALESCE(organization_id, '__global__'), email)=(__global__,
a@b.com)` reads as "the platform bucket collided" to the AI agent triaging the
incident, where `('', …)` reads as data corruption), and **it is the word the platform
already uses for this bucket** — the autonumber sequence table keys global rows by
`GLOBAL_TENANT = '__global__'`, and #3696's root lesson was two subsystems naming the
same concept differently. Two guardrails come with it: organization creation
**reserves the token** (an org id may never equal `'__global__'`), and the definition
site documents that **storage stays NULL** — the index folds NULL into the bucket;
`WHERE organization_id = '__global__'` matches nothing, by design.

Why this mechanism, against the #5030 alternatives:

- **(A) Write a sentinel at rest** (`GLOBAL_TENANT = '__global__'`): touches every
  write path, RLS read predicate, and requires a full-table backfill; the driver
  today deliberately stores NULL (`sql-driver.ts` maps `GLOBAL_TENANT → null` on
  write). Highest blast radius. Rejected for now; remains the long-term option if a
  future ADR makes the platform tenant first-class.
- **(B) `computeTenantField → null` when multi-tenant is off**: fixes single-tenant
  stacks but leaves the multi-tenant NULL-row hole (S8) open — half a fix that
  re-forks semantics by deployment mode. Rejected.
- **(C) PostgreSQL `NULLS NOT DISTINCT`**: PG-15-only; SQLite/MySQL have no
  equivalent — a dialect semantics fork. Rejected.
- **(D — chosen) COALESCE key part**: zero write-path/RLS/data changes; the platform
  already materializes and *round-trips* this form — ADR-0048 pins `sys_metadata`
  overlays with `COALESCE(package_id, '')`, and #4884 taught the drift reader to
  parse and attribute `COALESCE(col, <literal>) ≡ col` across dialects, literal
  included (`parseIndexDdl`, `classifyIndexKeyPart`). No new dialect floor, no new
  parser.

Drift-detection both sides (declared vs actual) read the same normalization helper, so
no false drift is created — the #4884 lesson, and the #4986 issue text's explicit
requirement.

### D4 — Physical migration goes through the ceremony, with a duplicate pre-flight

D3 changes the physical shape of every existing organization-composite unique index:
`(organization_id, X) → (COALESCE(organization_id, '__global__'), X)`. This is a **pure
tightening** (non-NULL rows: identical; NULL rows: previously unconstrained, now
constrained), surfaced as `recreate_index` drift ops. Because tightening can collide
with pre-existing duplicate NULL-row data — data the old index wrongly admitted —
`os migrate plan` gains a **duplicate pre-flight probe** per affected index:

- Probe clean → the op is eligible for auto-apply under dev `autoMigrate: 'safe'`,
  like any `replace_unique_index` entry (#3728 machinery).
- Probe finds duplicates → the op is **never auto-applied**; the plan reports the
  offending rows (object, columns, duplicate values, row counts) and the operator
  resolves data first. The old index stays in place meanwhile — at no point is a
  constraint dropped without its replacement being creatable.

No constraint-*relaxing* rebuild exists under this ADR by construction; the migration
planner asserts that invariant.

> **Amendment (2026-12-27, [#44085](https://github.com/objectstack-ai/objectstack/issues/44085), proposed with the
> note of this date under D1).** The sentence above is about this ADR's own rebuilds, and D3's are all tightenings.
> Relaxing replacements stand beside them and are not new: `replace_unique_index`
> (`packages/drivers/driver-sql/src/schema-drift.ts#legacyUniqueReplacements`) retires the single-column index of
> before #3696, the verbatim index of a declaration respelled `'organization'`, and the narrower key of
> [ADR-0150](./0150-behavioural-metadata-addressed-by-package-objects-keep-the-literal-prefix.md) D4. A change of
> scope to `'company'` is one more of them and behaves as they do: categorized `safe`, not probed, the new index built
> first and the old one dropped only once the new one is confirmed present. An operator applies it with
> `os migrate apply`. Only the development setting `autoMigrate: 'safe'` applies it at boot, and production ignores
> that setting (`packages/drivers/driver-sql/src/sql-driver-schema-sync.ts#reconcileAndWarnDrift`). Until the old
> index is dropped, it still refuses what the old scope refused. Where the old index stands, the new one cannot meet
> a duplicate. Where none stands, the new index is an ordinary `create_index` and takes the pre-flight. An index that
> lists `owning_company_id` itself is not relaxed by the change. It is tightened and takes the pre-flight (the note
> under D1). In two cases the old index is not retired that way, as today:
>
> - An index the author named keeps its name, so it is rebuilt under that name as any redefinition is
>   (`recreate_index`, never applied unattended).
> - On a database not yet certified for ADR-0131 D1, an old index in D3's form is still the only rule over records
>   without an organization. It is kept, and the old scope stays in force, until
>   `os migrate organization-ownership` has run.

> **Amendment (2026-08-22, [#8725](https://github.com/objectstack-ai/objectstack/issues/8725) / [#11032](https://github.com/objectstack-ai/objectstack/issues/11032)) — the duplicate pre-flight is per index CLASS: `os migrate plan` for the declared, differ-visible indexes; `os migrate duplicates` for the runtime-managed ones the differ excludes by construction.**
>
> The sentence above — "`os migrate plan` gains a **duplicate pre-flight probe** per affected
> index" — was written for the **declared** class, the `recreate_index` drift ops the
> reconciler can see, and it is true there: `os migrate plan` reports a blocked tightening of
> a declared organization-unique index in full, quoting the offending group and its row count.
>
> It cannot reach a second class. Three `kernel:ready` migrations in
> `packages/metadata-protocol` tighten an index at runtime —
> `ensureMetadataOverlayIndexes` (`sys_metadata`), `ensureViewDefinitionActiveIndex`
> (`sys_view_definition`), `ensureSysSettingIdentityIndex` (`sys_setting`) — and every one of
> them is invisible to the drift differ **by construction**. *After* the tightening,
> `isRuntimeManagedIndex` excludes the index (`isSyncReproducibleIndex` is false for a partial
> index and for a `COALESCE` key part over a non-tenant column), and that exclusion is
> correct — without it a boot would propose rebuilding away the guarantee it just created.
> *Before* it there is nothing to see either: each migration deliberately reuses the DECLARED
> index's name, so the name-matched slot reads as filled whichever physical form is there. A
> command that reports **drift** can therefore never report these rows — measured with a
> matched control, one database carrying the same duplicate damage under both classes, where
> `plan` named the declared index in full and said nothing about the runtime-managed one.
>
> **Ruled (maintainer, 2026-08-22, on #8725).** The pre-flight is per class:
>
> - **declared, differ-visible indexes** → reported through `os migrate plan`, exactly as
>   decided above. Its drift contract is untouched by this amendment.
> - **runtime-managed indexes the differ excludes by construction** → reported through
>   `os migrate duplicates`, which boots read-only and owns the "inventory, never repair"
>   contract.
>
> Everything else D4 decides is unchanged and holds for both classes: the previous index stays
> in place, the report names the key that is not enforced and the rows that block it, and no
> op is auto-applied on a dirty probe.
>
> **The split has an expiry.** It exists only because these three platform indexes are
> tightened at runtime rather than declared. The route #8629's ruling parked to the
> ADR-0120 / v18 train — NULL-safe uniqueness declared in the spec, so a declaration states
> its own row identity and no runtime migration is needed — retires all three migrations, at
> which point the class collapses back into the declared one and the pre-flight has a single
> route again.

### D5 — Authoring gates

a. **New rule `unique/unscoped-declared-index`** (lint + `os validate` publish gate):
   a declared index with bare `unique: true`. 17.x: warning with the prescriptive fix
   ("state `'global'` (installation-wide, today's behavior) or `'organization'` (one
   per organization)").
   Protocol 18: error. Needs no tenancy or posture knowledge — it fires on the
   spelling, which is what makes it the first gate in this saga that can actually run
   at authoring time.
b. **R10 `unique/double-declaration` rewritten** in the vocabulary: field
   `true`/`'organization'` vs declared `'global'` on the same single column = contradiction
   (global wins physically, tenant intent dead); field `'global'` vs declared
   `'global'` = redundancy; field `true` vs declared `'organization'` on the same single
   column = redundancy (same index either way). Message and fix text updated; the
   "spell it out as `['organization_id', X]`" advice is replaced by the `'organization'`
   spelling.
c. **Advisory nudge (S6)**: a declared unique whose column list *contains* the tenant
   column reads as a hand-written tenant composite; suggest the `'organization'` respelling
   (which is also what closes its NULL hole). Advisory only — the legacy spelling
   stays valid and unmigrated forever if untouched (zero forced drift).
d. **Registration-time diagnostic**: `'organization'` on an object with no tenant column
   logs the degrade (S11) once, at registration — informational, matching field-level
   behavior, not a boot warning storm (#4884 discipline).
e. **Install-time posture gate** (decided 2026-08-04): installing an app that carries
   `'global'` uniques on non-`sys` objects into an `isolated` environment is a hard
   stop-and-confirm per index, with confirmations recorded in the install manifest;
   `os doctor` / `os migrate plan` carry the advisory form for pre-gate installs and
   post-install posture changes (§Posture portability).

### D6 — The written surfaces tell one truth, in the same wave

The implementation wave that lands D1–D5 also updates, in the same PRs, every surface
that states the old contract — a partial landing here recreates the declared ≠ enforced
split this ADR exists to close (PD #10):

1. `IndexSchema` comment + `describe()` (→ generated JSON Schema — the copy AI authors
   read) — new vocabulary, pointer to this ADR.
2. `UniqueScopeSchema` doc block — the false "degenerates to the single-column one"
   claim replaced with the D3 truth.
3. `content/docs/data-modeling/indexing.mdx` §*Two ways to say "unique"* — table gains
   the `'organization'` row and loses the trap; the `os:check` block updated.
4. Generated references (`content/docs/references/data/object.mdx`) — regen via
   `gen:schema && gen:docs` (never hand-edited).
5. `syncDeclaredIndexes` doc block — "VERBATIM" statement scoped to `'global'`.
6. `sql-driver-unique-tenancy.test.ts` — contract header gains the scope table;
   *"exactly as authored"* is retained **for `'global'`**; new pins for `'organization'`
   (two tenants may hold the same value; NULL bucket may not), for S7 (single-tenant
   enforcement — the #5030 probe graduates into this suite), and for D2 (nine-key
   inventory unchanged). The *"`'global'` is a synonym of `true`"* pin retires at 18
   together with bare `true`.
7. ADR anchors: `scripts/adr-anchors/` entries for `normalizeDeclaredIndex`,
   `uniqueIndexesFromFields`, the conversion entry, and R10/R-new (PD #13 corollary —
   leave the id in the code).

### D7 — Staging across 17.x → protocol 18

- **17.x (additive, non-breaking)**: `'organization'` accepted on both spellings; D3
  materialization + D4 drift/probe (decided 2026-08-04: D3 ships here, not at 18 —
  see Resolved questions #3); D5 warnings and the D5e install gate; D6 truth sweep.
  Bare `true` on declared indexes still accepted (warned).
- **Protocol 18**: D2 conversion active; bare `true` on declared indexes rejected at
  validate/publish with the prescriptive error; the synonym pin retires.
- Changesets per package as usual; the ADR-0087 registries (`spec-changes`,
  upgrade-guide) regenerate with the conversion entry (`gen:spec-changes`,
  `gen:upgrade-guide`).

### D8 — Freeze until accepted

Until this ADR's status is Accepted, the standing order from #4986 holds: **no
unilateral semantic change in driver-sql**, no spec/lint edits implementing this
direction. (This draft itself is a docs-only PR.)

## Consequences

**Gains.** The #4986 trap class is structurally closed — intent is stated, the
un-stated spelling dies at authoring time, and neither meaning can be written by
accident. #5030 is fixed for every scenario in the matrix, including the two the
original probe did not name (S6 legacy composites after opt-in, S8 mixed populations).
The nine engine idempotency keys are untouched, provably (D2's regression corpus). The
existence-oracle property (#3696) extends to declared composites (S10).

**Costs, stated honestly.**

- A wide but mechanical index rebuild wave on deployed databases (every tenant-composite
  unique), gated by D4's probe. On healthy multi-tenant data the rebuild is a no-op
  content-wise and auto-applies in dev; on single-tenant databases the probe may surface
  **real duplicate data** that the void constraint admitted — that is the defect
  becoming visible, and it needs an operator, not an auto-migration.
- Two lint rules and the conversion entry to maintain until 18 retires the transitional
  states.
- `'organization'` on declared indexes makes the driver's normalize path tenancy-aware for
  declared indexes for the first time; the drift reader's COALESCE handling (#4884)
  must be exercised for tenant key parts too (new tests in D6.6).
- The vocabulary stays at two words by ruling, and the cost is recorded honestly:
  the company-wide-in-a-portable-app scenario (S14) is not expressible in metadata
  alone. The dangerous direction (`'global'` deployed under `isolated`) is caught at
  the deployment seam as an explicit decision point; the benign direction
  (`'organization'` under `group` constraining per-subsidiary rather than
  group-wide) carries no leak and is left to the app's install notes. Cheaper than a
  posture-resolved third word every author must understand first.
- Protocol 18 is the earliest point at which bare `true` can be rejected; until then
  the trap is warned, not closed. Accepting a full major of warning-only is the price
  of not breaking third-party authors mid-major (ADR-0059/0087 discipline).

**Explicitly out of scope.** Making the platform tenant first-class at rest
(sentinel storage, alternative A) — a future ADR may supersede D3's COALESCE with it;
D3 is forward-compatible (the bucket exists either way). Case-insensitive uniqueness,
cross-object uniqueness, and conditional (`partial`) unique semantics — unchanged and
orthogonal (S12).

## Alternatives considered and rejected

1. **Driver-side tenant injection into declared uniques** (the retracted #4986 ruling):
   reverses a five-surface contract without vocabulary, converts nine platform
   constraints into NULL-void composites, and makes `'global'` load-bearing while the
   spec documents it as a no-op. Rejected in full — see the issue thread's stop-work
   report; this ADR is the sanctioned replacement.
2. **Diagnostics only, no vocabulary** (#4698's original ask): without `'global'` as a
   real word on declared indexes, every engine dedup key warns at every boot — the
   #4884 false-alarm class. Diagnosis needs the vocabulary; once the vocabulary
   exists, refusing bare `true` is strictly stronger than warning about it. Subsumed
   into D5.
3. **Re-meaning bare `true` to `'organization'` after conversion**: silent intent flip for
   every out-of-repo author; rejected in D1.
4. **#5030 alternatives A/B/C**: rejected in D3 with reasons inline.
5. **A separate `scope` key instead of widening `unique`**: two keys that are only
   meaningful together (`unique: true, scope: 'organization'`) reintroduce a positional trap
   (what does `scope` alone mean?) and double the surface the conversion must carry.
   One key, one statement.
6. **A third, posture-resolved scope word (`'company'`)** — designed in a draft round
   of this ADR and rejected by maintainer ruling. The design: "unique within the
   customer-company that installed the app", resolved at registration to the verbatim
   shape under `single`/`group` (the installation is the company) and to the
   organization composite under `isolated` (the organization is the company); no
   third physical shape, full S14 portability for ISV apps with company-wide keys.
   Rejected because it is the one word that cannot be used without first
   understanding the ADR-0105 posture spectrum — the highest-cognitive-load token in
   an AI-authored vocabulary, and the likeliest to be confused with `'organization'`
   — while the scenario it serves is rare and has a deployment-seam answer
   (§Posture portability): author `'global'`, decide explicitly at `isolated`
   install. Recorded here per PD #13 so the next author finds the analysis, not just
   the absence; reopening it needs a superseding ADR, and the deployment-seam
   mechanism is the bar it must beat.

   > **Amendment (2026-12-27, [#44085](https://github.com/objectstack-ai/objectstack/issues/44085)).** The design
   > above stays rejected and is not reopened. The `'company'` proposed in the note of this date under D1 has the
   > same spelling and another meaning: the company each record names, read from a column of the record, the same
   > under every posture.

## Acceptance tests (definition of done for the implementing wave)

- Matrix invariant 1: for every S-row, either an enforcing index exists (integration
  test inserts the violating pair and expects rejection) or the spelling is rejected at
  validate — no silent third state.
- Posture portability (S13/S14): one fixture app booted under all three postures
  (`single | group | isolated`); every unique declaration's enforcement asserted in
  each. One smoke assertion pins that a posture flip by itself emits zero drift ops
  (no shape reads the posture). The D5e gate is exercised once: installing a fixture
  app with a `'global'` business unique into an `isolated` environment stops, records
  the confirmation, and does not re-ask; the doctor/plan advisory form is asserted
  for a pre-gate install. No transition matrix.
- Matrix invariant 2: expected-index output for the S4/S5/S6 corpus is byte-identical
  before/after D2 on an untouched database (drift plan is empty).
- The #5030 probe, as a permanent regression test, on both single-tenant and
  multi-tenant NULL-row shapes.
- D4 probe: a seeded duplicate NULL-row dataset yields a blocked op with a row report,
  and `autoMigrate: 'safe'` does not apply it; deduplicating the rows unblocks it.
- Lint: bare declared `true` warns in 17.x fixtures; R10's four-quadrant matrix has a
  fixture per quadrant.
- `check:docs` / `check:api-surface` / `check:spec-changes` / `check:upgrade-guide` /
  `check:adr-anchors` green — the generated surfaces carry the new vocabulary.

## Resolved review questions (maintainer decisions, 2026-08-04)

Four questions were left open by earlier draft rounds; all four are now decided and
folded into the sections above. Recorded here so the reasoning survives review:

1. **COALESCE literal → `'__global__'`** (flipped from the draft's `''`). Deciding
   scenario: the constraint-violation error an AI ops agent reads at incident time —
   `(__global__, a@b.com)` says "platform bucket", `('', …)` reads as corruption.
   Also unifies the bucket's name with the autonumber sequence table's
   `GLOBAL_TENANT` (#3696's lesson: subsystems must not name the same concept
   differently). Guardrails: the token is reserved at organization creation, and the
   definition site documents that storage stays NULL. (D3)
2. **Field-level bare `true` stays valid indefinitely.** It has exactly one
   documented meaning and no trap — deprecation would buy churn, not safety.
   Non-normative guidance: official examples, scaffolding, and generators emit
   `'organization'` in new code, so the explicit spelling becomes the de-facto
   standard organically. (D1)
3. **D3 ships in 17.x.** It fixes declared-but-unenforced behavior (ADR-0049 class),
   and the cost of waiting compounds: every month of delay grows the duplicate sets
   the D4 probe will eventually report. The protocol-18 wave is physically empty
   either way (D2 is zero-drift by construction). Release notes carry an
   AI-executable runbook for probe-reported duplicates. (D7)
4. **The `isolated`-posture decision point is a hard install-time gate**, not an
   advisory. Installing an app that carries `'global'` uniques on non-`sys` objects
   into an `isolated` environment stops and lists each index; the installer
   (typically an AI agent) confirms it as genuinely platform-wide or rewrites it to
   `'organization'`, and the confirmation is recorded in the install manifest
   (ADR-0104 attestation style) so it is never re-asked. `os doctor` /
   `os migrate plan` keep the advisory form for the two cases the gate cannot reach:
   installs that predate it, and environments whose posture changed after install.
   (D5e, §Posture portability)
