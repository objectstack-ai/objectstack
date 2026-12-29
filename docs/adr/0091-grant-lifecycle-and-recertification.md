# ADR-0091: Grant lifecycle — effective-dated assignments, delegation, break-glass, recertification substrate

**Status**: Accepted
  · **Amended** (2026-10-14, [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13): `sys_position_permission_set`, which D1 and the non-goals leave undated, and the `sys_position` row L2 adds `delegatable` to, are retired by #15204 stage 8 (`66949b7729`, 2026-10-13); a position's sets and its `delegatable` flag are its metadata-registry definition. D1's dated assignment rows stand.
  · **Amended** (2026-12-27, [#44458](https://github.com/objectstack-ai/objectstack/pull/44458), adopted by the merge of this note): D2's "no background job is required for correctness" holds for what a request resolves. A sharing rule's stored grants follow a passed date in a background pass where they are stored per person. See the note under D2.
  · **Amended** (2026-12-29, [#42880](https://github.com/objectstack-ai/objectstack/pull/42880), ruling record [`7928442220`](https://github.com/objectstack-ai/objectstack/issues/42648#issuecomment-7928442220) on #42648, 「B 只在授权表的门上拒绝」): a permission set given to a person directly must state its end date and its reason at every door a non-system writer reaches. D1's "Null = never expires" holds for a stored row and for the writers the note names. See the second note under D1.
- **Date:** 2026-07-09 (proposed) · 2026-07-10 (accepted)
- **Deciders:** jack@objectstack.ai
- **Relates to:** ADR-0090 (Permission Model v2 — named follow-up #1), ADR-0057 (assignment tables), ADR-0049 (no unenforced security properties), ADR-0016 (open-core boundary)

## TL;DR

Every grant today is **permanent** — a `sys_user_position` / `sys_user_permission_set`
row grants until someone remembers to delete it. This ADR makes time a first-class
axis of authorization:

- **D1** — effective-dating columns (`valid_from` / `valid_until`) on the two
  user-grant tables; null = unbounded (existing rows unchanged).
- **D2** — correctness lives in **resolution-time filtering**, not cleanup jobs:
  an expired row simply stops resolving, fail-closed, in every resolver.
- **D3** — delegation of duty (职务代理) = a self-service, time-boxed assignment
  of one's own `delegatable` position, dual-audited.
- **D4** — break-glass = pre-authorized emergency set, self-activated with a
  mandatory reason into a short time-boxed grant, loudly audited.
- **D5** — recertification (定期复核) gets its **substrate** here (certification
  stamps + the D6 explain/matrix APIs); the campaign workflow is an enterprise
  product (cloud repo).
- **D6** — grants to **agent** principals must be time-boxed and task-attributed
  (the ADR-0090 D10 hookup).
- **D7** — open-core line: spec shapes + filtering correctness are community;
  delegation UX, break-glass workflow, campaigns, notifications are enterprise.

## Context

Three converging pressures, none solvable by discipline alone:

1. **The #1 audit finding class.** Contractor access outliving the contract,
   transferred employees keeping old-department grants, "temporary" admin never
   revoked. With permanent-only rows, revocation depends on a human remembering.
   SOX / 等保 / ISO 27001 audits ask both "who can do X" (answered by ADR-0090
   D6 explain/matrix) and "**why do they still have it**" — which needs time and
   attestation on the grant itself.
2. **Legitimate temporary authority is common, not exceptional.** Vacation
   stand-ins for approvers, project-scoped consultants, emergency production
   access. Without a native mechanism, orgs grant permanent power and hope —
   the exact anti-pattern ADR-0090 removed everywhere else.
3. **Agent grants must not be permanent** (ADR-0090 D10). "An assistant
   authorized for THIS task, until THIS deadline" needs `valid_until` and task
   attribution as data, not convention.

Prior art: share links already carry `expires_at` validated at access time
(`plugin-sharing/share-link-service.ts`) — the platform's established expiry
pattern is *resolution-time checking*, not background deletion. Dataverse/
Salesforce ship permission-set-assignment expiry; SAP/NetSuite ship substitution
(delegation) as a core ERP affordance; every IGA product (SailPoint, Saviynt)
sells recertification campaigns on top of exactly this substrate.

## Decisions

### D1 — Effective-dating on user-grant rows

`sys_user_position` and `sys_user_permission_set` gain two nullable columns:

| Column | Semantics |
|---|---|
| `valid_from` | Grant is inactive before this instant. Null = active immediately. |
| `valid_until` | Grant is inactive **at and after** this instant (half-open `[from, until)`, UTC). Null = never expires. |

Plus lifecycle-audit columns shared by D3/D4/D5: `reason` (free text, required
for delegation/break-glass rows), `delegated_from` (user id, D3 — retired from
`sys_user_permission_set` per the #9730 ruling, ADR-0049 enforce-or-remove;
still declared and runtime-enforced on `sys_user_position` only — see the
ADR-0087 semantic ledger entry `ups-delegated-from-column-retired`),
`last_certified_at` / `certified_by` (D5).

Deliberately **not** effective-dated: `sys_position_permission_set` (bindings
compose capability — a binding that flips on a date is a scheduled *publish*,
which belongs to the D7 human-gated publish track, not to per-person grants)
and `sys_record_share` (time-boxed record access is what share links already
do). Existing rows carry nulls — zero migration.

> **Note (2026-10-14) — the binding table is retired; the reasoning stands.**
> `sys_position_permission_set` is retired by #15204 stage 8 (`66949b7729`, 2026-10-13), by
> execution of [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13: a position's sets
> are part of its definition (`PositionSchema.permissionSets`), so a dated binding change is a
> definition change, the publish track this paragraph already sends it to.

> **Note (2026-12-29, card [#45768](https://github.com/objectstack-ai/objectstack/issues/45768); built by PR
> [#42880](https://github.com/objectstack-ai/objectstack/pull/42880) for
> [#42648](https://github.com/objectstack-ai/objectstack/issues/42648), merge `05fd5b7543`) — a permission
> set given to a person directly must state its end date and its reason.** The table above says of
> `valid_until` "Null = never expires", and the paragraph under it calls `reason` "required for
> delegation/break-glass rows". Both still describe the columns: a stored row with no end date does not
> expire. What changed is what a new `sys_user_permission_set` row may leave out. The maintainer ruled on
> #42648 (ruling record
> [`7928442220`](https://github.com/objectstack-ai/objectstack/issues/42648#issuecomment-7928442220),
> 2026-12-21), verbatim, 「B 只在授权表的门上拒绝」.
>
> - **What is refused.** A new row that states no `valid_until` or no `reason` is refused
>   `400 VALIDATION_FAILED` (`required`). So is an update that points a stored grant at another user or
>   another permission set without them, and an update that clears an end date or a reason the row has.
>   A new row, or a row so re-pointed, whose `valid_until` has already passed is refused too
>   (`invalid_value`), and the account-creation mark of the next bullet does not excuse that. PR
>   [#42661](https://github.com/objectstack-ai/objectstack/pull/42661) (merge `88c82ede3d`), part 1 of
>   #42648, brought this refusal for a new row; since PR #42880 a re-pointed row is judged as a new grant
>   and meets it too. An update that only sets an end date to now or earlier still lands: it is how Setup
>   ends a grant.
>   These refusals hold at every door that reaches the engine as a non-system writer: the data door,
>   `POST /batch`, an MCP tool, and a flow that runs as its user
>   (`packages/plugins/plugin-security/src/grant-exception-terms.ts#registerGrantExceptionTermsHook`).
> - **What is not.** A stored row that has no end date or no reason is read as before and keeps taking
>   other edits. A write in a system context stores the window it was given, open-ended included. The
>   set a new account starts with is written without the two by Create User and by Add SSO users, under
>   a mark the server sets for that one user
>   (`packages/core/src/security/account-creation-grant.ts#markAccountCreationGrant`); the row records
>   it in `granted_at_account_creation`.
> - **This table only.** The rule judges `sys_user_permission_set`. `sys_user_position` is not judged by
>   it.
>
> No decision of D1 changes: the two columns, the half-open window and "Existing rows carry nulls" stand
> as written.

### D2 — Correctness = resolution-time filtering, fail-closed

A grant row outside its validity window **does not resolve**, everywhere,
symmetrically:

- `@objectstack/core` `resolveAuthzContext` (positions + direct sets),
- the explain engine's `buildContextForUser`,
- `plugin-sharing` `PositionGraphService.expandPositionUsers` (sharing-rule
  recipients stop including expired holders),
- the D12 delegated-admin gate's held-scope resolution (an expired
  `sub_admin` grant is an expired admin).

Filtering predicate: `(valid_from is null or valid_from <= now) and
(valid_until is null or valid_until > now)`. Per ADR-0049, **no background job
is required for correctness** — a cleanup/notification job is hygiene and
lands enterprise-side (D7). Clock source is the database `now()` per query;
sub-minute skew is acceptable for this class. The explain engine reports an
expired-but-present row as a dedicated contributor state ("held until
2026-08-01 — expired"), so "why did access disappear" is self-answering.

> **Note (2026-12-27, PR [#44458](https://github.com/objectstack-ai/objectstack/pull/44458)) — a sharing
> rule's stored grants follow a passed date in a background pass where they are stored per person.** This
> section decides what a request resolves: positions, directly assigned permission sets and delegated scopes
> end at the instant, with no job. That stands. A sharing rule's grants are not resolved per request. They are
> stored (`sys_record_share`), and where they are stored per person, nothing is written when a date passes that
> would move them.
>
> - **What follows later.** For a rule that names a position, or a queue holding a position or a business unit,
>   a period that ends or begins reaches those grants when the pass over passed dates runs: every five minutes
>   on the `job` service, and once after each start. The period is `valid_from` / `valid_until` on a position
>   assignment and `effective_from` / `effective_to` on a business unit membership. So a person whose temporary
>   position ended keeps the records such a rule shared with the position for up to about five
>   minutes more, where the `job` service runs.
> - **A rule that names a business unit** follows at the instant where its grant is one row for the unit
>   ([ADR-0170](./0170-a-rules-grant-to-a-business-unit-is-one-row-matched-to-the-callers-units-at-read-time.md),
>   PR [#45993](https://github.com/objectstack-ai/objectstack/pull/45993)): the membership is read when access is
>   judged. A deployment that stores that grant per person follows in the pass. Where a deployment stores
>   one row for the unit, a row per person can remain while such a rule is moved, or while a server of an earlier
>   release runs beside it. That row can admit a person whose membership ended, until no such server runs and the
>   rule's own pass has removed it (ADR-0170 D7).
> - **When a run is missed or fails.** The next run takes the same dates again, so the access follows then. A
>   scheduled run that left people behind or could not finish is `failed` in the job's run history, and one that
>   ended because the server was stopping is `degraded` (PR [#45787](https://github.com/objectstack-ai/objectstack/pull/45787)).
> - **A write does not wait for the pass.** Ending an assignment or a membership early, moving its end into the
>   past or deleting the row ends the access before the write returns. For a rule that names a business unit
>   this is not promised inside the window of ADR-0170 D7.
> - **Without the job service** the pass runs after each start only, and the log says so at the start.
>
> The sentence "no background job is required for correctness", and the same claim in the TL;DR, are read with
> this exception. The sharing bullet above stands for what it names: `expandPositionUsers` leaves out an expired
> holder whenever a rule is evaluated. Enforced by
> `packages/plugins/plugin-sharing/src/passed-date-recompute.ts#PassedDateRecompute`; pinned in
> `passed-date-recompute.test.ts`.

### D3 — Delegation of duty (职务代理)

A user may delegate a position they hold **without being an admin**, iff:

1. the position definition opts in: `delegatable: true` (PositionSchema;
   default false — approval-duty positions opt in, admin-ish ones do not);
2. the delegation is a new `sys_user_position` row for the delegate with
   `delegated_from = <delegator>`, **mandatory `valid_until`** (config ceiling,
   default 30 days), mandatory `reason`;
3. the delegator **currently holds** that position (validity-filtered) —
   checked by the same gate that owns assignment writes (D12 gate grows a
   self-service branch: delegator ≠ admin, but the write is scoped to
   positions they hold + delegatable + time-boxed);
4. chains are cut TWO ways: a row with `delegated_from` set is **not itself
   delegatable** (no re-delegation), and it is **not self-renewable** — the
   delegate cannot extend `valid_until`; continuing past expiry requires the
   delegator (or an admin) to issue a NEW delegation, leaving a fresh audit
   record. A "temporary" grant that can be quietly rolled forever is a
   permanent grant with extra steps;
5. dual audit: the row carries both `granted_by` (writer) and
   `delegated_from` (authority source); explain reports "via delegation from
   张三, until …".

The delegate acts with the position's own authority (union with their own
grants) — substitution semantics, matching SAP/NetSuite; the intersection rule
stays exclusive to AI agents (ADR-0090 D10), where the risk model differs.

### D4 — Break-glass (应急提权)

An emergency capability is **pre-authorized but dormant**: an env-authored
permission set (e.g. `prod_incident_access`) listed in a tenant-level
`breakGlass` config naming who may self-activate it. Activation inserts an
ordinary `sys_user_permission_set` row with mandatory `reason`, a **short**
`valid_until` (config, default 4h), and an audit event that alerts (loud by
design). No approval loop — break-glass that waits for an approver isn't
break-glass; the compensating controls are the time box, the alert, and D5
review of every activation. Deactivation = the window closing (D2) or early
revocation. The activation endpoint/workflow is enterprise (D7); the *shape*
(a time-boxed direct grant with reason) is just D1 — community deployments can
break glass manually with the same auditability.

### D5 — Recertification substrate (定期复核)

Framework ships the **substrate**, cloud ships the **campaign**:

- substrate = D1's `last_certified_at` / `certified_by` stamps + the ADR-0090
  D6 surfaces (access matrix for "what does this population hold", explain for
  "why", D12 scopes for "who reviews which subtree");
- a certification is an attestation UPDATE on the grant row (stamps only),
  flowing through the D12 gate (a delegate certifies only inside their
  subtree);
- campaign mechanics — schedules, reviewer routing, escalation, auto-suspend
  of grants past `review_due`, evidence export — are enterprise product
  (cloud repo design doc), consuming only public substrate.

### D6 — Agent grants are task-scoped and time-boxed (D10 hookup)

Contract: any grant whose grantee is an **agent** principal MUST carry
`valid_until` and a task attribution (`reason` carries the run/task id until a
dedicated column proves necessary). Enforcement point: the D12 gate, once
agent seats are identifiable on `sys_user` rows (the known P4 deferral —
principal-linked user rows). Until then this is authoring guidance + a D7
linter warning on agent-seat naming conventions; it is recorded here so the
column semantics don't get designed twice.

### D7 — Open-core line (per the edition-tiering review)

| Community (framework) | Enterprise (cloud) |
|---|---|
| Spec columns + zod shapes; resolution-time filtering in every resolver (correctness); explain reporting of validity/delegation; `delegatable` flag + delegation gate rule; manual break-glass with full audit | Delegation self-service UX; break-glass activation workflow + alerting; expiry notifications and cleanup hygiene jobs; recertification campaigns (routing, escalation, auto-suspend, evidence export) |

Security correctness is never paywalled (an expired grant stops working in
every edition); *convenience and compliance workflow* are the product.

## Consequences

- Grant rows become the single source of truth for **when** as well as
  **who/what** — no parallel "temporary access" side-tables.
- Explain/audit answers gain a time dimension for free (D2's contributor
  states).
- The D12 gate grows two small branches (self-delegation, certification
  stamps) rather than new enforcement machinery.
- New D7 lint rules: `valid_until` in the past at authoring time (error);
  delegation rows missing `reason` (error — also runtime-rejected).
- Liveness ledger: new PermissionSet/assignment properties enter as
  `authorable` and flip to `live` with the resolver-filtering PR.

## Non-goals

- **Scheduled binding changes** (`sys_position_permission_set` dating) — a
  future publish-track feature, not a grant feature.
- **Manual-share expiry** — share links already cover time-boxed record
  access.
- **SoD conflict rules** — next ADR (0092 candidate); its exemption records
  will reuse D1's dating + D5's attestation stamps.
- **Approval-gated activation** — break-glass is deliberately unapproved;
  request-approval flows belong to the existing approvals plugin composed at
  the product layer.

> **Note (2026-10-14).** The first non-goal's table is retired (see the note under D1); a scheduled
> binding change is a scheduled change to a position's definition and stays out of scope here.

## Phasing

1. **L1 (spec + filtering)** — columns, zod shapes, resolver filtering + tests
   (incl. explain states), liveness entries, lint rules. Community-complete.
   **Landed** (grant-validity predicate in `@objectstack/core`; filtering in
   `resolveAuthzContext` / explain `buildContextForUser` / sharing
   `expandPositionUsers`; explain `state: 'expired'` contributors; D7 rules
   `security-grant-expired-at-authoring` + `security-delegation-missing-reason`).
2. **L2 (delegation + break-glass shape)** — `delegatable` flag, D12 gate
   branches, dual audit, dogfood proof (delegate approves during vacation
   window; access dies at `valid_until`). **Delegation landed** (spec
   `PositionSchema.delegatable` + `sys_position.delegatable`; the D12 gate's
   self-service branch — a non-admin holder may insert a time-boxed, reasoned,
   dual-audited delegation of a `delegatable` position they hold DIRECTLY, with
   the 30-day ceiling, chains cut both ways, and no self-delegation of an
   `adminScope`-carrying position; explain "via delegation from X, until Y";
   liveness proof `delegation-of-duty`). Break-glass *activation* is enterprise
   (D7); its community *shape* is L1 (a time-boxed direct grant with a reason).
3. **L3 (enterprise)** — cloud-side campaign/notification/activation product
   design doc, consuming L1/L2 substrate only.

> **Note (2026-10-14) — L2's `sys_position.delegatable` left with its object.** `sys_position` is
> retired by #15204 stage 8 (`66949b7729`, 2026-10-13; [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md)
> D3/D13); the D12 gate reads `PositionSchema.delegatable` from the security catalog by name.

## References

- ADR-0090 §Non-goals #1 (this ADR); ADR-0090 D6/D10/D12
- `plugin-sharing/share-link-service.ts` — the `expires_at` resolution-time precedent
- Industry: Salesforce permission-set assignment expiry; SAP substitution; Dataverse role-assignment lifecycle; SailPoint/Saviynt certification campaigns
