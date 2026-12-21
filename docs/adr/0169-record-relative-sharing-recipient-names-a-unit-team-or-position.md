# ADR-0169: A sharing rule's record-relative recipient may name a business unit, team or position held on the record; its grants follow membership and the unit tree, or the kind does not ship

**Status**: Proposed (2026-12-21) — draft, design note only. `docs/adr/**` is a Tier H governed surface (Prime Directive #14): the maintainer's merge adopts this record, and until then every decision below is a proposal except where it repeats a ruling. **This record declares; it implements nothing**: no schema, no code, no test, no changeset. The implementation cards under [Implementation split](#implementation-split) are cut after it lands and ⛔ never before it.

- **Date**: 2026-12-21
- **Card**: [#38414](https://github.com/objectstack-ai/objectstack/issues/38414) (area:data, p3).
- **Rulings it serves**, both on the card, both quoted in full under [Context §3](#3-the-two-rulings-and-how-this-record-reads-them):
  ruling record [`7303145570`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7303145570) (2026-12-01, option tapped 「做,先落业务单位」) and ruling record [`7879749085`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7879749085) (2026-12-20, 「都按你的推荐」, option A, design note first).
- **Builds on**: the maintainer ruling of 2026-09-02 on #14103 (the record-relative `field` recipient, and the ⛔ on a `manager` member), as `packages/spec/src/security/sharing.zod.ts` records it; the ruling of 2026-08-04 on #4779, option C (a revoke is synchronous and complete, a re-grant may be deferred), as `packages/plugins/plugin-sharing/src/bulk-recompute.ts` records it; [ADR-0049](./0049-no-unenforced-security-properties.md) and [ADR-0078](./0078-no-silently-inert-metadata.md) (enforce or remove; nothing validates and then does nothing); [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) D5, D6 and D7 (the business-unit recipients; an unresolvable recipient is a compile error); [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D3 (teams and positions are flat); [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D6 ② (a business-unit tree resolves inside one organization); [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D7 (a grant row names a user); [ADR-0117](./0117-owning-business-unit-record-stamp.md) D1 and D3 (the record's owning-unit stamp); [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3 (positions are catalog items named by machine name, not rows); [ADR-0142](./0142-ownership-queue-membership-claim-and-assignment-rules.md) D2 and D7 (the precedent: a recipient kind is admitted together with its recompute, and a failed read refuses); [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) (the read side, which this record leaves untouched).
- **Reverses nothing.** No accepted decision is overturned. Three texts that describe the surface move with the implementation, listed in [D6](#d6--what-moves-with-the-key).
- **Why a new record and not an amendment.** Ruling `7879749085` asks for "a design note (ADR amendment)". No accepted record owns the `field` recipient: its decision lives in a ruling on #14103 and in docblocks, and the membership-driven recompute it depends on lives in module headers. The change also crosses three records (ADR-0057 D5 for units, ADR-0090 D3 for teams and positions, ADR-0142 D7 for the admission precedent). An amendment to any one of them would put this decision in a record whose title does not name it. So the note is a new Proposed record. The dated pointer notes ADR-0057 D5 and ADR-0090 D3 are owed are ⛔ not in this diff; they land with the governed edit that records the maintainer's answers in this record's Status line.

## 维护者速读

- 用户能看到什么变化：共享规则里「按记录上的字段共享」除了用户字段，也能指向记录上的业务单位字段（可选含下级）；之后是团队、岗位。导入数据后不用再另跑脚本生成共享。
- 为什么做：按单位归属数据的应用（制度归口单位、合同签约主体、客户区域团队）现在只能每个单位写一条规则，或自己写脚本。
- 出错会怎样：最坏情况是离开单位的人还看得到记录。所以本稿的底线是：成员或单位树一变，撤权在那次写入返回前完成；哪一种收件人做不到这一点，那一种就不发布。
- 要你做什么：答文末五个问题。其中第 1 问是两次裁定范围不一致（12-01 只做业务单位，12-20 写了单位、团队、岗位），本稿按较新的一次写全三种、业务单位先做，请确认。

## TL;DR

1. **Shape.** `type: 'field'` keeps its meaning (the recipient is read from the matched record) and gains one optional key, proposed name `expandAs`, whose values are the existing recipient-kind words: `business_unit`, `unit_and_subordinates`, later `team` and `position`. Absent means the column holds users, as today. The kind is declared on the rule, never inferred from the field's type ([D1](#d1--the-authoring-shape-one-optional-key-on-the-field-recipient-declared-never-inferred)).
2. **Meaning.** Each matched record is shared with exactly the users the rule-wide kind of the same name would reach if its `value` were the id the record's column holds. One expander per kind, shared by both forms ([D2](#d2--what-a-record-is-shared-with)).
3. **Floor.** A kind is admitted only in the PR that makes every source that moves its membership also move these grants. Revocation is synchronous and complete in the write that caused it; re-granting may be queued ([D3](#d3--the-floor-no-kind-without-its-recompute), [D4](#d4--the-recompute-is-scoped-by-anchor)).
4. **Grant rows and the read side do not change.** A grant is still one `sys_record_share` row per rule, record and user. No gate, no read filter and no explain path moves ([D2](#d2--what-a-record-is-shared-with)). The price is row count: a record naming a unit of N people costs N rows ([Consequences](#consequences)).
5. **Phases.** Business units first (both rulings agree on it). Team second. Position third, and only after its field shape is decided: there is no `sys_position` object to look up ([Context §4](#4-three-premises-of-the-card-corrected-against-main), [D7](#d7--phases)).

## Context

All readings in this section are of `objectstack-ai/objectstack` at `e753691f` (2026-12-21); [Verification notes](#verification-notes) lists them by file and symbol.

### 1. What the surface does today

A sharing rule shares the records matching its `condition` with one recipient. Seven recipient kinds are authorable (`ShareRecipientType`). Six resolve **once per rule**; `field` is the only one that resolves **once per matched record**, and it reads only a column that holds users.

Grants are **materialised**: one `sys_record_share` row per (rule, record, user), `recipient_type: 'user'`, `source: 'rule'`, `source_id` the rule. The read gates look a grant up by `recipient_id = caller` and nothing else (ADR-0111 D7, ADR-0155). So who a rule reaches is decided when grants are written, not when a record is read, and every event that changes the answer has to rewrite grants. Today those events are heard as follows:

| What moves | Heard by | Which kinds |
|---|---|---|
| A write to the shared record (criteria, or the recipient column) | `rule-hooks.ts`, per record (`evaluateAllForRecord`) | all seven |
| A write to `sys_business_unit` or `sys_business_unit_member` | `bu-tree-recompute.ts`: revoke synchronously for the whole rule, queue a whole-rule re-grant | `business_unit`, `unit_and_subordinates`, and a `queue` with a unit member |
| A write to `sys_user_position` or `sys_team_member` | `recipient-membership-recompute.ts`: reconcile the rule for the one user the row names, both halves synchronously | `position`, `team`, and a `queue` naming them |
| A write to `sys_queue_member` or a queue's activation | `queue-hooks.ts` | `queue` |
| A write to the rule, its activation, a restart | rebind, `evaluateRule`, the boot backfill | all seven |

`field` is in none of the membership rows, correctly: a user column has no membership behind it. Both membership modules decline a `field` rule at their door (`revokeRuleGrantsForRetiredRecipients`, `reconcileRuleForUser`), because a `field` rule has no rule-wide recipient set to diff against.

### 2. The need

Many business records carry their own organizational anchor: a policy's owning unit, a contract's signing entity, an account's territory team. "Share each record with the unit it names, and that unit's subordinates" cannot be written. The two rule-wide unit kinds name **one fixed unit per rule**, so the application writes one rule per unit and keeps the set in step with the tree by hand, or generates grants with its own script. The card's specimen is BrightRule on 19.0.0-next.2: 1,923 imported policies, sharing rows produced by a separate script, and an employee reading zero records where the script had not run.

The depth scopes of ADR-0057 D1 answer a different question. They look **down from the user**: a holder of `unit_and_below` reads the records owned within their unit's subtree. The need here looks **out from the record**: a record held at headquarters is readable by the people in the units below it. Depth scopes also live on a permission set and apply to every record of the object, while a sharing rule is bound to a `condition` and may read any unit column, not only the owning-unit stamp. The record-level stamp of ADR-0117 (`owning_business_unit_id`, a lookup to `sys_business_unit` the server writes) is the first column this record's unit kinds can name with no modelling by the application.

### 3. The two rulings, and how this record reads them

Ruling record `7303145570`, 2026-12-01T06:40Z, verbatim:

> Question, verbatim: 「定 #38414:共享规则要不要支持按记录所属单位共享?」
> Option tapped, verbatim: 「做,先落业务单位」. Consequence line: 「规则可按记录上的单位字段共享,可选含下级;单位树和成员变动时自动重算。团队和岗位等有人要再加。PR 要你批。」
> Options not taken: 「做,单位团队岗位一起」, 「不做,只补文档」.

It also records a floor ("the key does not ship without re-materialisation that reacts to membership changes and to tree changes. Otherwise a person who left the unit keeps access.") and two things it does not settle: the authoring shape ("reuse `field` with the target resolved from the lookup, or a new recipient kind. That is a spec contract choice for the contract review.") and whether to warn when a rule's recipient resolves to nobody.

Ruling record `7879749085`, 2026-12-20T03:28Z, verbatim:

> Maintainer (sunhaolin) ruling, 2026-12-20T03:21Z, in the project thread, on the decision brief's section 7 (business-value review of all open p3 cards), verbatim: 「都按你的推荐」.
>
> Option A: a record-relative `field` recipient may also name a business-unit, team or position lookup, with an optional 'include subordinates'. This changes the sharing engine (security core), so it is not dispatched straight to code: first a design note (ADR amendment) and a contract review, then scheduling.

The two differ on scope. The first takes the unit and says team and position are added 「等有人要再加」, having declined 「做,单位团队岗位一起」. The second names all three. **This record's reading**: the later ruling governs the scope of the *design*, so all three kinds are designed here; the earlier ruling's order and its floor govern the *delivery*, so the business unit ships first and each later kind ships only with its own recompute. The reading is this record's, not a ruling. It is [question 1](#questions-for-the-maintainer), and no card for team or position is cut before it is answered.

### 4. Three premises of the card, corrected against `main`

1. **Membership-driven recompute already exists for the rule-wide kinds.** The card says team and position membership changes "would need the same treatment" as the unit tree. `recipient-membership-recompute.ts` now gives the rule-wide `team` and `position` kinds exactly that, per user and synchronously. What is missing is only the record-relative form. The `SharingRuleType` docblock and the `ownedBy` guidance in `sharing.zod.ts` still say membership-reactive materialisation "is not designed yet"; that sentence is out of date and is corrected with the implementation ([D6](#d6--what-moves-with-the-key)).
2. **There is no `sys_position` object to look up.** The card's service-desk row is a "lookup to `sys_position`". ADR-0131 D3 retired the catalog row objects; a position is a metadata item named by machine name, and no runtime code declares `sys_position`. The platform's own column that holds a position (`sys_user_position.position`) is a text field with the `position-ref` picker. So the position kind cannot be "a lookup", and its field shape is an open decision ([question 3](#questions-for-the-maintainer)).
3. **Publish does not refuse a wrong field type today.** The card says publish refuses a non-user field "as it does today". The spec parse checks only that `value` is a field-name-shaped string. Whether the column holds users is judged at run time (`fieldRecipientColumnIsUsable`): a wrong column grants nobody and warns once per rule. No lint rule reads the column's type. [D5](#d5--every-door-gives-one-verdict) puts the judgment at authoring for the new kinds.

## Decision

### D1 — The authoring shape: one optional key on the `field` recipient, declared, never inferred

```ts
sharedWith: { type: 'field', value: 'owning_unit', expandAs: 'unit_and_subordinates' }
```

- `type: 'field'` and `value` keep their meaning and grammar: `value` is the name of one field on the shared object, never a principal id and never a dotted path.
- `expandAs` is optional. Its values are recipient-kind words this surface already has, with the meaning they already have:

  | `expandAs` | The named field must be | Its value is read as | Phase |
  |---|---|---|---|
  | absent | a `user` field, or a `lookup` / `master_detail` to `sys_user` (today's rule, unchanged) | user id or ids | shipped |
  | `business_unit` | a single-valued `lookup` / `master_detail` to `sys_business_unit` | the id of one unit; exactly that unit's members | 1 |
  | `unit_and_subordinates` | the same | the id of one unit; that unit's members plus every descendant unit's | 1 |
  | `team` | a single-valued `lookup` / `master_detail` to `sys_team` | the id of one team | 2 |
  | `position` | to be decided ([question 3](#questions-for-the-maintainer)) | a position's machine name | 3 |

- A value of `expandAs` is added to the schema **by the PR that lands its executor and its recompute**, not before ([D3](#d3--the-floor-no-kind-without-its-recompute)). Phase 1 ships a two-member enum.
- `expandAs` on any `type` other than `field` is refused at parse: a key that validates and does nothing is the ADR-0078 trap.
- The injected stamp `owning_business_unit_id` (ADR-0117) is a lookup to `sys_business_unit` and is admitted like any other.
- Not offered: `user` as an explicit value (absence already says it, and two spellings of one meaning is a dialect); `queue` (a record's queue is ADR-0142 D3's own access path); a multi-valued column for the non-user kinds ([question 5](#questions-for-the-maintainer)).

**Why declared and not inferred from the field's type** (the choice ruling `7303145570` left to the contract review):

1. *Inference cannot say the width.* A lookup to `sys_business_unit` does not say whether subordinates are included, so a second key is needed either way. The card's own sketch carries one (`expand`).
2. *Inference cannot see a position.* There is no object for a lookup to name ([Context §4](#4-three-premises-of-the-card-corrected-against-main)).
3. *Inference lets someone else's edit change who a rule shares with.* If the kind follows the field's type, re-pointing a lookup from `sys_user` to `sys_team` in an object definition (another author, another package, an upgrade) silently turns "share with this person" into "share with this team". With the kind on the rule, the same edit makes rule and field disagree, which is a refusal at publish and "nobody, and a warning" at run time ([D5](#d5--every-door-gives-one-verdict)). On a permission boundary a mismatch must fail closed, never re-interpret.
4. *The words already exist.* The surface encodes width in the kind's name (`business_unit` beside `unit_and_subordinates`), the organization red line and both recompute modules select on those words, and reusing them makes the semantics one sentence ([D2](#d2--what-a-record-is-shared-with)).

The key's name is a proposal. `expandAs` reads as what happens ("read this field, expand it as a unit and its subordinates"); the alternatives are in [Alternatives considered](#alternatives-considered).

### D2 — What a record is shared with

For a rule with `sharedWith: { type: 'field', value: F, expandAs: K }` in organization G, and a record `r` its `condition` matches:

> `r` is shared with exactly the users that a rule-wide recipient `{ type: K, value: r[F] }` in organization G reaches.

Everything else follows from that sentence, and the implementation keeps it true by construction: **the record-relative form calls the same expander the rule-wide kind calls** (`BusinessUnitGraphService.expandUnitMembers` / `expandUsers`, `TeamGraphService.expandUsers`, `PositionGraphService.expandPositionUsers` behind `positionConfersAccess`). ⛔ No second implementation of "who is in this unit". A pin holds the two forms equal for the same anchor.

What the sentence already decides:

- **Organization.** The unit is resolved inside the rule's organization by the strict screens the unit graph already applies to the anchor and to its member rows. A record that names another organization's unit shares with nobody. ADR-0117 D3 makes the owning-unit stamp agree with the record's organization by invariant.
- **Inactive and missing anchors.** An inactive unit contributes nobody and stops descent; a switched-off position confers nothing; an id that names no row reaches nobody. As rule-wide.
- **Empty column.** Shares with nobody. Fail-closed: never the owner, never a match-all principal. As the user form.
- **Access level, external members, the object's posture.** Unchanged: the rule's `accessLevel`, ADR-0111 D7's refusals and its external-recipient arm apply to these grants as to any rule grant.
- **A failed read refuses.** An expansion whose read fails throws rather than answering nobody; the pass for that rule stops before any revoke and the rule's grants stay as they were (the shape ADR-0142 D7 as amended gives every recipient kind).
- **The grant row.** One `sys_record_share` row per (rule, record, user), keyed and reconciled by `source_id` as today. No new column, no new `recipient_type`, so the read gates, the semi-join leaf of ADR-0155, the write gate, share lists and explain read these grants with no change.

What is new and must be said plainly: **whoever may write the column chooses the audience.** That is already true of a user column, where one edit adds one person. For a unit column with `unit_and_subordinates`, one edit that names the root unit shares the record with the whole organization, at the rule's access level. The control is the column's own write permission (field-level security, a field write lock, the lookup's filter), not the sharing rule. The authoring guidance and the skills text say so, and the server-stamped `owning_business_unit_id` is the recommended column where it fits because a record editor cannot rewrite it.

### D3 — The floor: no kind without its recompute

Restating ruling `7303145570`'s floor as the admission rule, in the form ADR-0142 D7 used for `queue`:

A value of `expandAs` becomes authorable in the same PR in which **all** of the following hold for it.

1. **Every movement source moves the grants.** A movement source of a kind is any write, or any other event, after which the kind's expander would answer differently for some anchor. The list is **measured from the expander's read points** on the implementation card and held by an enumerating pin; the table below is this record's reading at `e753691f`, not the authority.
2. **Withdrawal is synchronous and complete.** When a movement removes a user from an anchor's expansion, every grant that user holds through a record-relative rule on a record naming that anchor is gone when the write that caused it returns. No window, no "until the record is next written". Over-granting is a security incident (#4779 ruling).
3. **Restoration converges.** When a movement adds a user, the grants appear without anyone touching the records: synchronously where the work is bounded by one user, otherwise on the shared re-grant queue, coalesced, with the boot backfill as the repair for a queued pass lost to a crash. Under-granting for the length of the queue is the wobble that ruling accepts.
4. **System writes are heard.** The realistic writers of membership and tree rows are a directory or HRIS sync, a seed and the auth adapter. None of the recompute hooks skips a system context.
5. **Unrelated rules pay nothing.** A membership write costs a deployment with no record-relative rule of that kind one rule listing and nothing else.

| Kind | Movement sources (reading at `e753691f`) |
|---|---|
| `business_unit` | `sys_business_unit_member` insert, delete, and update of `business_unit_id` or `user_id`; `sys_business_unit` update of `active` or `organization_id`, and delete |
| `unit_and_subordinates` | the same, plus `sys_business_unit` insert and update of `parent_business_unit_id` |
| `team` | `sys_team_member` insert, delete, and update of `team_id` or `user_id`; any other table `TeamGraphService.expandUsers` reads, as measured on the phase 2 card |
| `position` | `sys_user_position` insert, delete, and update of the holder, the position, the organization or the validity window; and every other input of `PositionGraphService` and `positionConfersAccess`, including the ones that move without a write to that table, as measured on the phase 3 card |

For the position kind the phase 3 card reads how the rule-wide `position` kind answers each of its inputs and gives the record-relative form the same answer; the two forms of one kind never differ in which movements they hear. A kind for which item 1 cannot be met is not admitted, and its row stays out of the enum.

### D4 — The recompute is scoped by anchor

A record-relative rule has no rule-wide recipient set, which is why both membership modules decline `field` today. The record-relative kinds get their own selection, built from three facts: a membership or tree write names the **anchors** whose expansion it can move; the records that name an anchor are found by one equality read on the recipient column; and the moved users are bounded by the write.

**Anchor.** The value a record's recipient column holds: a unit id, a team id, a position name.

For one write to a movement source:

1. **Rules.** The active rules with `recipient_type: 'field'` whose `expandAs` reads the written table, in the organizations the written row can affect (the predicate `ruleReadsRowsOf` already applies to the rule-wide kinds). No such rule: return.
2. **Affected anchors.**

   | Write | `business_unit` | `unit_and_subordinates` | `team` / `position` |
   |---|---|---|---|
   | A member row (unit B, user U), or a team or position row | B, before and after the write | B and every ancestor of B, before and after | the team or position the row names, before and after |
   | The unit row B: `active`, `organization_id`, delete | B | B and every ancestor of B | not affected |
   | The unit row B: `parent_business_unit_id` | none (a re-parent does not move one unit's own members) | every ancestor of B on the old chain and on the new chain | not affected |

   The old chain is read from the hook's pre-image. An ancestor chain is as long as the tree is deep, so the anchor set is small whatever the size of the tree.
3. **Affected records.** The records of the rule's object whose recipient column equals an affected anchor: one read per rule, `F IN (anchors)`. A single-valued reference column carries the index the SQL driver builds for every authored reference column, so this read does not walk the object. It is the reason the non-user kinds start single-valued ([question 5](#questions-for-the-maintainer)).
4. **Moved users.** A member, team or position row moves the one user it names. A unit row moves at most the members of the written unit's subtree, read without the `active` filter so that a deactivation still knows whom it removed. A superset is safe here: every candidate is re-checked in the next step.
5. **Revoke, synchronously.** For each affected anchor, each moved user who is not in that anchor's expansion as the write leaves it loses their grants of the rule on the records naming that anchor. This runs to completion before the write returns.
6. **Re-grant.** For each affected anchor, the moved users who are in its expansion gain the grants they lack on the records that name it and match the rule's `condition`. For a one-user move (member, team, position row) this runs synchronously, as `reconcileRuleForUser` does for the rule-wide kinds: the work is the grants that one user must receive. For a unit-row write it is queued on the shared `ruleRegrantQueue`, coalesced per rule, as `bu-tree-recompute.ts` queues the rule-wide kinds.

The other passes need no new selection, only the new expander:

- **A write to the record** (`evaluateAllForRecord`): the per-record switch reads the column and calls the kind's expander. A changed column withdraws the old anchor's users and grants the new anchor's in the same diff, as a changed user column does today.
- **The whole-rule pass** (`evaluateRule`, the boot backfill, a rule write): `desiredGrantsForRule` expands each matched row's anchor, memoised per anchor for the length of the pass, so the pass costs one expansion per distinct anchor, not one per record.
- **Bulk writes to the object**: the row-set stash and its cap (`bulk-recompute.ts`) apply unchanged; an unbounded write revokes object-wide and re-grants by whole-rule passes.

**What the design costs, stated rather than hidden.**

- A membership or tree write does work proportional to (records naming an affected anchor) × (moved users). It never scans the object and never reads the rule's whole grant set.
- Nothing is memoised across the rows of one bulk membership write, for the reason both existing modules give: each row's verdict is read from the state its own dispatch sees. The revoke is idempotent, so repeats are wasted work, not wrong work.
- A failed read during the revoke half is logged at `warn` naming the rule and the anchor, and the write is not failed, as in both existing modules. The grants it could not judge stay until the rule's next pass. [Open item O3](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card) asks whether a membership write should instead be refused when its revocation could not run.
- A record write whose anchor expands to many users writes that many grant rows inside the record's own write. [Open item O1](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card) measures it and decides whether the grant half of a record write is queued above a bound; the revoke half of a record write is never deferred.

### D5 — Every door gives one verdict

A sharing rule reaches storage through four doors, and "an authoring shape is only as safe as the least-validating path that writes it" (`sharing.zod.ts`). One verdict function answers all four, as `userRecipientRefusal` already does for a `user` recipient:

> For `expandAs: K`, the named field exists on the object as served (extension fields folded in), is single-valued, and has the type K's row of the [D1](#d1--the-authoring-shape-one-optional-key-on-the-field-recipient-declared-never-inferred) table requires.

| Door | Today for `field` | With `expandAs` |
|---|---|---|
| A stack's `sharingRules[]` (spec parse, then lint) | grammar of `value` only | parse: `expandAs` only with `type: 'field'`, value in the enum. Lint, `error`: the verdict above; and red line ② of ADR-0105 D6 for the two unit kinds on an object with `tenancy.enabled: false`, where a unit has no organization to resolve in |
| `POST …/sharing/rules` (`defineRule`) | grammar only | the verdict; `VALIDATION_FAILED` under the recipient |
| The `/data` door on `sys_sharing_rule` (the Setup form) | none for `field` | a guard beside `bindRuleRecipientGuard` gives the same refusal with the same sentence |
| Every evaluation pass (the last line, for rows the doors did not judge and for metadata that changed afterwards) | wrong column: nobody, one warning per rule | the verdict, judged from the registry on every pass: a mismatch grants nobody, warns once per rule per cause, and the next pass withdraws what the rule had granted |

The lint finding is new surface only: it judges rules that carry `expandAs`. Whether a rule **without** `expandAs` that names a non-user column should also become a lint error is a narrowing of what publishes today and is left to its own card ([open item O5](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card)).

### D6 — What moves with the key

The readers that must move in the same PR as each phase's enum value, so that no reader describes a surface that no longer exists:

- **Spec**: `sharedWith` in `packages/spec/src/security/sharing.zod.ts` (the key, its refusal, the `field` paragraph of the `ShareRecipientType` docblock, and the two out-of-date sentences on membership-reactive materialisation named in [Context §4](#4-three-premises-of-the-card-corrected-against-main)); the runtime contract in `packages/spec/src/contracts/sharing-service.ts` (`SharingRuleRow`, `DefineSharingRuleInput`). `ShareRecipientType` and `SharingRuleRecipientType` keep their seven members: the equality pin between them does not move.
- **Storage**: `sys_sharing_rule` gains one nullable column for the kind (proposed `recipient_expand_as`; null reads as "users"), with the Setup form's picker filtered by it. `sys_record_share` does not change.
- **Service**: the declared-rule translator, `defineRule`, the per-record switch, `desiredGrantsForRule`, the column verdict, and the anchor-scoped recompute of [D4](#d4--the-recompute-is-scoped-by-anchor), in a module of its own beside the two existing ones.
- **Lint**: the verdict rule of [D5](#d5--every-door-gives-one-verdict), and the `field` row of the red-line table in `validate-org-axis-red-lines.ts`, which today says a `field` recipient walks no tree.
- **Module headers**: the recipient tables in `bu-tree-recompute.ts` and `recipient-membership-recompute.ts`, each of which lists `field` as reading nothing.
- **The ledgers ADR-0057 D8 names**: the liveness ledger entry for the key, the conformance matrix, the dogfood `sharing-rules` row.
- **Authoring text**: the sharing-rules docs page and the published skill that teaches sharing rules, including the sentence of [D2](#d2--what-a-record-is-shared-with) on who chooses the audience.

### D7 — Phases

| Phase | Adds | Gate |
|---|---|---|
| 1 | `expandAs: 'business_unit'` and `'unit_and_subordinates'`, single-valued, with everything in D3 to D6 | this record accepted; questions 2, 4 and 5 answered |
| 2 | `expandAs: 'team'` | question 1 answered for team; phase 1 landed and its measurements ([O1](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card), [O2](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card)) read |
| 3 | `expandAs: 'position'` | questions 1 and 3 answered; the movement sources of the position expander measured ([D3](#d3--the-floor-no-kind-without-its-recompute)) |

Each phase is a narrowing-free addition (`Metadata-protocol: added`), moves a permission boundary, and lands as Tier H with a contract review of record, as ruling `7303145570` says of the first.

### D8 — A rule that shares with nobody

Ruling `7303145570` left open whether to warn when a rule's recipient resolves to nobody. Proposed ([question 4](#questions-for-the-maintainer)):

- **Never per record.** An empty column, or a unit with no members, is data. A warning per record would bury the log on the first import.
- **Once per whole-rule pass**, at `warn`, when an active record-relative rule matched one or more records and produced no grant at all: every column empty, or every anchor expanding to nobody. That is the shape of a misconfigured rule, and of the specimen in [Context §2](#2-the-need) (records present, nobody shared with). The pass result (`SharingRuleReconcilePassResult`) already carries `matchedRecords` and `expandedUsers`, so `POST …/sharing/rules/:id/evaluate` answers the same fact to the administrator who asks.
- **A column that is the wrong type** is not this case: it is [D5](#d5--every-door-gives-one-verdict)'s refusal.

## Consequences

**Positive**

- "Share each record with the unit it names" is one declared rule. No per-unit rule set, no application script, no grants to regenerate after an import.
- The read side is untouched: no gate, filter, leaf or explain path changes, so the change cannot widen a read by a compile error. Its whole risk sits in materialisation, where the existing reconcile already diffs desired against granted.
- The rule-wide and record-relative forms of a kind share one expander and one set of movement sources, so a future correction to either reaches both.

**Costs and risks**

- **Grant rows grow with unit size.** A record naming an anchor of N users holds N grant rows per rule. 1,923 policies each shared with a 500-person subtree is about 960,000 rows; a document held at the root of a 20,000-person organization is 20,000 rows by itself. This is the product rule-wide unit rules already materialise (matched records × members), but the record-relative form makes "every record, its own unit" the ordinary case. [O1](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card) and [O2](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card) measure it before phase 2; the alternative that removes the product is recorded under [Alternatives considered](#alternatives-considered), with what would re-open it.
- **A membership write now reads application objects.** A directory sync that moves one person between units costs, per record-relative rule, one indexed read of the records naming the affected anchors and the deletes and inserts for that one person. A re-parent high in the tree costs that for every member of the moved subtree, with the grant half queued.
- **One column edit can share with many people** ([D2](#d2--what-a-record-is-shared-with)). The mitigation is authoring guidance and the column's own write permission; nothing in the engine can tell a deliberate audience from a careless one.
- **One more recompute module** and one more column on `sys_sharing_rule`.

## Non-goals

- **`owner`-type rules** ("share the records owned by members of X") stay removed. Their recompute is a different problem (it keys on the owner, not on a column), and this record does not design it.
- **A `manager` kind** stays refused (#14103 ruling). The manager chain has no recompute module and this record adds none. The record still stores the manager in a user field.
- **Dotted paths.** `value` names one field on the record. "The owner's unit" is authored as a unit column on the record (the owning-unit stamp where the object has one), never as a walk from `owner_id`.
- **Changing what a grant row is**, or how a grant is read.
- **A `queue` kind**, and **multi-valued columns** for the non-user kinds.
- **The commercial boundary.** The record-relative unit kinds sit on the same side of the open/paid seam as the rule-wide unit recipients (ADR-0057's seam note keeps explicit sharing recipients open). Any other line is `objectstack-ai/cloud`'s to draw.

## Alternatives considered

- **Infer the kind from the field's type; a second key only for the width** (the card's sketch: `expand: 'unit' | 'unit_and_subordinates'`). Rejected for the four reasons in [D1](#d1--the-authoring-shape-one-optional-key-on-the-field-recipient-declared-never-inferred), the third above all: another author's edit to a field must not change who a rule shares with.
- **New members of `ShareRecipientType`** (`field_business_unit`, `field_unit_and_subordinates`, …). No new key and no new column, and each member would map onto one expansion. Rejected: it doubles the enum for every kind, splits "the record-relative recipient" across five names that every reader of `field` (the Setup picker, the red-line table, both recompute modules' door checks) must learn, and breaks the equality between the authorable enum and the runtime union in five places instead of none.
- **A different name for the key.** `expand` (the card's) reads as a boolean; `as` is too short to grep; `holds` describes the column but reads wrongly for a width (`holds: 'unit_and_subordinates'`); `recipientKind` collides with the vocabulary of `type`. `expandAs` is proposed; the contract review may rename it without touching the design.
- **Set-typed grant rows resolved at read time**: materialise one row per (record, unit) and let the read leaf match it against the caller's units and their ancestors. It removes the row product and the whole recompute obligation, since membership would be read per request. Not taken: ADR-0111 D7 fixes an enforced grant row to a user and ADR-0155 fixes the read leaf to `recipient_id = caller`; every reader of `sys_record_share` (both gates, the leaf, the write form, share lists, explain, the knowledge re-check) would gain a second arm, on the read path of every private object. It is also outside both rulings, which describe re-materialisation. It is the record to open if [O2](#open-items-not-blocking-acceptance-each-becomes-a-reading-on-its-card) measures a row count the table cannot carry.
- **Row-level security with a membership key** (`ObjectSchema.membershipKeys`, then `record.owning_unit in current_user.KEY`). It is read-time and already ships, and it fits an exact-unit match. It cannot express "and subordinates" (a flat key has no ancestors), it restricts through permission sets where a sharing rule widens per `condition`, and its key is capped. It stays the documented route for applications that want read-time membership and no materialisation.
- **Status quo with documentation** (the card's option B). Declined by both rulings.

## Questions for the maintainer

Each is answered on the PR; the answers are recorded in the Status line by a governed edit.

1. **Scope.** The two rulings differ ([Context §3](#3-the-two-rulings-and-how-this-record-reads-them)). **A** (this record's reading, recommended): the 2026-12-20 ruling governs; team and position are in scope, each as its own phase behind the unit. **B**: the 2026-12-01 line 「团队和岗位等有人要再加」 still holds; phases 2 and 3 stay in this record as design, and no card is cut for them until someone asks. Phase 1 is the same under both.
2. **Shape.** **A** (recommended): the declared key of [D1](#d1--the-authoring-shape-one-optional-key-on-the-field-recipient-declared-never-inferred). **B**: infer the kind from the field's type, with a width key. **C**: new enum members.
3. **How a field says it holds a position** (phase 3 only). **A** (recommended): a single-valued text field carrying the `position-ref` picker, the shape `sys_user_position.position` has; lint refuses a text field without it. **B**: defer the position kind until the spec has a typed reference to a catalog item. **C**: drop the position kind from this record.
4. **A rule that shares with nobody.** **A** (recommended): [D8](#d8--a-rule-that-shares-with-nobody), one line per whole-rule pass, never per record. **B**: no warning; the evaluate answer is enough.
5. **Multi-valued columns for the non-user kinds.** **A** (recommended): refused in phase 1; a record names one unit. It keeps the reverse read ([D4](#d4--the-recompute-is-scoped-by-anchor) step 3) on an index and the revoke exact. **B**: admitted from the start, at the cost of a contains-read over the object on every membership write.

## Open items (not blocking acceptance; each becomes a reading on its card)

- **O1 — The grant half of a record write.** Measure insert latency for a record whose anchor expands to 10, 100, 1,000 and 10,000 users, on PostgreSQL and MySQL. If the synchronous grant half is not acceptable at the larger sizes, queue it above a measured bound; the revoke half stays synchronous.
- **O2 — Row count.** Measure `sys_record_share` at 100,000 records × a 1,000-user anchor (reads through the ADR-0155 leaf, a whole-rule pass, a root re-parent). The reading decides whether phase 2 proceeds on this model.
- **O3 — A revocation that could not run.** Today both membership modules log and let the write through. Decide on the phase 1 card whether a record-relative revoke that failed should fail the membership write instead; whatever is decided applies to the rule-wide kinds too, on its own card.
- **O4 — Explain.** A rule grant already names its rule. Whether the share list also names the anchor ("through unit X") is a follow-up, not a condition.
- **O5 — The user form's lint.** Whether a `field` recipient without `expandAs` that names a non-user column becomes a lint error ([D5](#d5--every-door-gives-one-verdict)) is a narrowing with its own card and its own ADR-0087 disposition.
- **O6 — Setup.** The rule form's recipient picker (kind select, field list filtered by kind) is a `ui/` card after phase 1's server half.

## Implementation split

Cut after acceptance, in this order; each is Tier H at landing and owes a contract review.

1. **Phase 1, server**: spec key and contract, storage column, expander wiring, the anchor-scoped recompute for the two unit kinds, the four doors, lint, pins (the equality pin of D2; the D3 matrix: in subtree, moved out with no record write, moved in with no record write, deactivated, member added, member removed, each for both kinds; the enumerating pin over movement sources), ledgers, docs and skill text. One card; the spec key is never authorable in a release that lacks its recompute.
2. **Phase 1, measurements**: O1 and O2, as readings on the card.
3. **Phase 1, Setup form** (O6).
4. **Phase 2** and **phase 3**: one card each, after their gates in [D7](#d7--phases).

## Verification notes

Read-only readings of `objectstack-ai/objectstack` at `e753691f`. Nothing was run against a database for this record.

| Reading | Where |
|---|---|
| Seven authorable recipient kinds | `packages/spec/src/security/sharing.zod.ts#ShareRecipientType` |
| The `field` check at parse is the field-name grammar and nothing else | the `superRefine` on `sharedWith` in `packages/spec/src/security/sharing.zod.ts` |
| Whether the column holds users is judged at run time; a wrong column grants nobody and warns once | `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#fieldHoldsUsers`, `#fieldRecipientColumnIsUsable` |
| No lint rule judges a `field` recipient's column type | `git grep -ln "fieldHoldsUsers\|user-typed" -- packages` names five source files and two changelogs; the one under `packages/lint` (`packages/lint/src/validate-org-axis-red-lines.ts`) mentions it in a comment table and judges nothing |
| The per-record switch and the whole-rule pass for `field` | `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#expandRecipientForRecord`, `#desiredGrantsForRule`, `#evaluateAllForRecord` |
| Both membership passes decline a `field` rule | `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#revokeRuleGrantsForRetiredRecipients`, `#reconcileRuleForUser` |
| The unit-graph recompute, its two kinds and its two tables; `field` listed in its header table as reading no tree | `packages/plugins/plugin-sharing/src/bu-tree-recompute.ts#BU_TREE_RECIPIENT_TYPES`, `#BU_GRAPH_OBJECTS` |
| The membership recompute and its two sources | `packages/plugins/plugin-sharing/src/recipient-membership-recompute.ts#RECIPIENT_MEMBERSHIP_SOURCES` |
| A rule grant is keyed by its rule: one row per (rule, record, user) | `packages/plugins/plugin-sharing/src/sharing-service.ts#grant`; `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#ruleGrantScope` |
| A unit anchor is resolved by id inside the rule's organization | `packages/plugins/plugin-sharing/src/business-unit-graph.ts#seedIsUsable` |
| No runtime code declares `sys_position` | the header of `packages/plugins/plugin-security/src/__tests__/legacy-catalog-objects.testkit.ts` |
| The platform's own position column is text with the `position-ref` picker | `packages/plugins/plugin-security/src/objects/sys-user-position.object.ts#SysUserPosition`, field `position` |
| The owning-unit stamp is a lookup to `sys_business_unit` | `packages/spec/src/data/injected-system-column-provenance.ts#OWNING_BUSINESS_UNIT_FIELD_DEF` |
| A single-valued authored reference column is indexed without a declaration | the header of `packages/drivers/driver-sql/src/sql-driver-31882-reference-index-dialects.test.ts` |
| Red line ② covers the two rule-wide unit kinds and lists `field` as walking no tree | `packages/lint/src/validate-org-axis-red-lines.ts#BU_TREE_RECIPIENT_TYPES` and the table above it |
| The re-grant queue and the per-write row cap | `packages/plugins/plugin-sharing/src/rule-hooks.ts#ruleRegrantQueue`; `packages/plugins/plugin-sharing/src/bulk-recompute.ts#RULE_RECOMPUTE_ROW_CAP` |

Prior rulings read: `node scripts/pm/check-prior-rulings.mjs --card 38414` with the terms `sharing rule, recipient, business unit, unit_and_subordinates, materialis, membership` at `e753691f`: 47 ADR decision candidates, of which ADR-0142 D2 and D7, ADR-0058 D3 and ADR-0057 D5 to D8 bear on this surface and are cited above; one ruling recognised on the card's thread by shape (`7303145570`), and `7879749085` read by hand.

## References

- Card [#38414](https://github.com/objectstack-ai/objectstack/issues/38414); related, not children: #14103 (the `field` recipient), #15072 (its executor), #7729 (the unit-graph recompute), #4779 (revoke now, re-grant later), #25234 (membership keys for row-level security).
- [ADR-0049](./0049-no-unenforced-security-properties.md), [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md), [ADR-0058](./0058-expression-and-predicate-surface.md) D3, [ADR-0078](./0078-no-silently-inert-metadata.md), [ADR-0087](./0087-metadata-protocol-upgrade-contract.md), [ADR-0090](./0090-permission-model-v2-concept-convergence.md), [ADR-0091](./0091-grant-lifecycle-and-recertification.md), [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md), [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md), [ADR-0117](./0117-owning-business-unit-record-stamp.md), [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md), [ADR-0142](./0142-ownership-queue-membership-claim-and-assignment-rules.md), [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md).
