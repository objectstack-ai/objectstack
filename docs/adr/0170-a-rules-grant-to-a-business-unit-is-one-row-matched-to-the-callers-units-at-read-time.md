# ADR-0170: A rule's grant to a business unit is one row, matched to the caller's units at read time

**Status**: Proposed (2026-12-24) — draft, design record only. `docs/adr/**` is a Tier H governed surface (Prime Directive #14): the maintainer's merge adopts this record, and until then every decision below is a proposal except where it repeats a ruling. **This record declares; it implements nothing**: no schema, no code, no test, no changeset. Its three questions are answered, A on each ([Questions, answered](#questions-answered)). Three further details are proposed and not ruled ([Proposed here, not yet asked](#proposed-here-not-yet-asked)).

- **Date**: 2026-12-24
- **Card**: [#38414](https://github.com/objectstack-ai/objectstack/issues/38414) (area:data, p3).
- **Ruling it serves**: ruling record [`8000574017`](https://github.com/objectstack-ai/objectstack/issues/43967#issuecomment-8000574017) on #43967 (2026-12-23). Question, verbatim: 「共享记录继续按人存,还是改成按业务单元存?」 Option tapped, verbatim: 「改成按业务单元存(推荐)」, with the consequence line 「十万份保单只存约十万行,人员变动不用改数据。先出新设计给你看,功能晚些开工,工作量还没估。」 The record says what it settles: "the model of ADR-0169 with one grant row per person does not stand. Grants of a rule are to be stored per business unit. The new design goes to the maintainer first, and nothing is built before that."
- **Rulings it keeps**, all on the card: ruling record [`7303145570`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7303145570) (2026-12-01, 「做,先落业务单位」), whose floor stands and is quoted in [D2](#d2--the-persons-units); [`7879749085`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7879749085) (2026-12-20, 「都按你的推荐」: a design note first); [`7934184461`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7934184461) (2026-12-22, 「三种都做，单位先上」: questions 1 to 5 of ADR-0169, A on each); [`7986190346`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7986190346) (2026-12-23, 「支持,接受升级时的空窗」: a bounded window for a change of definition, and for nothing else).
- **Changes**: [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D7 (an enforced grant row names a user); [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) (the share-grant leaf reads user rows); and, in [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md) for the two unit kinds, D2's grant row, D3 and D4. ADR-0169 carries a dated note. The dated notes on ADR-0111 D7 and on ADR-0155 are owed when the behaviour lands, by the seat that lands it: an implementation PR does not carry `docs/adr/**`.
- **Revisits**: [ADR-0139](./0139-engine-internal-semi-join-leaf-readable-parent-ids.md) D1's "⛔ No second leaf", for one more leaf and nothing else ([D3](#d3--the-read-arm)).

## TL;DR

1. **One row per rule and record.** A rule that shares with a business unit writes one `sys_record_share` row for each record it matches. The row names the unit and the width: that unit alone, or that unit and the units below it ([D1](#d1--the-row)).
2. **The person's units are read once per request.** A unit row admits a person when its unit is among them. Nothing about a person's units is kept between requests ([D2](#d2--the-persons-units)).
3. **Membership and tree changes write no grant.** A person joins, leaves or moves, a unit moves or is switched off, a membership date passes: the next request reads the new answer ([D5](#d5--what-changes-a-row-and-what-is-still-ordered)).
4. **Today's unit rules move first.** The rule-wide `business_unit` and `unit_and_subordinates` rules move to this storage before anything else. `expandAs`, the key of ADR-0169, comes second and adds only where the unit id comes from ([D7](#d7--order-of-work-and-moving-the-stored-rows)).
5. **Manual sharing still names a person.** `grant()` keeps refusing every other recipient (ADR-0111 D7).

## Context

Code was read at `72912a29` (2026-12-24).

**Words.** A **business unit**, or **unit**, is any node of the unit tree (`sys_business_unit`), whatever its `kind`: company, division, department, office or cost center. `kind` is for grouping and reporting and does not affect sharing. A **unit rule** is a sharing rule whose recipient is `business_unit`, `unit_and_subordinates`, or `field` with `expandAs` of either word. A **unit row** is a grant row that names a unit. A **person row** names a user. A **request** is one engine operation with the checks inside it; one HTTP call may make several.

A rule's grant is stored today as one `sys_record_share` row per rule, record and person. ADR-0169 kept that (its TL;DR 4) and paid for it twice.

- **Rows.** A record that names a unit of N people costs N rows. The ruling's example, 100,000 records and a unit of 1,000 people, is 100 million rows. Reading record [`8000139608`](https://github.com/objectstack-ai/objectstack/issues/43967#issuecomment-8000139608) on #43967 extrapolates them to 62 to 72 GB on PostgreSQL and 119 to 136 GB on MySQL.
- **Movement.** Every change to a membership or to the tree must find the stored rows and rewrite them, in order against every other writer. ADR-0169 D4 needs counters, a stored rule list, locks on every membership and tree write, and a queued re-grant for that.

Both costs come from storing people. This record stores the unit.

Reading membership when access is judged is not new. The record queue does it ([ADR-0142](./0142-ownership-queue-membership-claim-and-assignment-rules.md) D3), and `packages/plugins/plugin-sharing/src/business-unit-graph.ts#reachesUser` already answers, for one person, whether a unit reaches them, by climbing from that person's memberships.

## Decision

### D1 — The row

| Rule recipient | `recipient_type` of the row | `recipient_id` of the row |
|---|---|---|
| `business_unit` | `business_unit` | the unit the rule names |
| `unit_and_subordinates` | `unit_and_subordinates` | the unit the rule names |
| `field` with `expandAs` of either word | that word | the unit the record's column holds |
| every other recipient | `user`, as today | the person |

- **The width is the row's type.** The units below are never written out, so a change to the tree touches no row.
- **A row depends on the rule and the record, and on nothing else.** A pass writes the row for any unit id that is not empty. It does not ask whether the unit exists, is active or belongs to the rule's organization. That is judged when access is read ([D2](#d2--the-persons-units)), so no write to a unit or to a membership can make a row wrong. An empty column writes no row and shares with nobody.
- **Vocabulary.** `recipient_type` gains the value `business_unit`. `unit_and_subordinates` is already in `packages/spec/src/contracts/sharing-service.ts#RecordShareRecipientType`. The row's key (`packages/plugins/plugin-sharing/src/share-grant-row.ts#shareGrantKey`) already covers type and id. The row carries an access level, an organization and a `source_id`, as a person row does.
- **Only the rule engine writes a unit row.** `grant()` refuses one from every other caller, as ADR-0111 D7 has it.
- **Public objects.** ADR-0111 D7's refusals that read the object still apply when the row is written. The one that reads the recipient cannot be asked of a unit, so it moves to the read: on a public object a unit row has effect for an external member only, as every grant has there.

### D2 — The person's units

For the person a request names, two sets are read:

- **direct**: the units in which the person holds a membership that is in force now, where the unit exists and is active;
- **reach**: `direct`, and every active unit above one of them, climbing only through active units.

A `business_unit` row admits the person when its unit is in `direct`. A `unit_and_subordinates` row admits the person when its unit is in `reach`.

- **One implementation.** This is the answer `reachesUser` gives for one unit, read for all units at once, and one implementation serves both questions. A pin holds, on random trees, that the people `packages/plugins/plugin-sharing/src/business-unit-graph.ts#expandUnitMembers` and `#expandUsers` return for a unit under one organization's screen are exactly the people whose `direct` and `reach` for that organization contain it. Its cases include a unit switched off (it admits nobody, and nothing above it is reached through it), a membership outside its dates, a unit id with no row, and a unit of another organization.
- **Organization.** The sets are read per organization, under the strict screens the unit graph applies today: equality on unit rows and on membership rows. A row is matched to the sets of the organization it carries, never to a union. [P1](#p1--the-organization-a-row-is-matched-under) proposes this and says whom it changes. A composition with no organization object screens nothing, as today.
- **Nothing is kept between requests.** The sets are read once per request and dropped with it. They belong to the operation and not to the caller's context object: a context that lives for hours (a job, a flow run, a stream) reads them again at each operation it starts. ⛔ No cache outlives a request. This is the floor of ruling `7303145570`, whose record says: "the key does not ship without re-materialisation that reacts to membership changes and to tree changes. Otherwise a person who left the unit keeps access." Ruling `8000574017` replaced the mechanism, and nothing is materialised from a membership now. The floor reads: a person who left a unit has no access through it at the next request.
- **A read that fails.** If the sets cannot be read to completion, no unit row admits the person for that request, and the failure is logged at `warn`. It is never read as "every unit". Owner, queue and person rows still decide the request. This is the answer ADR-0142 D2 gives an admission consumer (ruling record [`6594432222`](https://github.com/objectstack-ai/objectstack/issues/29604#issuecomment-6594432222) on #29604). Nothing stored is derived from the sets, so a failed read removes nothing.
- **Two identities.** A request made on behalf of another person reads each identity's own sets, as it builds each identity's own filter today.

### D3 — The read arm

`packages/plugins/plugin-sharing/src/sharing-service.ts#buildReadFilter` adds the unit rows beside today's person arm: one arm per row type and organization, present when the person's set for it is not empty.

- **The set.** U(object, type, organization, units, levels) is the set of `record_id` values over the `sys_record_share` rows with `object_name = object`, `recipient_type = type`, `organization_id = organization` where there are organizations, `recipient_id` among `units`, a `record_id` that is neither NULL nor empty and, where `levels` is given, an `access_level` in `levels`. It is read as ADR-0155 D-0 reads its own set: with system authority, no cap and no ordering. The arm denotes the whole of U, so list, count and aggregate agree.
- **Its own brand.** ADR-0155 D1 gives each meaning a brand of its own, and a new leaf needs a Tier H record. This is that record, for this one leaf. Its name and representation are the leaf PR's.
- **No new compiler.** `packages/spec/src/data/fixed-read-leaf.ts#FixedInnerRead` already describes a match against a list (`memberOf`). An evaluator that compiles a leaf from its description needs the new leaf declared and pinned. ADR-0155 D5's rule holds for each evaluator: it evaluates the leaf exactly, or refuses it loudly.
- **What the seam checks.** The leaf carries the person its units were read for. The engine seam checks that person against the reading context, as it checks the recipient today. It cannot derive a person's units, so the organization and the unit ids are the producer's statement, as the access levels of the write form are. No request can spell the leaf and it does not survive a wire (ADR-0155 D1).
- **Where it cannot run.** On an object whose evaluator does not declare the leaf, a unit rule is refused at the save door as inert, as ADR-0155 refuses a grant there today. ⛔ It is never served by falling back to person rows. So a driver outside this repository that declares today's leaf and not this one loses its unit rules at the upgrade, until it declares it. M2 names such objects in the boot report ADR-0111 D10 asks for.

### D4 — Every reader of a grant row

A reader left out means access lost or access wrongly explained, so the list is part of the decision.

| Reader | What it does with a unit row |
|---|---|
| Lists, counts, aggregates, analytics, the knowledge re-check | [D3](#d3--the-read-arm) |
| The update filter and the edit check on one record (`packages/plugins/plugin-sharing/src/sharing-service.ts#buildWriteFilter`, `#writeVerdicts`) | the same match, for rows at an edit level. A share still never gives delete (ADR-0111 D3) |
| The rule engine's own passes | read a unit rule's rows as record and unit. Every pass that compares a row's recipient with the people a rule reaches moves in the same PR: the whole-rule pass, the declared-rule pass and its recipient check at start, the per-record and per-person passes, and the recomputes after a unit-graph write or a passed date. A pass left behind would remove unit rows as rows of nobody |
| Permission explanation (`packages/plugins/plugin-security/src/explain-engine.ts`) | says whether the person is admitted, through which unit and by which rule, from the sets of [D2](#d2--the-persons-units) |
| A record's share list (`packages/plugins/plugin-sharing/src/sharing-service.ts#listShares`) | one line per unit and width, with the rule's name. People are not listed one by one |
| A person's own read of `sys_record_share` (ADR-0111 D5) | today the rows that name the person or that the person granted. It gains the rows that name one of the person's units, matched as in D2 |
| The "Granted to Me" list view of `sys_record_share` | the same rows. Its stored filter names the user type today; how it says "one of my units" is M2's |
| Recipient names in lists | both row types already resolve to the unit object |
| Public objects | [D1](#d1--the-row) |

M2's read side repeats this census by search on its own head. Readers outside this repository were not searched.

### D5 — What changes a row, and what is still ordered

| Event | Rows written |
|---|---|
| A person joins, leaves or moves; a membership date passes | none |
| A unit is created, moved in the tree, switched off or on, moved to another organization, or deleted | none |
| A record is created, or its unit column or an input of the rule's condition changes | at most one removed and one added per rule |
| A rule is switched off or deleted, or what it gives changes | one delete keyed by the rule |
| A rule's access level is lowered | one update keyed by the rule |
| A rule is created or switched on; the upgrade | one whole-rule pass, one row per matching record |

A row that names a unit which is deleted or has left the organization admits nobody. Removing it is housekeeping and never a condition of access.

**What is still ordered.** A row depends on the rule and the record only, so three pairs of writers can still disagree. Each is ordered in the database and not in a process, so it holds on several instances.

1. *A record write against a pass.* A pass writes a record's row only while it holds that record's row lock and has read there the values it judged. It asks for the lock without waiting, because its page holds other rows meanwhile. A record that is held or has changed it sets aside and judges again after its page, and it is not complete until none is set aside. It cannot leave such a record to the other write, which may have read the rules before this one existed (pair 3).
2. *A rule write against a pass.* The delete or the update of the table above runs in the transaction of the rule write. Each page of a pass reads the rule again, under a lock, in the transaction that writes the page, and writes nothing for a rule that is off, gone or changed. For a stored rule the lock is on the rule's row. A declared rule is switched in the activation ledger, where a rule that was never switched has no row; M2 says which row orders it.
3. *A rule created during a record write.* A record write reads the stored rules of its object after it holds the record's row, with a read that sees what was committed by then (ADR-0169 D4, "What it needs"). So either the write sees the rule and writes the row, or the rule's first pass locks the record after the write and reads the new value.

M2 proves each by forcing the interleaving, on two connections and on two instances, on PostgreSQL, MySQL and SQLite, the dialects the SQL driver's row lock is measured on. Any other default datasource is under [P3](#p3--a-default-datasource-without-transactions) until it has the same proof.

**A change of definition** is what ADR-0169 D4 lists under that name: a declared rule changed or removed by a publish or an upgrade, a change to the object or field a rule names, and two versions serving one deployment. It keeps the five lines of ADR-0169 D4 ("Changes of definition") and the bounded window of ruling `7986190346`, whose record adds: "The window is for a change of definition only: a person who leaves a unit, and a unit that moves, lose access with no window."

**A record write under an `expandAs` rule** keeps ADR-0169 D4's rule: the write and the removal of the old row are one transaction, and a write whose removal cannot run fails. The new row joins that transaction, because writing it reads no membership; ADR-0169's queued grant half has no subject. A rule-wide unit rule reads nothing of the record but its condition, and its record write is evaluated as for every other rule kind.

Three pieces of ADR-0169 D4's surface ("What it needs") are still needed, and the rest of that list falls away: the unit of work a code-registered hook may ask for (item 2 and the `expandAs` record write); a row lock with a read under it that sees what was committed before (items 1 and 3); and a lock request that does not wait (item 1).

### D6 — What is no longer needed

For the two unit kinds: ADR-0169 D4's epoch rows, stored rule list, locks on membership and tree writes, per-anchor withdrawal and queued re-grant, and the recomputes after a unit-graph write or a passed membership date. The dated note ADR-0131 D2 was owed for the rule list falls away with the list.

Two things stay:

- The recompute after a unit-graph write, for a queue rule whose queue holds a unit. The pass after a passed date, for such queues, for position assignments and for the primary-unit projection. Those kinds still store people.
- The warning for a rule whose unit reaches nobody (`packages/plugins/plugin-sharing/src/sharing-rule-service.ts#warnOnEmptyUnitExpansion`, and ADR-0169 D8 for `expandAs`). It asks the expander and decides no row.

### D7 — Order of work, and moving the stored rows

| Milestone | Done when | Size (estimate) | Approval |
|---|---|---|---|
| M1 Groundwork | Six pieces are pinned and nothing uses them yet: the leaf (spec, engine seam, analytics compiler, explainer); the SQL family's declaration of it, pinned per dialect; the person's units; the hook's unit of work; the reading on locked reads; the bench, with MySQL and a unit rule | +3,400 to 5,900 lines, six PRs | ordinary review |
| M2 Unit rows | Today's rule-wide unit rules store one row per rule and record. Every reader of [D4](#d4--every-reader-of-a-grant-row) understands it, the pairs of [D5](#d5--what-changes-a-row-and-what-is-still-ordered) are proved and the stored person rows are moved. No new key | +5,100 to 8,300 lines, six to eight PRs | governed approver |
| M3 `expandAs` | A rule may name the unit a record's column holds, with what the note on ADR-0169 says stands. Its skill text, and its Setup form, whose drawings go to the maintainer first | +1,500 to 2,500 lines, the text and the form | governed approver |

The task list is kept on the topic's tracking card, not here.

- **Readers before the writer.** Every reader of D4 understands a unit row before any PR writes one.
- **Approval.** M2 and M3 go to the governed approver: "It moves a permission boundary, so the PR is Tier H" (ruling `7303145570`; `7934184461` and `7986190346` keep the tier). M1 changes nobody's access and touches no governed path, so it lands by ordinary review; that is this record's reading of "the PR".
- **Sizes** rest on the five PRs that built ADR-0155's leaf (#35739, #35839, #35893, #35945, #36116). The hook's unit of work, the locked reads and the proof of the pairs have no precedent and are the least certain.
- **Open PRs.** M2's pass work starts after six PRs that were open on 2026-12-24 and change the same files: [#44679](https://github.com/objectstack-ai/objectstack/pull/44679), [#44723](https://github.com/objectstack-ai/objectstack/pull/44723), [#44572](https://github.com/objectstack-ai/objectstack/pull/44572), [#44822](https://github.com/objectstack-ai/objectstack/pull/44822), [#44811](https://github.com/objectstack-ai/objectstack/pull/44811) and [#44790](https://github.com/objectstack-ai/objectstack/pull/44790).

**Moving the stored rows.** At its first start the new version gives each unit rule one pass. The pass writes the rule's unit rows and, once they are complete, removes the rule's person rows ([P2](#p2--when-the-upgrade-removes-a-rules-person-rows)). The new version reads both shapes, so on its instances nobody loses access during the pass.

**Two versions side by side.** The old version reads person rows only. Its own passes write person rows back and remove the rows it does not understand. So while both versions serve one deployment:

- a leftover person row can admit a person who has since left the unit. This is the window of [question 3](#questions-answered);
- access through a unit rule can be missing for a time, most of all on an old instance once the person rows are gone. This fails closed, and P2 proposes it.

The window ends when no old instance serves and the pass has left the rule with unit rows only. An old instance can write person rows back after a clean run, so the pass does not stop at the first one. M2's upgrade PR states what ends it, and is held to the five lines of ADR-0169 D4 for a change of definition.

**Going back.** An old version started again rebuilds person rows by itself. For a stored rule it does so at every start. For a declared rule it does so only when the recorded version of the declaration is not its own, so the move records a version the old one does not compute (`packages/plugins/plugin-sharing/src/declared-rule-backfill.ts#declaredRuleVersion`). Until that pass ends, access through the rule is missing on the old version, never left over. The unit rows it has not yet removed admit nobody there.

## Questions, answered

The maintainer chose option A on each on 2026-12-24, 11:44Z. The claim record [`8031798223`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-8031798223) on the card records the choice. Each question was weighed on four axes: real business need, long-term soundness, guarding against a mistake by an AI author, and not spreading scope. Only what decided each is kept.

**1. What is stored? Answered: A.**

- **A**: one row per rule and record, naming the unit. Ruling `8000574017` chose this.
- **B, rejected**: store nothing, and judge the rule when a record is read ("the condition holds and the record's unit is one of mine").
- *What decided it*: long-term soundness. Under A, lists, explanation, the share list and manual shares read one table, and a wrong rule leaves rows an administrator can see, count and delete. Under B two mechanisms stand side by side for good, every rule's condition enters every query on its object, and a wrong rule leaves no trace in the data. B stores nothing and was faster in the readings at 10,000 and 100,000 visible records. It is the option to reopen if R1 shows A too slow.
- One row per person is not an option: ruling `8000574017` replaced it.

**2. Do the rule-wide unit rules in use today move as well? Answered: A, and first.**

- **A**: they move to unit rows, before `expandAs`.
- **B, rejected**: only rules with `expandAs` are stored by unit.
- *What decided it*: one meaning of "shared with a unit". Under B the same word is stored two ways, depending on where the unit id comes from, and both recomputes stay for good. A customer with a unit rule on a large object would gain only by rewriting the rule. A costs the upgrade pass and its window.

**3. The window while an old and a new version serve one deployment. Answered: A, accepted.**

- **A**: accept it. Until the pass has removed a rule's last person row, a person who has just left a unit can keep access through a leftover row. Ruling `7986190346` accepted this kind of window for a changed declaration. Here it falls on rules that already exist, so it needed its own yes.
- **B, rejected**: stop every server, upgrade, then start. No window, and downtime for every customer with a unit rule.
- *What decided it*: no downtime, and the same treatment as any other upgrade. B depends on an operator following a note, or on a new check at start that refuses mixed versions.

## Proposed here, not yet asked

Three details are proposals of this record, not rulings. They were not shown to the maintainer as questions. Approving the record settles them.

### P1 — The organization a row is matched under

- **Proposal**: a row is matched to the person's units in the organization the row carries, in every posture ([D2](#d2--the-persons-units)). The leaf takes that organization as an input ([D3](#d3--the-read-arm)).
- **Other**: the screen of the rule that wrote the row, which needs a stored fact per row.
- **Whom it changes**: nobody behind a tenant wall and nobody under a stored rule, where a row carries its rule's organization, the rule's screen today. With no wall a declared rule is served deployment-wide: its expander has no screen today, and its rows carry each record's organization. Under the proposal it reaches a person on a record only when the membership, and every unit from it up to the named one, carry that record's organization. With one organization throughout, that is everyone it reaches today. Where they differ it reaches fewer people, never more.
- **Pin**: a row on a record of organization A that names a unit of organization B admits nobody, whichever rule wrote it.
- **What decided it**: one rule for every row, no new column, and a mismatch fails closed. Whether any deployment relies on the wider reach was not measured.

### P2 — When the upgrade removes a rule's person rows

- **Proposal**: per rule, as soon as that rule's unit rows are complete: its pass has ended with no record set aside ([D5](#d5--what-changes-a-row-and-what-is-still-ordered)).
- **Others**: keep them longer; or until no old instance serves, for which no signal was found.
- **Consequence**: once a rule's person rows are gone, a server still on the old version shows less through that rule until it is upgraded, never more. What an old server writes back is the window of [question 3](#questions-answered).
- **What decided it**: missing access is reported by the person who lacks it, left-over access by nobody. R3 is still owed, and goes to the maintainer with the upgrade PR.

### P3 — A default datasource without transactions

The remote Turso arm refuses transactions today (`packages/drivers/driver-turso/src/turso-driver.ts#refuseRemoteTransaction`). [#44542](https://github.com/objectstack-ai/objectstack/issues/44542) is to add a short one for three named callers; a pass is not one of them.

- **Proposal**: such a deployment gets unit rows like every other, once it can keep the order of D5. The passes that write them and the upgrade do not ship to it before that. Until then it keeps what it has today: person rows for its unit rules, recomputed as now, and no `expandAs` (ADR-0169 D5). It says so at boot. The code [D6](#d6--what-is-no-longer-needed) retires stays for it meanwhile.
- **Other**: it keeps person rows for good, which [question 2](#questions-answered) rejected.
- **What decided it**: one shape in the end. Unit rows written without the order would let a rule behave differently by database, with no sign.

## Consequences

- 100,000 matching records are about 100,000 rows per rule, whatever the size of the units.
- A membership or tree write, a directory sync included, does no sharing work for a unit rule.
- Every request that builds a sharing filter reads the person's units once, and its filter carries up to two more arms for each organization the person has units in ([Readings](#readings)).
- Whoever may write the unit column chooses the audience. ADR-0169 D2 says so, and it stands.
- The grant table no longer lists the people a unit rule reaches. A screen or an audit that needs names expands the unit when asked, and gets today's members.

## Not decided here

- **Manual sharing with a unit.** `grant()` is unchanged.
- **Team, then position** (ruling `7934184461`), and queue rules. They follow M3 and store people until their own cards decide.
- **A multi-valued unit column** stays refused (ruling `7934184461`), and so does the injected `owning_business_unit_id` until something writes it (ADR-0169 D1).

## Readings

These are hand-written SQL on hand-made tables. They are **not the product's code**. They give the size of the effect, not a figure to plan with.

**Setup.** One container, PostgreSQL 16 and MySQL 8.0, medians of 7 warm runs. A record table of 1,000,000 rows, of which 900,000 match the rule. 1,111 units on 4 levels (1, 10, 100, 1,000). 20,000 people, each in one unit of the lowest level. A share table with the product's columns and indexes, holding one unit row per matching record. A caller is a short list of unit ids, chosen so that about 1,000, 10,000 or 100,000 records are visible.

**Shapes.** A is the list below, and the same `where` as a count. B, the rejected option of question 1, replaces the last arm with `(status = 'published' and owning_unit in (:units))`. One record by id adds `and id = :one`. The person's units are one recursive query from the person's memberships up the parent links.

```sql
select * from doc
 where owner_id = :me
    or id in (select record_id from share where object_name = 'doc'
               and recipient_type = 'user' and recipient_id = :me and record_id <> '')
    or id in (select record_id from share where object_name = 'doc'
               and recipient_type = 'unit_and_subordinates' and recipient_id in (:units) and record_id <> '')
 order by created_at desc limit 50
```

First 50 records / count, in milliseconds:

| Records the person sees | PostgreSQL, A | PostgreSQL, B | MySQL, A | MySQL, B |
|---|---|---|---|---|
| about 1,000 | 66 / 59 | 66 / 64 | 783 / 591 | 582 / 490 |
| about 10,000 | 80 / 65 | 54 / 55 | 905 / 685 | 616 / 536 |
| about 100,000 | 134 / 132 | 74 / 69 | 7,861 / 7,646 | not measured / about 540 |

- **MySQL at 100,000 visible records.** The same count over person rows took about 8.0 s as well, so the time comes from how MySQL runs the subquery and not from unit rows. With an optimizer hint that builds the id list once it took 1.4 s for unit rows and 1.25 s for person rows.
- **One record by id.** PostgreSQL 0.9, 3.6 and 41.5 ms at the three sizes. MySQL 0.7 ms at the first two; the third was not measured.
- **The person's units through 4 levels.** 0.7 ms on PostgreSQL. Not measured on MySQL.
- **Size.** 900,000 unit rows take 453 MB on PostgreSQL and about 541 MB on MySQL.
- **Writing the 900,000 rows in one statement.** 24 s and 27 s. The product writes row by row and will be slower.
- **Removing a rule's rows in one statement.** 900,000 rows in 1.0 s on PostgreSQL; 200,000 rows in 6.0 s on MySQL.

**Not measured**: anything through the product's own query path; many people at once; more than one rule on an object; a person in many units; other databases; the upgrade pass.

## Open readings

Each is owed on the head of the PR that builds the path, and goes to the maintainer with it.

- **R1** Reads through the product on PostgreSQL and MySQL at 1,000, 10,000 and 100,000 visible records, before and after, with one rule and with several, for a person in many units, and for a page that makes several requests.
- **R2** A record write on an object with a unit column, with no rule, one rule and five rules (ADR-0169 O1, now without expansion).
- **R3** The upgrade pass at 1 million and at 10 million stored person rows, with the time to remove them through the product.
- **R4** Whether the index on `(object_name, recipient_type, recipient_id)` should also carry `record_id`, and `organization_id` under P1.
