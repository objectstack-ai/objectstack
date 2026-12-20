# ADR-0139: One engine-internal semi-join leaf — "the ids of object X this caller may read" — pushed down by ObjectQL, never authorable; ADR-0055 row (a) and ADR-0056's non-goal revisited for this one leaf

**Status**: Accepted (2026-10-11), accepted by the merge that landed it on `main`
([#22707](https://github.com/objectstack-ai/objectstack/pull/22707)); proposed 2026-10-10. **Amended** (2026-10-12):
D2's position sentence names the executor boundary — after the middleware chain and the before-hooks, immediately
before each driver call — in place of the seam where `lowerRelationConditions` runs, which precedes the chain D4's
emitters write into (ruling [`6121741984`](https://github.com/objectstack-ai/objectstack/issues/22861#issuecomment-6121741984)
on [#22861](https://github.com/objectstack-ai/objectstack/issues/22861), letter A). **Amended** (2026-10-21): O5 is
answered — `controlled_by_parent` becomes the seventh consumer, in the end-state form — and D5.1 is amended from a
refusal to a composition: the engine composes the leaf for a delegated (on-behalf-of) caller, the scope being the
ADR-0090 D10 delegator intersection `getReadFilter` now answers for that context (ruling
[`6303721609`](https://github.com/objectstack-ai/objectstack/issues/24932#issuecomment-6303721609) on
[#24932](https://github.com/objectstack-ai/objectstack/issues/24932), letter B; the engine card
[#25009](https://github.com/objectstack-ai/objectstack/issues/25009)). D6 and the execution plan carry the rest of that
ruling. **This record declares; it implements nothing.** It became **Accepted** on the maintainer's approval (`docs/adr/**` is Tier H, Prime
Directive #14); the execution cards under [Execution plan](#execution-plan-after-acceptance) are cut after acceptance
and ⛔ never before it. Until then the platform stayed in the ruling's letter D state, and letter C (a located 400 at
the bound, after objectui#12081 item 8) is the `domain:services` lane's interim on
[#22590](https://github.com/objectstack-ai/objectstack/issues/22590).
**Amended** (2026-11-15): D6's ⛔ on "interim removal of the predicate for an unrestricted master scope"
([#24932](https://github.com/objectstack-ai/objectstack/issues/24932) ruling B, item 4) is lifted **for one reader class
and nothing else** — a reader who holds view-all on the detail AND whose every master hop answers unrestricted (the
engine's per-hop scope, not `hasSuperuserReadBypass`), with a required master FK. For that reader the parent chain is
dropped, and it sees null and dangling-FK rows inside its own tenant wall; every other reader, members included, keeps
the chain unchanged, and D6's other ⛔ (an interim with two spellings of one scope) stands (the maintainer's re-ruling
「只对管理员去掉」, drop the chain for administrators only: ruling record
[`6893666857`](https://github.com/objectstack-ai/objectstack/issues/33696#issuecomment-6893666857) on
[#33696](https://github.com/objectstack-ai/objectstack/issues/33696)). D6 carries the ruling's binding bullets verbatim,
and ADR-0055 is noted in step, as the ruling orders. This amendment declares; #33696's change lands only after it
merges.
**Amended** (2026-11-17): D3's "⛔ No `DriverCapabilities` bit returns" is lifted for one bit and the engine's own
readers of it, and nothing else. A driver declares `DriverCapabilities.readableIdsLeaf` when its filter compiler compiles
(or, in process, evaluates) a composed `ReadableIds` leaf: `driver-sql` (every dialect; the WASM SQLite face and Turso
by inheritance) and `driver-memory` declare it, MongoDB and OData do not. The engine reads it for author-written
conditions only. A nested-relation condition beneath a single-valued relation on a read verb is refused up front on a
driver without it, `INVALID_FILTER` / 400, and the engine's filter judge answers that same refusal (the maintainer's
ruling A on [#33626](https://github.com/objectstack-ai/objectstack/issues/33626)'s Q2, record
[`6889543194`](https://github.com/objectstack-ai/objectstack/issues/33626#issuecomment-6889543194); Q1, record
[`6889549817`](https://github.com/objectstack-ai/objectstack/issues/33626#issuecomment-6889549817), keeps `driver-memory` serving in process). An
analytics dimension through a lookup is refused `INVALID_QUERY` / 400 (the scope note on
[#33876](https://github.com/objectstack-ai/objectstack/issues/33876), [`6917475155`](https://github.com/objectstack-ai/objectstack/issues/33876#issuecomment-6917475155), under Prime
Directive 5). Each refusal names the driver and the two-step route, before any related read. D3's refusal envelope
(`INTERNAL_ERROR` / 500) for a leaf any consumer composes is unchanged.
**Amended** (2026-12-11): an eighth consumer is registered, and it is the first that WIDENS a scope; the seven before it
only narrow one. A task or a note (`sys_task`, `sys_note`) that names a primary record is readable by whoever may read
that record: the private read scope of the two objects gains, per parent object, one arm that carries this record's
leaf. The maintainer asked 「能看客户的人,要不要也能看挂在这个客户上的任务和备忘? 这个是不是不合理？」 and chose 「能看，不设私有开关」
(ruling record [`7624264826`](https://github.com/objectstack-ai/objectstack/issues/35947#issuecomment-7624264826) on
[#35947](https://github.com/objectstack-ai/objectstack/issues/35947), item 3); the 2026-11-24 ruling
「任务和备忘并不应该影响原始记录的权限。」 (record
[`7128440238`](https://github.com/objectstack-ai/objectstack/issues/35947#issuecomment-7128440238)) stands literally, its
restatement narrowed by that item to "no grant, derived read allowed". The new section D7 carries the decision: where
the arm lives, which objects are parents, the cycle and depth exclusions, D5's two classes at any level of a chain and
a driver without the leaf (each derives nothing, and the row stays private), and who does not derive. D1 to D6 stand as
written for the seven consumers before it. For this one, D7.4 sets two things aside: D3's rule for a consumer (refuse
loudly, ⛔ no fallback) gives way to omitting the arm on a driver that does not compile the leaf, and the 2026-11-17
lift above is extended to one more reading of that one bit. No leaf and no authorable key is
added, and edit, delete and the record's own access do not move. This amendment declares;
[#40887](https://github.com/objectstack-ai/objectstack/issues/40887) implements it only after it merges.
**Amended** (2026-12-20): D2 step 3 and D3 are amended for one rule: each joined table is read under its own
organization boundary. The maintainer chose 「写进正式约定,不加急」, consequence 「先改设计记录,再让平台和驱动按关联表自己的组织边界读,上限取消。约三个 PR,按 p3 排队。」
(ruling record [`7303153207`](https://github.com/objectstack-ai/objectstack/issues/34157#issuecomment-7303153207) on
[#34157](https://github.com/objectstack-ai/objectstack/issues/34157), 2026-12-01: option A of the analysis in dev report
[`7234854982`](https://github.com/objectstack-ai/objectstack/issues/34157#issuecomment-7234854982), with its Q3 option A).
#34157 is the carrier of finding S3 of the contract review of PR
[#33652](https://github.com/objectstack-ai/objectstack/pull/33652)
([`6900638852`](https://github.com/objectstack-ai/objectstack/pull/33652#issuecomment-6900638852)). Where the engine
plans a related read whose driver call carries another tenant scope than the outer read's, the composed leaf carries
the related read's tenant scope. The three compile sites wall the related table with it, ⛔ never with the outer
read's options. A driver that does not declare that it honours the carried scope is never handed such a leaf, and the
engine keeps the id read. Once the code lands, the 1,000-id cap goes for a single-valued hop across tenancy classes
under an organization wall; a federated related object keeps it. The amendments under D2 and D3 carry the rule, the
declaration and the conformance test. This amendment declares; the spec, engine and driver changes land only after it
merges.
**Decided by**: the maintainer, 「同意」 to the director seat's batch #312 item 2 (ruling
[`6097072172`](https://github.com/objectstack-ai/objectstack/issues/22590#issuecomment-6097072172), 2026-10-10T11:34Z):
**A is the end state, its first deliverable an ADR**; B (an unbounded `$in`) and a raised cap are ⛔ not taken. The
ruling took the `domain:services` seat's decision request
([`6095537369`](https://github.com/objectstack-ai/objectstack/issues/22590#issuecomment-6095537369)) and the rule census
in the dev report [`6095496633`](https://github.com/objectstack-ai/objectstack/issues/22590#issuecomment-6095496633);
triage [`6093122404`](https://github.com/objectstack-ai/objectstack/issues/22590#issuecomment-6093122404) set the
direction and [`6097212566`](https://github.com/objectstack-ai/objectstack/issues/22590#issuecomment-6097212566) filed the card.
**Builds on**: [ADR-0055](./0055-master-detail-controlled-by-parent.md) (the read derivation whose alternatives row (a)
this record revisits), [ADR-0056](./0056-permission-model-landing-verification.md) (D2 deny baseline; the non-goal this
record revisits), [ADR-0052](./0052-audit-is-not-the-activity-feed.md) §5 (the ActivityPointer pair every consumer
keys on), [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D10 (delegation), [ADR-0096](./0096-execution-surface-identity-admission.md)
D5 (principal-less refusal), [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove: why no
capability bit returns), [ADR-0112](./0112-error-code-vocabulary-and-ledger.md) (the refusal envelope),
[ADR-0057](./0057-system-data-lifecycle-and-retention.md) (the `telemetry` datasource split that makes a parent federated).
**Leaves unchanged**: ADR-0055 §2's chosen mechanism (b) for `controlled_by_parent` (until the plugin-security switch
the 2026-10-21 amendment of D6 orders lands, in its own Tier H edit of that record), its `rlsMembership` IN-form and
the fail-closed RLS compiler and its closed pushdown form set (historically four, broader today); ADR-0053 D-D1
(drivers receive lowered input) for every form but this one leaf.
**Consumers**: `@objectstack/spec` (the leaf's declaration), `@objectstack/objectql` (composition and push-down),
`@objectstack/driver-sql` and the drivers that inherit it, `@objectstack/driver-turso` (remote transport),
`@objectstack/driver-memory`, `@objectstack/driver-mongodb`, `@objectstack/plugin-audit` (five of the six consumers),
`@objectstack/service-storage` (the sixth).
**Card**: [#22678](https://github.com/objectstack-ai/objectstack/issues/22678).

---

## TL;DR

Six read gates answer "a row about a record is readable when that record is readable" the same way: a SYSTEM pre-scan
of at most 2,000 candidate rows, one caller-scoped read per parent object, one `$in` of the readable ids per object.
Past the bound the gate fails closed — the un-scanned rows are excluded and a `warn` says so — and the list's `total`
agrees with the short answer, so nothing an API reader can see distinguishes a complete page from a truncated one.
Measured on `main` `1b99388505` (report `6095496633`): a member who may read 1,808 of 5,042 activity rows was served
1,105, `total` 1,105; an administrator was cut at exactly 2,000; the warning fired on every read.

**Decision:** the engine gains **one** filter leaf it composes itself and never accepts from a request —
*"the ids of parent object P this caller may read"* — placed where a list of ids goes today. ObjectQL composes the
leaf from `canReadObject`, `getReadFilter` and nothing else, and hands it to the driver as a subquery against P's
table, inside the driver's own tenant wall. `driver-sql` compiles it; each other driver compiles it or refuses loudly.
The six consumers emit one such leaf per parent object and no pre-scan. The withheld-update rule, the one consumer
whose judgement reads a JSON text column, moves to a writer-stamped `changed_fields` column with a backfill. Three
classes stay on today's bounded fail-closed probe, by name. ⛔ Not a general subquery capability; ⛔ not authorable.

## Context

### The mechanism today, and the six consumers

One module decides which rows are judged and turns the answer into a WHERE
(`packages/plugins/plugin-audit/src/parent-record-read-gate.ts#computeParentRecordFilter`); readability itself is one
caller-scoped engine read per parent object (`packages/core/src/security/readable-parent-ids.ts#resolveReadableParentIds`),
so the parent's own CRUD grant, OWD/sharing and RLS decide and no second derivation exists. The bound is
`packages/plugins/plugin-audit/src/parent-record-read-gate.ts#PARENT_GATE_SCAN_LIMIT` (2,000), the comment gate's
`packages/plugins/plugin-audit/src/comment-access-hooks.ts#READ_SCAN_LIMIT` reused. The consumers, as read on
`origin/main` `d8830c28`:

| # | consumer | gate | bound | reading |
|:--|:--|:--|:--|:--|
| 1 | the activity stream | `packages/plugins/plugin-audit/src/activity-read-visibility.ts#installActivityReadVisibility` | `PARENT_GATE_SCAN_LIMIT` | **measured** (above) |
| 2 | the compliance ledger | `packages/plugins/plugin-audit/src/audit-log-read-visibility.ts#installAuditLogReadVisibility` | the same | source reading; same mechanism, plus an outside class and the `#LEDGER_AUDIT_CAPABILITY` exemption |
| 3 | the withheld-update rule | `packages/plugins/plugin-audit/src/activity-field-redaction.ts#computeWithheldUpdateFilter` | the same, its own SYSTEM pre-scan | source reading; sits on consumer 1's read path, so its bound caps the read even once consumer 1 is pushed down |
| 4 | comment threads | `packages/plugins/plugin-audit/src/comment-access-hooks.ts#installCommentReadVisibility` | `READ_SCAN_LIMIT` | source reading, not measured |
| 5 | comment reactions | the same installer, its reaction branch | `READ_SCAN_LIMIT` | source reading, not measured |
| 6 | attachments | `packages/services/service-storage/src/attachment-access-hooks.ts#installAttachmentReadVisibility` | its own `#READ_SCAN_LIMIT` (2,000) | source reading, not measured |

The window is shared by everyone's rows: the pre-scan runs as SYSTEM, outside the driver's tenant wall, so on a
multi-organization deployment every organization's rows compete for one 2,000-row window — which is how a reader with
640 rows of their own hit the bound (source reading, not measured). ⛔ Raising the cap only moves the cliff (triage).

### Why no push-down exists, and what already decided against one

- The filter vocabulary has no subquery spelling: `packages/spec/src/data/filter.zod.ts#FieldOperatorsSchema` and
  `packages/spec/src/data/filter.zod.ts#VALID_AST_OPERATORS` are closed, and an unknown operator is refused
  `INVALID_FILTER` / 400 at `packages/spec/src/data/filter.zod.ts#parseFilterAST` and at the engine's comparand doors (`packages/objectql/src/filter-comparand-shape.ts#assertListComparandShapes`).
- The driver contract retired `packages/spec/src/data/driver.zod.ts#querySubqueries` and `#joins` in 17.0.0 with the
  words "ObjectQL never plans subqueries through a driver, so there was nothing for the bit to switch on" — a
  zero-consumer bit removed under ADR-0049, not a ruling that the platform never evaluates one.
- **ADR-0055's alternatives row (a)** rejected `masterFK IN (SELECT id FROM master WHERE …)` because "the RLS compiler
  deliberately has no subquery support; the query AST has no EXISTS/sub-select form. Would require extending both",
  chose the pre-resolved id set (b), and recorded its own limit: "large-tenant scale (≫ thousands of masters) is a
  known limit — a future share-table/join mechanism would replace the id list". **ADR-0056** restated it as a
  non-goal: "Not adding RLS-compiler subquery support". Prime Directive #13 makes reversing either a decision of its
  own, hence this record.
- The engine's standing posture for an id set that outgrows a filter is to refuse, never truncate:
  `packages/objectql/src/relation-filter-lowering.ts#RELATION_FILTER_ID_CAP` (`INVALID_FILTER` / 400 past 1,000 ids).
  Letter C applies that posture to the six probes as the interim; it is honest and it serves no rows.
- The two halves of a read are one contract already: `packages/spec/src/contracts/security-service.ts#ISecurityService`
  answers `packages/spec/src/contracts/security-service.ts#canReadObject` (object admission, fail closed) and
  `packages/spec/src/contracts/security-service.ts#getReadFilter` (tenant Layer 0, authored RLS,
  `controlled_by_parent`, OWD and record shares; deny sentinel on any failure), and the analytics raw-SQL door asks both
  and applies the filter to every joined object (`packages/services/service-analytics/src/read-admission.ts`). What is
  missing is only the last step: evaluating that filter against P's table from inside a query on another object —
  what Postgres row-level security does with `EXISTS`, and Salesforce's sharing does for Feed and History children.

## Decision

### D1 — One leaf, declared in spec, structurally unspellable by a request

`@objectstack/spec` (`packages/spec/src/data/`) declares one **branded comparand value**, `ReadableIds`, meaning
*"the ids of records of object `object` that the reading caller may read"*. It sits where a list of ids sits today —
the comparand of `$in` on the pointer field: `{ record_id: { $in: ReadableIds.of('cpz_doc') } }`. Three properties
follow from that position, and they are the whole reason for it:

- **No request can spell it.** A request's `where` arrives as JSON and is lowered by
  `packages/spec/src/data/filter.zod.ts#parseFilterAST`; a plain object in a `$in` comparand is refused today by
  `packages/objectql/src/filter-comparand-shape.ts#assertListComparandShapes` (`INVALID_FILTER` / 400). The leaf adds no
  operator to `packages/spec/src/data/filter.zod.ts#FieldOperatorsSchema` or `#VALID_AST_OPERATORS`, so no author —
  human or AI — gains a spelling, and nothing new has to be refused at ingress: the refusal that exists is the refusal.
- **Losing the brand fails closed.** The brand is a `Symbol.for` key (the device
  `packages/spec/src/data/filter-subtree-provenance.ts#markFilterSubtreeProvenance` already uses). A copy that crosses
  JSON, structured clone or a serializing wire arrives unbranded and is refused as a non-list comparand — ⛔ never
  dropped, which would leave `{ object_name: P }` alone and serve every row of P.
- **It is a leaf, not a form.** It composes under `$and` / `$or` / `$not` like any `$in`; the NULL-safe `$not` of the
  shared lowering applies to it unchanged.

The leaf is legal on `find`, `findOne`, `count` and `aggregate` (`where` only). On a write verb, in a `having`, or at
any position but a `$in` comparand, the engine refuses it loudly. ⛔ No second leaf, no `EXISTS`, no correlated form.

> **Amendment note (2026-11-02, [ADR-0147](./0147-membership-scoped-rls-lowers-to-an-engine-internal-org-member-semi-join-leaf.md) — #29360).**
> ADR-0147 (Proposed) revisits "No second leaf" for **one** leaf and nothing else: the organization-member set that
> `FIELD in current_user.org_user_ids` names, under its own brand, never as a mode of `ReadableIds`. "No `EXISTS`, no
> correlated form" stands. So does everything this D1 says about `ReadableIds`.

> **Amendment note (2026-11-17, [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) — ruling record [`6942854600`](https://github.com/objectstack-ai/objectstack/issues/33787#issuecomment-6942854600) on #33787).**
> ADR-0155 (Accepted) revisits "No second leaf" for **one** more leaf and nothing else: the record ids that
> `sys_record_share` grants one user on one object (provisionally `SharedRecordIds`), under its own brand, never as a
> mode of `ReadableIds` or of ADR-0147's leaf. It is the second record to do so, and a new leaf still needs a Tier H
> record of its own. It also revisits this D1's read-verbs sentence for that leaf alone (its ③, ruled A): the leaf's
> write form is legal in the `where` of a predicate `update`, and nowhere else. For `ReadableIds`, for ADR-0147's leaf
> and on `delete`, the sentence stands as written. "No `EXISTS`, no correlated form" stands. This note records a
> decision that ADR-0155's execution cards will implement: until they land, `main` admits no such leaf, and this D1
> holds as written for every verb.

### D2 — ObjectQL composes the scope, once per parent object per request, fail closed

At the engine's executor boundary — on the final AST, after ingress parsing, the comparand doors, the middleware chain
(`packages/objectql/src/engine.ts#executeWithMiddleware`) and the before-hooks, immediately before each driver call of
`find`, `findOne`, `count` and `aggregate` — every `ReadableIds` leaf is replaced by its composed form, still branded,
before any driver sees it:

1. `canReadObject(P, caller)` false, a throw, or a service that exposes neither it nor `explain` ⇒ `$in: []`, FALSE on
   every driver (the identity the relation lowering already relies on). The caller sees nothing of P.
2. otherwise `scope = getReadFilter(P, caller)`: `undefined` ⇒ no row restriction; the deny sentinel
   (`packages/plugins/plugin-security/src/rls-compiler.ts#RLS_DENY_FILTER`) ⇒ `$in: []`; any other filter is run
   through the same lowering P's own direct read runs (comparand doors, relation lowering, the shared temporal lowering)
   so the driver receives a lowered scope, and is marked `'policy'` with
   `packages/spec/src/data/filter-subtree-provenance.ts#markFilterSubtreeProvenance`, so a driver's refusal diagnostic
   withholds its operands exactly as it does for an injected RLS predicate.
3. The composed leaf carries `{ object: P, scope }`. **The tenant wall is not composed here**: the driver applies its
   own tenant scope to the subquery's table with the outer read's options (D3). The engine never re-derives it.
   (Amended 2026-12-20, below: a planned leaf whose related read is walled otherwise also carries that read's tenant
   scope, and the driver walls with it.)

The engine asks the registered `ISecurityService` the way the analytics door does — both halves, every request, nothing
memoised across requests (the `getReadFilter` contract's own rule). An uncomposed leaf reaching a driver (a direct
driver call that bypassed the seam) is refused by the driver as uncomposed: fail closed, never evaluated as "no
restriction".

> **Note (2026-12-08, [#38842](https://github.com/objectstack-ai/objectstack/issues/38842); contract review
> [`7343336052`](https://github.com/objectstack-ai/objectstack/pull/39124#issuecomment-7343336052) of PR
> [#39124](https://github.com/objectstack-ai/objectstack/pull/39124), N4) — D2 describes the leaf a read rule writes;
> the engine builds two other leaves without asking the security service, and the capability bit has five readers.**
> Four sentences of this record no longer describe `main` as they stand. No decision changes, and each is left as
> written. They fall under two heads.
>
> **How a leaf is composed.** D2 above says "every `ReadableIds` leaf is replaced by its composed form", and composes
> that form from `canReadObject` and `getReadFilter`. The [TL;DR](#tldr) says "ObjectQL composes the leaf from
> `canReadObject`, `getReadFilter` and nothing else". Both hold for the leaf a read rule writes, `ReadableIds.of(P)`,
> which is the leaf of D4's consumers and of D5's seventh: the executor boundary composes it from the security service's
> two answers (`packages/objectql/src/engine-readable-ids-permission-formula.ts#readableIdsScopeOf`). On `main` the
> engine builds two leaves that it does not compose that way.
>
> - **A planned leaf**: the nested-relation lowering's, `planReadScope`'s and the analytics dimension's (the note of
>   2026-12-02 under D3, and the notes after it). The executor boundary asks the security service nothing about its
>   parent (`packages/objectql/src/relation-semi-join.ts#isPlannedRelationLeaf`,
>   `packages/objectql/src/engine-readable-ids-permission-formula.ts#composeReadableIdsChain`). Its scope is the final
>   `where` of the related object's own read, planned as the caller. That read runs its whole pipeline up to the driver
>   call, so the caller's grant on the related object is judged there, and the row scope the pipeline injects is in the
>   `where` the leaf carries, beside the condition. At the boundary the leaf is composed with that scope. Where that
>   scope is the deny sentinel it is `$in: []`. Where the outer read's driver options are not the planned read's own, a
>   `$in` comparand becomes the ids the caller reads, under the cap, and an analytics dimension is declined
>   (`packages/objectql/src/relation-semi-join.ts#plannedRelationLeafVerdict`).
> - **The leaf of the closed-state line probe**
>   ([ADR-0162](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md) D4, and D6
>   for a delete's cascade). The engine composes it itself, with the master's closed predicate as its scope, and hands
>   it to the driver directly, in an existence probe, at two doors. D4's door judges a predicate update or delete, and
>   its probe is of the lines the write matches
>   (`packages/objectql/src/closed-state-lock.ts#judgeClosedStatePredicateWrite`). D6's door judges the set a delete's
>   cascade removes, and its probe is over the ids of that set
>   (`packages/objectql/src/closed-state-lock.ts#judgeClosedStateCascadeSet`). At neither door does the leaf pass the
>   executor boundary, and the security service is asked nothing for it. The probe serves no row: its one answer is
>   whether one of those rows hangs under a closed master. D2's last sentence is untouched, because this leaf reaches
>   the driver composed.
>
> **Who reads the capability bit.** The Status entry of 2026-11-17 says "The engine reads it for author-written
> conditions only". The note of 2026-11-17 under D3's refusal bullet says that bullet "no longer holds for two
> author-written conditions", and gives the engine's reading of the bit for those two alone. One function reads
> `DriverCapabilities.readableIdsLeaf` (`packages/objectql/src/relation-semi-join.ts#driverCompilesReadableIdsLeaf`),
> and on `main` the engine asks it in five places.
>
> - The two refusals those sentences name, each a 400 before any read:
>   `packages/objectql/src/relation-filter-lowering.ts#relationReadDriverRefusal` and
>   `packages/objectql/src/relation-group-join.ts#relationGroupDriverRefusal`.
> - `packages/objectql/src/relation-semi-join.ts#relationSemiJoinServes`, which chooses between a planned leaf and the
>   id read, and refuses nothing.
> - `packages/objectql/src/engine-query-lowering.ts#planReadScope`, which refuses `INVALID_FILTER` / 400 before anything
>   is planned or read (`packages/objectql/src/relation-semi-join.ts#readScopeDriverRefusal`). It scopes a column that
>   is not a declared relation, for in-process code, so it is neither of the two author-written conditions.
> - `packages/objectql/src/closed-state-lock.ts#lineProbeServes`, which chooses the line probe above, at both doors.
>   Where it answers no, a driver that does not declare the bit among the cases, D4's door answers the lock from the
>   write's own read of its matched rows, as ADR-0162 D4 says, and D6's door from a read of the foreign keys of the rows
>   in its set.
>
> So "for author-written conditions only" and "two" say too little: two of the five readers choose between two ways to
> answer and refuse nothing, and a third refusal stands on the bit. What those sentences decide stands. The ⛔ is lifted
> for this one bit and the engine's own readers of it, and D3's envelope for a leaf that reaches a refusing driver is
> unchanged.

**Amended 2026-12-20 — step 3: a joined table is walled by its own read's tenant scope** (the maintainer's ruling
[`7303153207`](https://github.com/objectstack-ai/objectstack/issues/34157#issuecomment-7303153207) on
[#34157](https://github.com/objectstack-ai/objectstack/issues/34157), 2026-12-01, 「写进正式约定,不加急」).

- **The rule.** The table a composed leaf's subquery reads is walled by the tenant scope that a read of that table
  carries. It is ⛔ never walled by the outer read's options merely because they are the outer read's. Where the two
  scopes are one, the outer read's options are that scope and nothing moves. That is every leaf of the same tenancy
  class as the read that holds it, the case step 3 was written for.
- **What the leaf carries.** A planned leaf (the notes of 2026-12-02 and 2026-12-08 under D3,
  `packages/objectql/src/relation-semi-join.ts#planRelationSemiJoinLeaf`) is built from a related read that ran as the
  caller and stopped at its driver call, so the engine holds that call's driver options. Those options and the outer
  read's may differ in the tenant scope and in no other key that can change a row
  (`packages/objectql/src/relation-semi-join.ts#sameReadDriverOptions` compares the rest). Where they do, the composed
  leaf carries the related read's tenant scope beside `object` and `scope`. The contract point, on
  `packages/spec/src/data/readable-ids.ts#ComposedReadableIds`, is one optional field. When present, it is the whole of
  the related read's tenant scope: the `tenantId` and `tenantIds` that read's driver call was given, as `DriverOptions`
  names them, both absent where that read carries none (a platform-global related object). When absent, the leaf is
  walled as the statement that holds it is walled. For a leaf in the outer `where` that is the outer read's options.
  For a leaf inside a composed scope (D6's nested chain, the planned scope of a second or third hop) it is the
  enclosing leaf's wall. The engine still derives no wall of its own: the scope is copied from the related read's own
  driver call, as its `where` is. The field's name and the signature of `ReadableIds.compose` are settled in the spec
  change and reviewed there. Until that change lands, the spec's sentence "with the outer read's options" describes
  `main`.
- **Where the engine carries it.** `packages/objectql/src/relation-semi-join.ts#relationSemiJoinServes` keeps the id
  read, up front, for a pair of different tenancy classes
  (`packages/objectql/src/engine-driver-options.ts#isDriverTenantScopedSchema`) under a posture that walls
  organizations (`packages/spec/src/security/tenancy-posture.ts#postureEnforcesWall`). That test gives way to the
  driver's declaration (D3, as amended below). At the executor boundary,
  `packages/objectql/src/relation-semi-join.ts#plannedRelationLeafVerdict` composes a planned leaf whose options differ
  in the tenant scope alone, with the carried scope. Every other fallback the notes under D3 name keeps the id read and
  its cap: a related object of D5's classes, one with an `afterFind` hook, a related read that never reached its own
  driver call, options that differ in any other key, and a driver that compiles no leaf. A **federated related
  object** (ADR-0015 `external`) keeps the id read and the cap too, by the seat's ruling on finding S3 of PR
  [#33652](https://github.com/objectstack-ai/objectstack/pull/33652) (its option A; #34157 is that finding's option B).
- **What it does not move.** A leaf that a read rule writes (`ReadableIds.of(P)`: D4's consumers, D5's seventh, D7's
  eighth) is composed from the security service and has no related read of its own. It carries no scope under this
  amendment and is walled as D3 says. Whether such a leaf ever reads a table of the other tenancy class under an
  organization wall is not measured; a reading that finds one is its own card, under this rule. The closed-state line
  probe keeps its own tenancy-class test (`packages/objectql/src/closed-state-lock.ts#lineProbeServes`).
- ⛔ **No route around the contract** (the ruling record: "A bypass route stays rejected"). The related read's tenant
  scope reaches a driver only inside the composed leaf, never through a channel that no spec type names (the
  analysis's option B). The hop is not opened in one direction only (its option C, 「只放开一半」, not taken).

### D3 — Driver obligations: compile it, or refuse loudly — no capability bit

- **`driver-sql`** (`packages/drivers/driver-sql/src/sql-driver.ts#SqlDriver`) compiles the composed leaf in its filter
  compiler (`packages/drivers/driver-sql/src/sql-driver.ts#applyFilterCondition`) to
  `field IN (SELECT id FROM P_TABLE WHERE SCOPE AND TENANT)`, the subquery scoped by
  `packages/drivers/driver-sql/src/sql-driver.ts#applyTenantScope` with the outer read's options (amended
  2026-12-20, below: with the tenant scope the leaf carries, where it carries one). One statement, so
  `find`, `count` and `aggregate` agree by construction. `packages/drivers/driver-sqlite-wasm/src/sqlite-wasm-driver.ts#SqliteWasmDriver` and the local
  transport of `packages/drivers/driver-turso/src/turso-driver.ts#TursoDriver` inherit it.
- **The Turso remote transport** (`packages/drivers/driver-turso/src/remote-transport.ts#RemoteTransport`, an
  independent compiler) implements the same compilation: it serves a production deployment class and is SQL.
- **`driver-memory`** (`packages/drivers/driver-memory/src/memory-driver.ts`) implements it in process — read P under
  the composed scope, then member-test — unbounded because no parameter ceiling exists in process; it refuses
  multi-tenant boot (`packages/drivers/driver-memory/src/memory-tenancy-guard.ts`), so no tenant wall is owed.
- **`driver-mongodb`** (`packages/drivers/driver-mongodb/src/mongodb-filter.ts#translateFilter`) **refuses loudly**
  until a card measures the cost of a pipeline form (open item O3); an implementation later needs no amendment here.
- **The refusal** is one envelope on every driver (ADR-0112): status 500, `INTERNAL_ERROR`, a message naming the
  driver, the leaf and the remedy, logged at `error` once per driver — a composition fault, not an author error, so
  ⛔ not `INVALID_FILTER`. A consumer does not catch it into its deny-all sentinel: the read fails and says why
  (prefer failing to falling back). ⛔ No `DriverCapabilities` bit returns: the 17.0.0 rationale stands — a bit the
  engine does not consult is inert — and here the driver answers by compiling or refusing, so there is nothing to read.

  > **Amendment note (2026-11-02, [ADR-0147](./0147-membership-scoped-rls-lowers-to-an-engine-internal-org-member-semi-join-leaf.md) — #29360).**
  > For `ReadableIds` this bullet stands as written. ADR-0147 (Proposed) revisits it for its own leaf only. There a
  > refusal is excluded, because it would fail every `sys_user` read on a driver that does not compile it. So the
  > engine consults a driver declaration to choose between the compiled leaf and the exact-array floor before the call.
  > A declaration the engine consults is not the inert bit the 17.0.0 rationale removed.

  > **Amendment note (2026-11-17, #33876).** For every consumer this bullet stands as written: its leaf still
  > reaches a refusing driver and is refused there in this envelope. It no longer holds for two author-written
  > conditions, where a 500 from inside the driver is the wrong answer because the author can rewrite them: a
  > nested-relation condition beneath a single-valued relation on a read verb
  > (`packages/objectql/src/relation-filter-lowering.ts#relationReadDriverRefusal`, which the nested-relation lowering
  > and the engine's filter judge both call) and an analytics dimension through a lookup
  > (`packages/objectql/src/relation-group-join.ts#relationGroupDriverRefusal`). For those the engine reads
  > `DriverCapabilities.readableIdsLeaf` (`packages/objectql/src/relation-semi-join.ts#driverCompilesReadableIdsLeaf`)
  > and refuses with a 400 before any read on a driver that does not declare it. The bit has readers in the same
  > change, so it is not the inert bit the 17.0.0 rationale removed.
- The leaf joins the per-driver conformance case-sets, so a driver that compiles it is measured and one that refuses
  is recorded as refusing.

> **Amendment note (2026-11-17, [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) — ruling record [`6942854600`](https://github.com/objectstack-ai/objectstack/issues/33787#issuecomment-6942854600) on #33787).**
> The refusal bullet's "⛔ No `DriverCapabilities` bit returns" is revisited for ADR-0155's leaf alone, as ADR-0147
> (Proposed) revisits it for its own. Under ADR-0155's ②, ruled R2 for the storage that cannot run that leaf, a driver declares
> whether it evaluates such leaves, and the declaration is read up front: on an object whose evaluator does not
> declare it, the producer writes no share arm and share grants are refused as inert (ADR-0111 D7, as noted there).
> A leaf that still reaches a driver that cannot run it is refused in the refusal bullet's envelope (status 500,
> `INTERNAL_ERROR`, logged at `error` once per driver; ADR-0155's R1). The declaration's name is ADR-0155's O1, and
> where ADR-0147's declaration is the same one, it is built once (ADR-0155 D4). This note moves nothing this section
> says about `ReadableIds`. It records a decision that ADR-0155's execution cards will implement: until they land,
> `main` has no such declaration and no such leaf.

> **Note (2026-12-02, [#39080](https://github.com/objectstack-ai/objectstack/issues/39080) — PR
> [#39100](https://github.com/objectstack-ai/objectstack/pull/39100)) — a second engine path plans a `ReadableIds`
> leaf for a `$in` comparand.** The first is the nested-relation lowering
> (`packages/objectql/src/engine-query-lowering.ts#lowerRelationConditions`). For a condition beneath a single-valued
> relation on a read verb it may plan the related object's read: the read runs as the caller and stops at its driver
> call, and its final `where`, the condition and every scope its pipeline injected, becomes the scope of the leaf. The
> second is `ObjectQL#planReadScope(object, target, { where, context })`
> (`packages/objectql/src/engine-query-lowering.ts#planReadScope`): that same planned read, entered by the target's
> name, for a column of `object` that is not a declared relation. It answers the comparand, and its in-process caller
> places it. Its outcomes are a nested-relation condition's:
> - a planned leaf, where the subquery is provably the same read as the caller-run id read of `target`
>   (`packages/objectql/src/relation-semi-join.ts#relationSemiJoinServes`, `#planRelationSemiJoinLeaf`);
> - in every other case, D5.2's and D5.3's classes of `target` among them, the ids of `target` the caller reads, at
>   most `RELATION_FILTER_ID_CAP` (1,000). They are read at the call, or at the executor boundary when a planned leaf
>   meets a read whose driver options are not the planned read's own. Past the cap the answer is a refusal,
>   `INVALID_FILTER` / 400, never a cut-off list (`packages/objectql/src/relation-semi-join.ts#readScopeCapError`);
> - a refusal, `INVALID_FILTER` / 400, before anything is planned or read, when the driver of `object` does not
>   declare `DriverCapabilities.readableIdsLeaf` (`packages/objectql/src/relation-semi-join.ts#readScopeDriverRefusal`);
> - `OBJECT_NOT_FOUND` when `object` is not registered.
>
> Nothing a request can write changes. The leaf is D1's, under D1's brand, and the method adds no operator and no
> wire key. A JSON or spread copy of the leaf loses the brand and is refused `INVALID_FILTER` / 400, as D1 says. In a
> write verb's `where` the leaf is refused in D3's envelope (`INTERNAL_ERROR` / 500). The member is public on the
> exported `ObjectQL` class, for in-process callers. `packages/spec/src/contracts/objectql-engine.ts#IObjectQLEngine`
> does not carry it, and `packages/objectql/src/index.ts` does not export its option types.
>
> D4's consumers and D5's seventh are another kind of use, and their count stands. There a read rule writes
> `ReadableIds.of(P)` and the engine composes it from the security service's answers (D2). For a planned leaf the
> executor boundary asks the security service nothing: the scope is the planned read's
> (`packages/objectql/src/relation-semi-join.ts#plannedRelationLeafVerdict`). So its caller places it in a read under
> the context it was planned under. The method was built for the comment read path of the list-page comments epic
> ([#39084](https://github.com/objectstack-ai/objectstack/issues/39084), under
> [#39077](https://github.com/objectstack-ai/objectstack/issues/39077)), whose column is the platform-stamped
> `sys_comment.record_id`. That path has not landed: on `main` at `1e87dc17e8` only tests call the method. This note
> records a use of the leaf and changes no decision, D1 to D6.

> **Note (2026-12-08, [#38842](https://github.com/objectstack-ai/objectstack/issues/38842); contract review
> [`7343336052`](https://github.com/objectstack-ai/objectstack/pull/39124#issuecomment-7343336052) of the note above,
> N1) — "a second engine path" counts the paths that place the leaf as a `$in` comparand; a third path plans the same
> leaf and places it elsewhere.** The note above names two callers of
> `packages/objectql/src/relation-semi-join.ts#planRelationSemiJoinLeaf`. A third is older than `planReadScope`: the
> analytics dimension through a lookup (`packages/objectql/src/relation-group-join.ts#planRelationGroups`), the second
> of the two conditions the note of 2026-11-17 above names. It plans the related object's own `aggregate`, as the
> caller, stopped at its driver call. Its leaf is no `$in` comparand: at the executor boundary it is handed to the
> driver, composed, as the related side of a join
> (`packages/objectql/src/relation-group-join.ts#relationGroupJoinsAtBoundary`). One rule answers the three at the
> boundary (`packages/objectql/src/relation-semi-join.ts#plannedRelationLeafVerdict`). Where that rule answers the id
> read, this path has no list to place: it declines the join, and its caller serves the dimension as it did before the
> join existed. So the count in the note above holds with its qualifier, "for a `$in` comparand". Without the qualifier,
> the engine plans this leaf on three paths. No decision changes.

> **Note (2026-12-08, [#38842](https://github.com/objectstack-ai/objectstack/issues/38842); contract review
> [`7343336052`](https://github.com/objectstack-ai/objectstack/pull/39124#issuecomment-7343336052) of the note above,
> N2) — a refusal from the read of `target` is an outcome too.** The outcomes the note above lists read as complete, and
> they are not. `planReadScope` reads `target` through the engine's own `find`, under the caller's context, whether that
> read is planned or run. A refusal from it is the method's answer, as it is a nested-relation condition's
> (`packages/objectql/src/relation-semi-join.ts#planRelationSemiJoinLeaf`). It is never turned into an empty comparand.
> Those pinned:
>
> - `PERMISSION_DENIED` for a caller with no read on `target`, with nothing read, and for a `where` that names a field
>   of `target` the caller cannot read
>   (`packages/plugins/plugin-security/src/comment-read-scope-semi-join.integration.test.ts`: "a member with no read on
>   the parent: the same answer as the two-step route — the parent read's own refusal, nothing read", and "a filter
>   naming a field the caller cannot read is refused PERMISSION_DENIED — never answered empty");
> - `OBJECT_NOT_FOUND` for a `target` that is not registered, as for `object`, and `INVALID_FILTER` / 400 for a `where`
>   whose comparand the read's doors refuse (`packages/objectql/src/engine-read-scope-leaf.test.ts`: "a refusal from the
>   target read is the answer: an unregistered target, a bad comparand, an unknown field", whose body holds the first
>   two).
>
> The sentence "Its outcomes are a nested-relation condition's" in the note above covered these by reference. Each is
> the refusal the two-step route's first read gives. No decision changes.

> **Note (2026-12-08, [#38842](https://github.com/objectstack-ai/objectstack/issues/38842); contract review
> [`7343336052`](https://github.com/objectstack-ai/objectstack/pull/39124#issuecomment-7343336052) of the note above,
> N3) — placing a planned leaf under the context it was planned under is its caller's duty, and nothing enforces it; one
> caller has landed.** The note above says of a planned leaf: "So its caller places it in a read under the context it
> was planned under." That sentence states an obligation, and the engine does not check it. At the executor boundary a
> planned leaf is matched to the outer read by driver options alone
> (`packages/objectql/src/relation-semi-join.ts#sameReadDriverOptions`: the tenant scope, the transaction, the timezone,
> and every other key that can change the rows a read returns). The caller of the outer read is not compared. So a leaf
> placed in a read made as another user of the same tenant is composed with the scope of the user it was planned for,
> and the id read it can fall back to runs as that user too. A planned leaf carries the planning caller's read scope of
> `target`, and a read that places it is scoped by it, whoever makes that read.
>
> What bounds this. Only in-process code can hold a planned leaf: the planned scope is kept by the leaf object's
> identity, in a map private to its module, so a copy of the leaf is not a planned leaf, and no request can spell one
> (D1, and the note above). The duty is therefore an in-process caller's: plan the comparand inside the request that
> places it, under that request's context, and keep it no longer. The nested-relation lowering and the analytics
> dimension plan and place within one engine call, under one context, and so meet it by construction.
>
> One sentence of the note above no longer describes `main`: "That path has not landed: on `main` at `1e87dc17e8` only
> tests call the method." The comment threads read has landed (PR
> [#39135](https://github.com/objectstack-ai/objectstack/pull/39135)), and it is the method's one caller outside tests.
> `packages/plugins/plugin-audit/src/comment-threads-query.ts#queryCommentThreads` plans the comparand once per request,
> under the caller's context, places it in the thread read under that same context, and keeps nothing between requests.
> It meets the duty. No decision changes.

**Amended 2026-12-20 — the compile sites wall the related table with the carried scope, and a driver declares that it
does** (ruling [`7303153207`](https://github.com/objectstack-ai/objectstack/issues/34157#issuecomment-7303153207) on
[#34157](https://github.com/objectstack-ai/objectstack/issues/34157), as under D2).

- **The three compile sites.** Where a composed leaf carries a tenant scope (D2, as amended), each site below compiles
  the subquery's table under that scope. Each also compiles under it the leaves inside the leaf's scope that carry none
  of their own. Where a leaf carries no scope, each site compiles as it does today.
  - `driver-sql`'s subquery (`packages/drivers/driver-sql/src/sql-driver-internal-helpers.ts#readableIdsSubquery`),
    which `driver-sqlite-wasm` and Turso's local face inherit.
  - The Turso remote face (`packages/drivers/driver-turso/src/turso-driver.ts#toRemoteWhere`). The semi-join's wall is
    resolved from the carried scope by the same chokepoint
    (`packages/drivers/driver-turso/src/turso-driver.ts#remoteTenantScope`), and the transport still decides nothing
    about the wall.
  - The derived table of the analytics relation group join
    (`packages/drivers/driver-sql/src/sql-driver-aggregation.ts#AggregationFacet`), compiled as the subquery is. An
    analytics dimension through a lookup across tenancy classes is joined in one statement instead of declined (the
    analysis's Q3, option A, in scope).

  `driver-memory` owes no tenant wall (above) and does not move. `driver-mongodb` and OData compile no leaf and keep
  the refusals the notes of 2026-11-17 give them.
- **The declaration, fail closed.** A driver declares, in `DriverCapabilities` beside `readableIdsLeaf`, that its filter
  compiler walls a composed leaf's table with the scope the leaf carries. The key is settled in the spec change and
  reviewed there. The engine reads the declaration before it plans. On a driver that does not declare it, a hop whose
  two reads differ in the tenant scope keeps the id read and the cap, as on `main`. That choice is made up front, ⛔
  never by catching a refusal (D5). A leaf that carries a scope can still reach a driver that does not honour it: a
  direct driver call, or a driver that predates the field. Such a driver refuses it in this section's envelope (status
  500, `INTERNAL_ERROR`, logged at `error` once per driver). ⛔ It never compiles the leaf under the outer read's
  options: where the outer read carries no tenant scope, that reads the related table across every organization. So
  the field is shaped so that a driver that does not know it cannot read the leaf as `{ object, scope }` alone; the
  device is settled with the key. The 2026-11-17 lift ("one bit and the engine's own readers of it, and nothing
  else"), extended once by D7.4, is extended to this declaration and its engine readers, and to no other. D7.4's "no
  second bit is added" spoke for D7's reading alone; this is a second declaration, on this ruling. A declaration the
  engine reads before it plans is not the inert bit the 17.0.0 rationale removed.
- **The cap.** Once the spec, engine and driver changes land, a single-valued hop across tenancy classes under a
  posture that walls organizations is one statement on a declaring driver, with no id cap.
  `packages/objectql/src/relation-filter-lowering.ts#RELATION_FILTER_ID_CAP` no longer bounds it, in a nested-relation
  condition or in `planReadScope`. A federated related object keeps the cap (D2, as amended).
- **The conformance test.** The leaf's per-driver case-sets (the last bullet of this section) gain cases that pin, on
  SQLite and PostgreSQL for `driver-sql`, and on the Turso remote face:
  - both tenancy directions under a posture that walls organizations: an organization-scoped object filtered through a
    platform-global one, and a platform-global object filtered through an organization-scoped one. Each is pinned on
    `find` and `count`, and on `driver-sql`, which compiles the group join, on the analytics dimension;
  - the two-step route's rows as the oracle: the related ids read as the caller under the related read's own wall, then
    `$in`. The leaf serves the same rows past 1,000 related matches, and `count` and `total` equal them;
  - fixtures that tell the walls apart. Where the outer read carries no tenant scope, the related table holds matching
    rows of a second organization, which a subquery walled with the outer read's options would admit. In the other
    direction, the platform-global related table answers the same rows to callers of two organizations;
  - a second hop beneath a carried scope, walled by it;
  - the same tenancy class, unchanged: no scope carried, and the statement as before;
  - a driver that does not declare the honouring. The engine keeps the id read, with its reads and the cap pinned, and
    the leaf handed to that driver directly is refused in this section's envelope, never served.

  Each compile site's cases turn red when that site walls with the outer read's options.

### D4 — The six consumers emit one leaf per parent object, and no pre-scan

- **The activity stream and the compliance ledger** keep
  `packages/plugins/plugin-audit/src/parent-record-read-gate.ts#computeParentRecordFilter` as the one mechanism and
  replace its body: the parent objects are enumerated from the metadata registry (every registered object outside
  `packages/plugins/plugin-audit/src/audit-writers.ts#AUDIT_EXCLUDED_OBJECTS` and outside the gated object itself);
  for each, one branch `{ object_name: P, record_id: { $in: ReadableIds.of(P) } }`, ANDed into the read's `where` as
  today. Rows naming no parent, a non-machine name, an unregistered object, the gated object itself, or a parent that no
  longer exists are excluded exactly as today (the subquery finds no such id). The ledger's outside class becomes a
  plain predicate on its own columns, and its exemption capability is decided before anything, unchanged.
- **Comment threads, reactions and attachments** take the same shape over their own pointer pairs, after the activity
  gate's switch has proven the leaf.
- **The withheld-update rule** cannot be pushed as it stands: it judges the stored `{ old, new }` change inside the
  `metadata` text column of `packages/plugins/plugin-audit/src/objects/sys-activity.object.ts#sys_activity`
  (`packages/plugins/plugin-audit/src/activity-field-redaction.ts#isWithheldOnlyUpdate`). So `sys_activity` gains a
  writer-stamped column, **`changed_fields`** — the key set of the
  recorded change, stamped by the CRUD mirror from the same `packages/plugins/plugin-audit/src/audit-writers.ts#diff`
  that composes the change — and the rule becomes a predicate: an update row with a non-empty `changed_fields` none of
  whose members this reader is served is withheld. Stored rows are **backfilled** from their `metadata.old` /
  `metadata.new` keys by one idempotent stored-row migration in the shape of
  `packages/plugins/plugin-audit/src/stored-metadata-body-migration.ts#migrateStoredMetadataBodyCopies` (the object is
  `managedBy: 'append-only'`, so the backfill goes through the migration door, never the CRUD write path). A row the
  backfill cannot judge keeps the fail-closed answer it has today.

### D5 — Two classes stay on the bounded fail-closed probe, by name; the delegated caller composes (amended 2026-10-21)

Each of the two remaining classes is recognised by the engine, which **refuses to compose a leaf for it** (loud, as D3's
envelope), and routed by the consumer to today's probe before the leaf is written. ⛔ No silent fallback: the probe is
chosen up front, never reached by catching a refusal.

1. **A delegated (on-behalf-of) caller** (ADR-0090 D10) — **composed, not refused** (amended 2026-10-21; as accepted
   this class was refused "until the intersection reaches `getReadFilter`", and it has). The engine's boundary
   (`packages/objectql/src/engine.ts#composeReadableIdsAtBoundary`) asks both halves — `canReadObject` and
   `getReadFilter` — with the delegated context exactly as it stands, `onBehalfOf` intact, and composes what it is
   answered; it reads no delegation link of its own
   (`packages/objectql/src/engine.ts#refuseUncomposableReadableIdsClasses` judges the two classes below and nothing
   about the caller). The security service answers each half for the delegated principal, which under ADR-0090 D10 is
   the INTERSECTION of the principal's leg and the delegator's: `canReadObject` already intersected the object half;
   `packages/plugins/plugin-security/src/security-plugin.ts#getReadFilter` now answers the row half through
   `packages/plugins/plugin-security/src/security-plugin.ts#computeDelegatedReadFilter`, the six layers the engine
   middleware chain ANDs into a delegated `find` of P — the principal's RLS and `controlled_by_parent` derivation, the
   delegator's two (over the context `packages/plugins/plugin-security/src/explain-engine.ts#resolveDelegatorContext`
   rebuilds), and plugin-sharing's visibility filter under each identity at its own depth. So a delegated read through
   the leaf serves exactly the rows a delegated direct read of P serves (measured: `find`, `count`, one statement per
   read, the parent inside the subquery). The closed doors are the chain's: a delegator who does not exist, one the
   parent object does not admit, a principal that resolves no set, and any resolution failure answer `false` or the
   deny sentinel, and the leaf is `$in: []`. ⛔ The engine derives no second intersection: it has one context, the
   delegated one, and the delegator's grants are the security service's to resolve. The six consumers' up-front
   `'delegated-caller'` probe routing (D4) is now a residue of the refusal, retired per consumer on its own card.
2. **A parent whose rows are narrowed by an object-scoped read middleware** (`packages/objectql/src/engine.ts#registerMiddleware`
   with an `object`): `sys_attachment`, `sys_comment`, `sys_comment_reaction`, `sys_approval_request`, and the two
   gated objects themselves. Their WHERE is built at read time and is no part of `getReadFilter`, so a leaf over them
   would be WIDER than a direct read. Over-inclusion (a redaction-only middleware) costs the bound; under-inclusion
   costs a leak; the rule errs to the bound.
3. **A federated parent**: P bound to a different datasource than the gated object
   (`packages/objectql/src/engine.ts#resolveDatasourceBinding`). No driver evaluates a subquery across two of them.
   ⚠️ This includes every parent of `sys_activity` on a deployment that registers the `telemetry` datasource
   (ADR-0057 §3.6, `packages/objectql/src/engine.ts#LIFECYCLE_DATASOURCE`): there the leaf serves consumer 1 nothing,
   and letter C's loud bound is what that deployment class has. Recorded as a limit, not solved.

**The seventh consumer routes nothing to a probe (2026-10-22, #24932 — the plugin-security switch, ruling Q1 C / Q2 A
[`6329027469`](https://github.com/objectstack-ai/objectstack/issues/24932#issuecomment-6329027469)).**
`controlled_by_parent`'s read derivation (`packages/plugins/plugin-security/src/security-plugin.ts#computeControlledByParentFilter`)
answers the leaf for EVERY `controlled_by_parent` object, with no up-front routing to a bounded id list, because the two
classes above cannot occur for its master: the boot **refuses** a `controlled_by_parent` detail whose master is bound to
another datasource (D5.3) or narrowed by an object-scoped read middleware (D5.2) — `ObjectQLPlugin`, on
`kernel:bootstrapped`, `INVALID_METADATA` / 422 ([#25144](https://github.com/objectstack-ai/objectstack/issues/25144),
PR [#25166](https://github.com/objectstack-ai/objectstack/pull/25166)). "Refuses at boot" is the accurate form: the
refusal judges the artifacts present at boot, and an artifact registered later (the `manifest` service,
`metadata:reloaded`) is admitted, its detail then answering this record's D5 refusal at read, never a wrong row set; no
public entry reaches that path today, and the engine lane re-measures it now that the leaf is written on every read. The
plugin's own two guards stay: a metadata cycle and a chain past `CBP_MAX_CHAIN_DEPTH` answer zero rows from a
registry-only walk, made before the leaf is written, so this record's cycle and depth refusals are never reached for a
declared chain; the two bounds are one cut.

### D6 — What ADR-0055 and ADR-0056 now say

ADR-0055's row (a) is reversed **for this one leaf and nothing else**: the leaf is composed by the engine from the
compiled output of the RLS compiler, whose closed pushdown form set (historically four, broader today), `rlsMembership`
IN-form and deliberate lack of a subquery form are unchanged
(`packages/plugins/plugin-security/src/rls-compiler.ts#RLSCompiler`, `#compileExpression`: a subquery shape compiles to
`null` and fails closed). §2's mechanism (b) for
`controlled_by_parent` stands, set-size ceiling included; whether that id set becomes a seventh consumer was ⛔ not
decided here (as accepted; decided 2026-10-21 by ruling B, and landed 2026-10-22 by the plugin-security switch,
#24932 — ADR-0055's own amendment of that date retires its mechanism (b) and the ceiling; D5's seventh-consumer note
records the routing). ADR-0056's non-goal stands as written for the compiler and is revisited only as the engine-side leaf.
Each record carries one pointer to this one, landed with this record — ADR-0055's status line, ADR-0056's non-goal
bullet; nothing else in either moves.

**Amended 2026-10-21 — O5 is decided, by the maintainer's ruling
[`6303721609`](https://github.com/objectstack-ai/objectstack/issues/24932#issuecomment-6303721609) on
[#24932](https://github.com/objectstack-ai/objectstack/issues/24932) (letter B), recorded here verbatim:**

> O5 is answered yes, in the end-state form. `controlled_by_parent` becomes the seventh consumer of the engine-internal
> semi-join leaf, once for every shape: the engine first composes the leaf for a delegated (on-behalf-of) caller (the
> exit condition D5.1 itself names) and for a nested master chain; then plugin-security switches the caller, the
> delegator intersection and `getReadFilter` in one change, and the id-list pre-scan retires.

The order the ruling binds: the delegated composition (D5.1 as amended, this revision's card), then the nested master
chain (a leaf inside a composed scope is composed; its own `domain:engine` card), then the plugin-security switch,
"which in the same Tier H edit corrects ADR-0055's 'cached within the request' sentence to what the code does". Two
things the ruling ⛔ does not take: an interim with two spellings of one scope, and "interim removal of the predicate for
an unrestricted master scope: it would expose rows with a null or dangling foreign key (measured)". ADR-0055 §2's
mechanism (b) therefore stands until the switch lands, and ADR-0055's own text moves only in that switch's edit, never
here.

**Amended 2026-11-15 — the second of the two things above that the ruling ⛔ does not take is lifted for one reader
class and nothing else, by the maintainer's re-ruling 「只对管理员去掉」 (drop the chain for administrators only):
ruling record [`6893666857`](https://github.com/objectstack-ai/objectstack/issues/33696#issuecomment-6893666857) on
[#33696](https://github.com/objectstack-ai/objectstack/issues/33696), 2026-11-15T11:31Z, replacing record `6893097935`.
Its bullets that bind this record, verbatim:**

> - The parent chain is dropped only for a reader who holds view-all on the detail AND whose every master hop answers
>   unrestricted (the engine's per-hop scope, not `hasSuperuserReadBypass`), with a required master FK. That reader sees
>   null and dangling-FK rows inside its own tenant wall, consistent with #30905 ruling A. Every other reader, members
>   included, keeps the chain unchanged.
> - This deliberately lifts #24932 ruling B item 4 and ADR-0139 D6's ⛔ for that reader class only. **The PR must not
>   land before the ADR-0139 status-line amendment** (citing this record; ADR-0055's 10-22 note in step) merges. That
>   amendment is a docs/adr/** card for the skills lane, which the seat files.
> - Multi-tenant deployments: a tenant admin's master scope is the tenant wall, so it is not unrestricted. No speed-up
>   there, by design; widening that is a separate decision.

What moves is the second of those two things, item 4 of ruling `6303721609`, and only for the reader the first bullet
names, all three conditions together. A reader who meets part of them keeps the predicate: a member whose master hops
are unrestricted but who holds no view-all on the detail, and a holder of view-all on the detail with a restricted
master hop. The first (an interim with two spellings of one scope) stands as written. The 2026-10-21 sentence
"ADR-0055's own text moves only in that switch's edit, never here" kept ADR-0055 out of that edit and in the switch's,
its 2026-10-22 amendment; this edit does carry an ADR-0055 note, and the reason is the ruling's own order — "citing this
record; ADR-0055's 10-22 note in step". That note states the row rule beside ruling A of #30905. The record's two other
bullets (pins, a release note) bind the code card and are not restated here. This amendment implements nothing: the
change is #33696's, and by the ruling it lands only after this amendment merges.

### D7 — The eighth consumer: a task or a note is read through its primary record (added 2026-12-11)

**The ruling, verbatim.** Item 3 of the rulings of 2026-12-11 on
[#35947](https://github.com/objectstack-ai/objectstack/issues/35947), record
[`7624264826`](https://github.com/objectstack-ai/objectstack/issues/35947#issuecomment-7624264826):

> Visibility — he asked 「能看客户的人,要不要也能看挂在这个客户上的任务和备忘? 这个是不是不合理？」 and chose 「能看，不设私有开关」: a task
> or note with a primary record is readable by anyone who can read that record; edit stays with the creator and assignee
> (task) or creator (note); a task or note with no record stays private. On a creation-time hint:
> 「新建时界面上会提示一句。 不需要吧」 (none). The 2026-11-24 ruling 「任务和备忘并不应该影响原始记录的权限。」 stands literally; its
> restatement above ("neither grants nor derives access") is narrowed to: no grant, derived read allowed.

The primary record is the pointer pair `object_name` + `record_id` that
[#40886](https://github.com/objectstack-ai/objectstack/issues/40886) adds to both objects, both set or neither. No
`sharingModel` value says "its creator or assignee, or a reader of that record"
(`packages/spec/src/data/object.zod.ts#sharingModel`: `controlled_by_parent` takes one `master_detail` master and derives
the write side with the read), and no sharing-rule recipient names "whoever may read record R"
(`packages/spec/src/security/sharing.zod.ts#ShareRecipientType`). The leaf this record declared is the fit. So the two
objects stay `sharingModel: 'private'` (`packages/platform-objects/src/work/sys-task.object.ts#SysTask`,
`packages/platform-objects/src/work/sys-note.object.ts#SysNote`), and their private read scope gains one arm per parent
object P:

`{ object_name: P, record_id: { $in: ReadableIds.of(P) } }`

It is D1's leaf under D1's brand, composed as D2 says from `canReadObject` and `getReadFilter` of P. The record's own
grant, sharing, RLS and tenant wall therefore decide who reads through it, and no second derivation of "may read the
record" exists. The consumer's home is `@objectstack/plugin-sharing`. The seven consumers before it AND a leaf into a
read and can only remove rows. This one ORs a leaf beside the owner match and can only add rows, which is why the six
points below are settled here and not left to the card that builds it. Nothing an author can write changes: no
operator, no `sharingModel` value, no recipient type and no object key is added, and no other object gains the arm.

1. **Where the arm lives: the sharing layer's read scope, ⛔ never an object-scoped read middleware.** The arm is one
   more disjunct of the `$or` that `packages/plugins/plugin-sharing/src/sharing-service.ts#buildReadFilter` answers for
   a private object, beside the owner match, the queue match, the share-grant leaf and the pending-approval ids. Every
   read built from that answer carries it: the sharing middleware's `where`
   (`packages/plugins/plugin-sharing/src/sharing-plugin.ts#buildSharingMiddleware`), and what
   `packages/plugins/plugin-security/src/security-plugin-read-filter.ts#getReadFilter` answers for the two objects. So
   every surface that reads them through the engine (the data API, MCP, AI, search, analytics) is served by that one
   scope, and ⛔ no surface gets a rule of its own. The tenant wall, the object-level grant and authored RLS still AND
   with it. A middleware registered for `sys_task` would make it a parent of D5.2's class: comments, reactions,
   attachments and activity on a task would fall back to the bounded probe, and boot would refuse a
   `controlled_by_parent` detail mastered by it. In the sharing layer the two objects stay composable parents, and a
   comment on a task is read in one statement, through a leaf inside a composed scope (D6, the nested chain). A leaf
   inside an `$or` has a precedent, the optional-master arm of
   `packages/plugins/plugin-security/src/security-plugin-cbp-read-filter.ts#computeControlledByParentFilter`.
2. **Cycle and depth: some objects are never parents, and that is judged before any arm is written.** The engine fails
   the whole read, `INTERNAL_ERROR` / 500, when a chain of read scopes returns to a parent already on it, or runs
   deeper than `packages/objectql/src/engine-readable-ids-permission-formula.ts#READABLE_IDS_MAX_CHAIN_DEPTH`
   (`packages/objectql/src/engine-readable-ids-permission-formula.ts#composeReadableIdsChain`). It fails the read the
   same way when any level of the chain names a parent of D5's two classes, which D7.3 takes. The parents of this
   consumer are data (D7.5): one member's pointer chooses them for every reader. None of the three refusals may
   therefore be reachable through the arm, or one task pointed at the wrong object would fail every read of tasks.
   Whatever a pointer names, these are never parents:
   - `sys_task` and `sys_note`, each for both objects. A task on a note and a note on a task would close the cycle in
     two hops.
   - Every object whose own read scope carries a leaf that leads back to either of them, at any depth. On `main` one
     other producer writes a leaf into a read scope, `controlled_by_parent` (the seventh consumer), so today this is a
     detail whose master chain reaches `sys_task` or `sys_note`. A later producer of a leaf inside a read scope joins
     this judgement in the change that adds it.
   - Every object whose chain of derived scopes, joined to the chains that read through `sys_task` or `sys_note`, would
     pass the depth bound. A declared `controlled_by_parent` chain may fill that bound on its own (D5: "the two bounds
     are one cut"); the arm puts it one scope deeper, and deeper again when the task is itself read as a parent.

   A row whose pointer names such an object derives nothing: it is read as a row with no primary record is. The
   judgement is a walk of the registry, the posture of
   `packages/plugins/plugin-security/src/security-plugin-cbp-read-filter.ts#controlledByParentChainRefusal`. It is made
   where the arm is built, ⛔ never by catching the engine's refusal, and against the registry as it stands for the
   read, so an object registered after boot (the `manifest` service, `metadata:reloaded`) is judged like any other.
   Boot (`kernel:bootstrapped`, where `packages/objectql/src/engine.ts#findUnservableControlledByParentMasters` already
   screens the seventh consumer's masters) reports the excluded objects once, by name, and refuses nothing: a detail
   mastered by `sys_task` is legal metadata, and only the derivation through it is withheld. The invariant, for this
   point and D7.3 together: no read is refused for a cycle, a depth or a parent class of D5 that this consumer
   introduced.
3. **D5's two parent classes derive nothing, at any level of the chain.** A parent narrowed by an object-scoped read
   middleware (D5.2) and a parent bound to another datasource than the task's or note's own (D5.3) get no arm. The
   engine would refuse a leaf over either, so the class is read up front, from the registrations and the bindings
   alone, as `packages/plugins/plugin-audit/src/parent-record-read-gate.ts#planParentReads` reads it for the gates, and
   the arm is not written. A parent whose scope chain reaches an object of D5.2 or D5.3 gets no arm either. The engine
   judges the two classes again at every level of a chain, the datasource always against the object the read is of
   (`packages/objectql/src/engine.ts#refuseUncomposableReadableIdsClasses`, the first step of
   `packages/objectql/src/engine-readable-ids-permission-formula.ts#composeReadableIdsChain`), and a nested refusal
   fails the whole read as a cycle does. Boot refuses a `controlled_by_parent` detail over such a master, but it judges
   the artifacts present at boot (D5, the note on the seventh consumer): a detail registered later is admitted, and one
   task pointed at it would fail every sharing-scoped read of tasks. So the walk of D7.2 reads the class of every
   object on the parent's chain, not of the parent alone, where the arm is built and against the registry, the
   registrations and the bindings as they stand for the read. A parent that
   cannot be classified, or whose chain cannot be, gets no arm either. ⛔ No bounded probe stands in: a probe is cut at
   its bound, and a cut list inside a widening arm is a silently short answer, the defect this record removes. So a
   task on a comment, an attachment, an approval request, an activity row or a record of a federated object, or on a
   detail whose chain reaches one of those objects, is read as it was before this amendment: by creator, assignee and
   share. Boot's report (D7.2) names these objects too. Recorded as a limit, as D5.3 is.
4. **A driver that does not compile the leaf: the arm is omitted, and the object stays private there.** Where the
   driver that stores `sys_task` or `sys_note` does not declare `DriverCapabilities.readableIdsLeaf` (MongoDB and OData
   today), no arm is written, and the two objects are read as they were before this amendment: by creator, assignee
   and share. D3 orders the opposite for a consumer ("refuse loudly", and ⛔ no fallback), and that rule does not carry
   over. The seven consumers narrow: without the leaf they have no true answer, and a quiet substitute is a short list.
   This one widens: without the arm the read is the object's complete private read, and a refusal would fail every
   read of tasks on that deployment, the creator's own included. ADR-0147's note under D3 excludes a refusal for
   `sys_user` on that ground, and ADR-0155's note there has the share arm's producer do the same ("the producer writes
   no share arm"). The choice is made up front from the declaration, ⛔ never by catching the driver's refusal, and boot
   says it once, naming the object and the driver. This is one more reading of the bit, and the first made for a
   producer outside the engine: the sharing layer asks the engine, which reads the bit where it reads it today
   (`packages/objectql/src/relation-semi-join.ts#driverCompilesReadableIdsLeaf`). The 2026-11-17 lift ("one bit and the
   engine's own readers of it, and nothing else") is extended to this reading and to no other, and no second bit is
   added. A leaf that still reaches a driver that cannot run it is refused in D3's envelope, unchanged.
5. **Which objects are parents: the names the pointers hold, not every registered object and not an opt-in.** The arms
   are built for the object names that the object's own `object_name` column holds as of the read, less the exclusions
   of D7.2 to D7.4. A name is a parent only when it is a registered object whose records the data door opens, the rule
   the gates apply (`packages/plugins/plugin-audit/src/parent-record-read-gate.ts#enumerateParentObjects`); any other
   name writes no arm. A superset of the held names is correct, because an arm for a name no row holds selects nothing.
   A subset loses rows. So the set is ⛔ never cut at a bound, and it is complete for the rows stored when it is
   obtained. A name first written while a read runs may be missing from that one read, which errs closed, and from no
   later one. A failure to obtain the set is a failure of the sharing scope, answered as one (the read fails, or
   `getReadFilter` answers its deny sentinel): ⛔ never the scope without its arms, served as the whole answer. The arm
   count is at most what D4's registry-wide enumeration already compiles for the activity gate, and in practice the few
   objects a deployment attaches work to. A read whose own `where` confines `object_name` may build only the arms it
   names, as the gates do (`packages/plugins/plugin-audit/src/parent-record-read-gate.ts#namedParentObjects`). How the
   names are obtained is O6. ⛔ No per-object switch: the ruling retired it, and an object's `relatedLists` decides what
   a page shows, never who reads a row.
6. **Who derives.** A member who holds read on the object derives through every record they may read. Beyond that:
   - **No grant.** The arm is a row scope beneath the object-level grant: a principal with no read on `sys_task` reads
     no task through any record. It gives nobody the record either. No leaf over `sys_task` or `sys_note` enters P's
     scope, pointing writes no share row, and a task's assignee who cannot read the record still cannot (the display
     rule of the 2026-11-24 record stands: "an unreadable target's name is not served"). That is
     「任务和备忘并不应该影响原始记录的权限。」, literally.
   - **The guest** is answered deny-all before any arm, unchanged.
   - **An EXTERNAL principal derives nothing.** [ADR-0099](./0099-posture-adjudicated-tiering-and-external-rung.md) D3
     and I7, as amended 2026-10-23, admit a closed list of channels for that rung: shares and share links, sharing
     rules, and held grants with their RLS. "A reader of the record" is none of them, and by the ruling's own words it
     is no grant. So no arm is written for an external principal
     (`packages/core/src/security/external-owd-floor.ts#isExternalAudienceContext`), who reads the tasks and notes it
     owns and those shared to it. Whether a portal user reads the follow-ups on a record shared to it is a decision of
     its own, and nothing here makes it (O7).
   - **A delegated (on-behalf-of) caller** composes under D5.1, with no rule added. Each leg's scope carries the arm,
     and the engine composes every leaf under the one delegated context, so the arm asks whether the record is readable
     to the principal and the delegator together. The answer is never wider than ADR-0090 D10's intersection. It is
     narrower in one corner: a row that one leg reads without the record (as creator, as assignee or by a share) while
     only the other leg can read the record. Recorded as a limit; it errs closed.
   - **A reader the sharing layer does not scope** (a system context, org-wide read depth) is unaffected.

**What stays.** Edit, delete and the assignee share read no pointer:
`packages/plugins/plugin-sharing/src/sharing-service.ts#buildWriteFilter`, `#checkEdit`, `#checkDelete` and
`packages/platform-objects/src/work/sharing-rules.ts#SYS_TASK_ASSIGNEE_SHARING_RULE` are untouched, and D1 keeps the
leaf off every write verb. A derived reader is a reader of the row and nothing more. What any reader of a record has
today follows: the row's comments, reactions, attachments and activity are read through consumers 1 to 6 with the task
or note as their parent, and the reader may comment, because commenting asks for read of the record. Attaching a file
asks for edit, and stays with the creator and assignee. There is no private switch, per row, per object or per
deployment, and no hint at creation. A row keeps its privacy by naming no record.

**Direction of failure.** The seven narrowing consumers fail closed by removing rows. This arm widens, so every closed
answer must leave it false, and each one the engine has does. `canReadObject` false, the deny sentinel, a throw and an
unregistered parent all compose `$in: []` (D2). A deleted or unreadable record is not among the ids. An unrestricted
parent scope still compiles to the ids that exist, so a dangling pointer derives nothing. A copy of the leaf that lost
its brand is refused, ⛔ never dropped (D1): dropped here, `{ object_name: P }` would stand alone inside an `$or` and
serve every task on P to every reader. The chain drop of the 2026-11-15 amendment removes only a required master's
leaf in an AND position, so it never touches this arm. `explain` judges the sharing scope at one record, in memory
(`packages/plugins/plugin-security/src/security-plugin-explain-access.ts#explainAccessForCaller`), and must give this
arm the verdict the read enforces ([ADR-0099](./0099-posture-adjudicated-tiering-and-external-rung.md) I4).

**Order.** This amendment declares and implements nothing.
[#40886](https://github.com/objectstack-ai/objectstack/issues/40886) adds the pointer pair, and
[#40887](https://github.com/objectstack-ai/objectstack/issues/40887) adds the arm, only after this amendment merges.
From that day the pair decides who reads a row, so it is written under #40886's rule: only by someone who may edit the
row, and only to a record that writer may read.

## Consequences

- **Positive.** A reader gets every row they may see and a `total` that is true, on any table size; the pre-scan,
  its SYSTEM window and its cross-organization contention go; six bounded probes become one mechanism; the interim
  letter C is retired from each consumer as it switches.
- **Cost, named.** Spec, engine, four driver packages, `plugin-audit`, `service-storage`, a new column and a backfill —
  roughly 3–5k lines over 6–10 PRs across three lanes, by the ruling's own estimate, with no precedent in the tree.
- **A deployment on a refusing driver** (`driver-mongodb`, until O3) reads the six objects as a loud 500, not a short
  list — the ruling's "refuse loudly"; a silent re-entry into the probe is the shape this record exists to remove.
  On such a deployment, and on OData, a nested-relation `where` beneath a single-valued relation on a read verb and an
  analytics dimension through a lookup answer a stable 400 before any read (amended 2026-11-17, #33876). Before, the
  condition took the capped id read and the dimension read the related records by id.
- **The bound-parameter ceiling moves, it does not vanish.** `getReadFilter`'s scope may itself carry pre-resolved id
  lists (ADR-0055's `rlsMembership`, record shares); they now bind inside the subquery. ADR-0055's known limit is
  unchanged, and O1 names the ceilings as unmeasured.
- **A federated or telemetry-split deployment gains nothing** for the affected consumer (D5.3) and keeps letter C.
- **`changed_fields` is a schema change** on an append-only engine-owned object, with a backfill a deployment must run;
  the changeset of that card says so.
- **A task or a note is read through its record (2026-12-11, D7).** A manager who opens an account sees the follow-ups
  on it, in the record's own lists and in every list of tasks or notes, each with a true `total`. A row on a record the
  reader cannot read, or on no record, is as private as before.
- **Wider by construction, with no switch (D7).** A task or a note on a record that every member reads is read by every
  member who holds the object. The one way to keep a row private is to leave its pointer empty.
- **What derives nothing, by name (D7.2 to D7.6).** A row whose pointer names a task or a note, a
  `controlled_by_parent` detail whose chain reaches one, an object past the depth bound, a middleware-narrowed object
  (comments, attachments, approval requests, the two gated objects) or a federated one, or a detail whose chain
  reaches either of those two; a row whose pointer names no registered object, an object whose records the data door
  does not open, or one that cannot be classified; every row on a deployment whose driver does not compile the leaf
  (`driver-mongodb`, OData); and every row, for an external principal. Each is read by creator, assignee and share,
  as today.
- **Cost of the arm (D7).** Per sharing-scoped read of the two objects: the names its pointers hold (O6), two security
  answers per named parent (D2), and one subquery per arm in the one statement. Every consumer that already names
  `sys_task` or `sys_note` as a parent carries those arms one level down. An analytics query over either object, for a
  reader whose scope carries an arm, leaves the native-SQL strategy for the ObjectQL one, which composes the leaf:
  `packages/services/service-analytics/src/strategies/native-sql-strategy.ts#canHandle` declines a read scope that
  carries the leaf (D6), as it does for a `controlled_by_parent` object today.

## Alternatives considered

- **B — an unbounded `$in` of every readable parent id** (the ADR-0055 shape, in `plugin-audit` alone): ⛔ ruled out.
  Past the dialect's parameter ceiling the whole read throws and the gate's catch denies it — no rows, not fewer.
- **Raising the cap**: ⛔ ruled out; it moves the cliff.
- **A general subquery or `EXISTS` form in the filter vocabulary**, or re-declaring `querySubqueries` / `joins`:
  rejected. Authorable means AI-writable; ADR-0055's reason for refusing a compiler form stands; a bit nobody consults
  is the defect 17.0.0 removed.
- **A `$`-operator spelling refused at ingress**: rejected in favour of a leaf no request can form at all — a refusal
  list is one more thing to keep closed; a branded value is closed by construction.
- **A materialised accessible-ids column** (ADR-0055 (c)): rejected for ADR-0055's reason — stale the moment access
  changes, a correctness hazard on a security primitive.
- **Amending ADR-0055 in place**: rejected. Its mechanism (b) is not changed; a new consumer set and a new engine seam
  are more than a status-line amendment carries.
- **For the eighth consumer (2026-12-11, D7): a new `sharingModel` value, or a sharing-rule recipient "readers of
  record R"**: rejected. Either is authorable, so AI-writable, on a security surface; it changes the metadata protocol
  for the sake of two platform objects; and ADR-0049 would owe its enforcement on every object that could declare it.
- **`controlled_by_parent` for the two objects** (D7): rejected. It takes one `master_detail` master, not a pointer
  across objects, it derives the write side too, and it has no "creator or assignee, or the record's reader" union.
- **An object-scoped read middleware on the two objects** (D7), the shape of consumers 1 to 6: rejected in D7.1.
- **An arm for every registered object, or for objects that opt in** (D7): rejected in D7.5. The first pays two
  security answers and a subquery per registered object on every read of tasks. The second is the per-object switch the
  ruling retired: a row pointing at an object that had not opted in would stay private without a word.
- **A share row written when the pointer is set** (D7): rejected for ADR-0055 (c)'s reason. It is stale the moment
  access to the record changes.
- **A refusal on a driver that does not compile the leaf** (D7), D3's rule: rejected in D7.4.
- **A per-row private flag, or a hint at creation** (D7): ⛔ ruled out, 「能看，不设私有开关」 and
  「新建时界面上会提示一句。 不需要吧」.
- **A note on a task deriving one way** (D7; `sys_task` a parent for `sys_note` alone): it closes no cycle, and it is
  not taken here. [#40885](https://github.com/objectstack-ai/objectstack/issues/40885) asked for one exclusion over both
  objects. The one-way form is additive later, by its own decision.

## Open items (not blocking acceptance; each becomes a reading on its card)

- **O1** — the bound-parameter ceilings of SQLite, Postgres and MySQL are documented values, not measured here.
- **O2** — consumers 4–6 are source readings; the activity measurement is the only one.
- **O3** — `driver-mongodb`: the cost of a pipeline form is unprototyped; it refuses until measured.
- **O4** — `packages/plugins/plugin-sharing/src/sharing-service.ts` reads a caller's record-share grants at
  `limit: 5000` with no warning; that scope rides into the subquery unchanged. A separate finding, not this record's.
  **Answered** (2026-11-17): [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md)
  (Accepted; ruling record
  [`6942854600`](https://github.com/objectstack-ai/objectstack/issues/33787#issuecomment-6942854600) on #33787) decides
  that the share arm will lower to its own engine-internal semi-join leaf over `sys_record_share`, with no cap, so
  every grant counts. The amendment notes under D1 and D3 say what that record revisits here. This records a decision
  that ADR-0155's execution cards will implement: the capped read above stands until the plugin-sharing switch under
  #33787 lands, and not before.
- **O5** — whether `controlled_by_parent`'s id set becomes a seventh consumer (D6). **Answered** (2026-10-21): the
  ruling is recorded verbatim in D6, as amended.
- **O6** (2026-12-11, D7.5) — how a read obtains the object names its pointers hold is unmeasured: a distinct read over
  the `(object_name, record_id)` index on each request, or a name set the pointer's writer keeps.
  [#40887](https://github.com/objectstack-ai/objectstack/issues/40887) measures it on a large table. Either way the set
  is complete for the rows stored when it is obtained (D7.5).
- **O7** (2026-12-11, D7.6) — whether an external principal reads the tasks and notes on a record shared to it. Not
  asked and not decided: D7 keeps it closed under ADR-0099.

## Acceptance criteria

The maintainer approves this record (Tier H), with the one pointer each it carries: ADR-0055's status line (row (a)
revisited for one engine-internal leaf; §2 stands) and ADR-0056's non-goal bullet (the non-goal stands for the compiler).

## Execution plan (after acceptance)

The `domain:engine` lane (with `domain:spec`) cuts these from the accepted record; ⛔ none is filed before acceptance,
and none changes `packages/spec` before it.

| Card | Decisions | What lands | Pins (red before, green after) | Order |
|:--|:--|:--|:--|:--|
| **E1** — the leaf | D1 | `ReadableIds` in `packages/spec/src/data/`; the comparand door admits the branded value and refuses the unbranded one | a JSON round-trip of a `where` holding the leaf is refused; the plain-object spelling is refused 400 | first |
| **E2** — composition | D2, D5 | the engine seam composes the leaf, refuses it on write verbs and for D5's three classes as accepted (D5.1 amended 2026-10-21: the delegated caller composes), marks the scope `'policy'`; the conformance case-set | `canReadObject` false ⇒ no row; deny sentinel ⇒ no row; a delegated caller composes (both halves asked with the delegation link intact, the closed doors still `$in: []`); a middleware-gated or federated parent ⇒ the loud refusal, a delegated context included | after E1 |
| **E3** — SQL family | D3 | `driver-sql` compiles the leaf inside `packages/drivers/driver-sql/src/sql-driver.ts#applyTenantScope`; wasm and local Turso inherit; the remote transport compiles it | a reader with more than 2,000 readable candidates gets every visible row; an unreadable row stays hidden; a deleted parent is excluded; `count` equals the rows served | after E2 |
| **E4** — memory and mongodb | D3 | memory implements; mongodb refuses with the envelope | the conformance table records both | with E3 |
| **E5** — the activity and ledger switch | D4, D5 | `packages/plugins/plugin-audit/src/parent-record-read-gate.ts#computeParentRecordFilter` emits leaves, no pre-scan; D5's classes keep the probe; letter C's refusal retired from these two | the measured scenario answers 1,808 of 1,808; the exemption capability unchanged; the outside class as a predicate | after E3 |
| **E6** — `changed_fields` | D4 | the column, the writer stamp, the backfill migration, the rule as a predicate | the org-peer sign-in case stays withheld; an empty change is unaffected; the backfill is idempotent | after E5 |
| **E7** — comments, reactions, attachments | D4 | the three gates switched | each gate's own bound case | after E5 |
| **E8** — a task or a note read through its primary record ([#40887](https://github.com/objectstack-ai/objectstack/issues/40887); added 2026-12-11) | D7 | the arm in `packages/plugins/plugin-sharing/src/sharing-service.ts#buildReadFilter` for `sys_task` and `sys_note`; the parent enumeration and the judgements of D7.2, D7.3 and D7.5 in core, asked by the sharing layer; D7.4's answer asked of the engine, which stays the one reader of the bit; the boot report; `explain` answers the arm | pinned first: no read is refused for a cycle, a depth or a parent class of D5 the arm introduced (a task on a note, a note on a task, a detail mastered by `sys_task`, a chain at the depth bound, a detail registered after boot whose master is middleware-narrowed or on another datasource). Then: a reader of the record reads the row and cannot edit or delete it; a row on an unreadable, deleted or absent record stays private; `count` and `total` equal the rows served past 2,000; an external principal, an excluded parent and a driver without the bit get no arm; a comment on a task is read through the nested leaf; `explain` agrees with the read | after this amendment merges, and after [#40886](https://github.com/objectstack-ai/objectstack/issues/40886) |
