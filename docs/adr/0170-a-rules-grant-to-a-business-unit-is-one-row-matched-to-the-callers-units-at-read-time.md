# ADR-0170: A rule's grant to a business unit is one row, matched to the caller's units at read time

**Status**: Proposed (2026-12-24) — draft, design record only. `docs/adr/**` is a Tier H governed surface (Prime Directive #14): the maintainer's merge adopts this record, and until then every decision below is a proposal except where it repeats a ruling. **This record declares; it implements nothing.** Its three questions are answered, A on each ([Questions, answered](#questions-answered)). Four further points are proposed and not ruled ([Proposed here, not yet asked](#proposed-here-not-yet-asked)).
**Note 2026-12-27** — [ADR-0172](./0172-a-sharing-rule-reads-a-records-business-unit-from-a-field-the-app-declares-and-one-more-width-reaches-the-units-above.md), a Proposed record, designs milestone M3 of [D7](#d7--order-of-work-and-moving-the-stored-rows) on the rows this record decides. It proposes a third row type beside the two of D1, matched against a third set of the caller's units beside `direct` and `reach` of D2 (the caller's units and the units below them), in the leaf of D3. It says where the unit of work of D5 is asked for under an `expandAs` rule: on an update. It adds to D5's three ordered pairs a fourth, a record write against a write of the rule, kept by a lock named by the object. For an insert, D5's sentence "The new row joins that transaction" would hold only where a transaction is already open. With none, the new row is written right after the record is committed, under the record's lock, and a failure leaves the record without its row: that shares less, never more. An update stays as D5 says. And it records that the class D5 names as "PostgreSQL where the operator raised the isolation level" was closed when #44872 landed. This note rewords nothing in this record, and until ADR-0172 is adopted it changes nothing here.
**Note 2026-12-27, the second**: [ADR-0172](./0172-a-sharing-rule-reads-a-records-business-unit-from-a-field-the-app-declares-and-one-more-width-reaches-the-units-above.md) was adopted by the merge of #46203 (`c8eca880e`), and its D2 changed the same day on ruling record [`8126998910`](https://github.com/objectstack-ai/objectstack/issues/46292#issuecomment-8126998910) on #46292. The note above says "An update stays as D5 says". That now holds for an update whose data carries a field a rule could name or the column of the record's organization: there the write and the removal of the old row are one transaction, and a write whose removal cannot run fails. Every other update is settled after the write, but for three cases (ADR-0172, TL;DR 1: two where every update pays what such an update pays, one where every update inside an open transaction pays a savepoint), as the note above says of an insert: inside the transaction that is open, or right after the record is committed where none is. Where such an update ends what a rule gave on the record, a failure leaves the old row until the pass it owes has run: usually some minutes, with no bound, and until the next start where the server stops in between. The maintainer accepted that window. The rows that are written are the same; only when they are written differs. The change is designed, not built. This note rewords nothing in this record.

- **Date**: 2026-12-24
- **Card**: [#38414](https://github.com/objectstack-ai/objectstack/issues/38414) (area:data, p3).
- **Ruling it serves**: ruling record [`8000574017`](https://github.com/objectstack-ai/objectstack/issues/43967#issuecomment-8000574017) on #43967 (2026-12-23). Question, verbatim: 「共享记录继续按人存,还是改成按业务单元存?」 Option tapped, verbatim: 「改成按业务单元存(推荐)」, with the consequence line 「十万份保单只存约十万行,人员变动不用改数据。先出新设计给你看,功能晚些开工,工作量还没估。」 The record says what it settles: "the model of ADR-0169 with one grant row per person does not stand. Grants of a rule are to be stored per business unit. The new design goes to the maintainer first, and nothing is built before that."
- **Rulings it keeps**, all on the card: ruling record [`7303145570`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7303145570) (2026-12-01, 「做,先落业务单位」), whose floor stands and is quoted in [D2](#d2--the-persons-units); [`7879749085`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7879749085) (2026-12-20, 「都按你的推荐」: a design note first); [`7934184461`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7934184461) (2026-12-22, 「三种都做，单位先上」: questions 1 to 5 of ADR-0169, A on each); [`7986190346`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-7986190346) (2026-12-23, 「支持,接受升级时的空窗」: a bounded window for a change of definition, and for nothing else).
- **Changes**: [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D7 (an enforced grant row names a user); [ADR-0155](./0155-sharing-scope-share-grants-lower-to-an-engine-internal-semi-join-leaf.md) (the share-grant leaf reads user rows; and its question 1, ruling record [`6942854600`](https://github.com/objectstack-ai/objectstack/issues/33787#issuecomment-6942854600), for unit rows only: [P1](#p1--the-organization-a-row-is-matched-under)); and, in [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md) for the two unit kinds, D2's grant row, D3 and D4. ADR-0169 carries a dated note. The dated notes on ADR-0111 D7 and on ADR-0155 are owed when the behaviour lands, by the seat that lands it: an implementation PR does not carry `docs/adr/**`.
- **Revisits**: [ADR-0139](./0139-engine-internal-semi-join-leaf-readable-parent-ids.md) D1's "⛔ No second leaf", for one more leaf and nothing else ([D3](#d3--the-read-arm)).

## TL;DR

1. **One row per rule and record.** A rule that shares with a business unit writes one `sys_record_share` row per record it matches. The row names the unit and the width: that unit alone, or with the units below it ([D1](#d1--the-row)).
2. **The person's units are read once per request.** A unit row admits a person when its unit is among them. Nothing about them is kept between requests ([D2](#d2--the-persons-units)).
3. **Membership and tree changes write no grant.** The next request reads the new answer ([D5](#d5--what-changes-a-row-and-what-is-still-ordered)).
4. **Today's rule-wide unit rules move first.** `expandAs`, the key of ADR-0169, comes second and adds only where the unit id comes from ([D7](#d7--order-of-work-and-moving-the-stored-rows)).
5. **Manual sharing still names a person.** `grant()` keeps refusing every other recipient (ADR-0111 D7).

## Context

Code was read at `72912a29` (2026-12-24).

**Words.** A **business unit**, or **unit**, is any node of the unit tree (`sys_business_unit`), whatever its `kind`: company, division, department, office or cost center. `kind` is for grouping and reporting and does not affect sharing. A **unit rule** is a sharing rule whose recipient is `business_unit`, `unit_and_subordinates`, or `field` with `expandAs` of either word. A **unit row** is a grant row that names a unit. A **person row** names a user. A **request** is one engine operation with the checks inside it; one HTTP call may make several.

A rule's grant is stored today as one `sys_record_share` row per rule, record and person. ADR-0169 kept that (its TL;DR 4) and paid for it twice.

- **Rows.** A record that names a unit of N people costs N rows. The ruling's example, 100,000 records and a unit of 1,000 people, is 100 million rows. Reading record [`8000139608`](https://github.com/objectstack-ai/objectstack/issues/43967#issuecomment-8000139608) on #43967 extrapolates them to 62 to 72 GB on PostgreSQL and 119 to 136 GB on MySQL.
- **Movement.** Every change to a membership or to the tree must find the stored rows and rewrite them, in order against every other writer. [D6](#d6--what-is-no-longer-needed) lists what ADR-0169 D4 needs for that.

Reading membership when access is judged is not new. The record queue does it ([ADR-0142](./0142-ownership-queue-membership-claim-and-assignment-rules.md) D3).

## Decision

### D1 — The row

| Rule recipient | `recipient_type` of the row | `recipient_id` of the row |
|---|---|---|
| `business_unit` | `business_unit` | the unit the rule names |
| `unit_and_subordinates` | `unit_and_subordinates` | the unit the rule names |
| `field` with `expandAs` of either word | that word | the unit the record's column holds |
| every other recipient | `user`, as today | the person |

- **The width is the row's type.** The units below are never written out, so a change to the tree touches no row.
- **A row depends on the rule and the record, and on nothing else.** A pass writes the row for any unit id that is not empty. Whether the unit exists, is active or belongs to the rule's organization is judged when access is read ([D2](#d2--the-persons-units)), so no write to a unit or to a membership can make a row wrong. An empty column writes no row and shares with nobody.
- **Vocabulary.** `recipient_type` gains the value `business_unit`. `unit_and_subordinates` is already in `packages/spec/src/contracts/sharing-service.ts#RecordShareRecipientType`. The row's key (`packages/plugins/plugin-sharing/src/share-grant-row.ts#shareGrantKey`) already covers type and id. The row carries an access level, an organization, `source = 'rule'` and the rule in `source_id`, as a rule's person row does.
- **Only the rule engine writes a unit row.** `grant()` refuses one from every other caller, as ADR-0111 D7 has it.
- **Public objects.** ADR-0111 D7's refusals that read the object still apply when the row is written. The one that reads the recipient cannot be asked of a unit, so it moves to the read: on a public object a unit row has effect for an external member only, as every grant has there.

### D2 — The person's units

For the person a request names, two sets are read:

- **direct**: the units in which the person holds a membership that is in force now, where the unit exists and is active;
- **reach**: `direct`, and every active unit above one of them, climbing only through active units.

A `business_unit` row admits the person when its unit is in `direct`. A `unit_and_subordinates` row admits the person when its unit is in `reach`.

- **One implementation.** This is `packages/plugins/plugin-sharing/src/business-unit-graph.ts#reachesUser`'s answer for one unit, read for all units at once, and one implementation serves both. A pin holds, on random trees, that the people `packages/plugins/plugin-sharing/src/business-unit-graph.ts#expandUnitMembers` and `#expandUsers` return for a unit under one organization's screen are exactly those whose `direct` and `reach` for that organization contain it. Its cases include a unit switched off, a membership outside its dates, a unit id with no row, a unit of another organization, and a parent cycle, where the read must end.
- **Organization.** The sets are read per organization, under the strict screens the unit graph applies today: equality on unit rows and on membership rows. A row is matched to the sets of the organization it carries, never to a union. [P1](#p1--the-organization-a-row-is-matched-under) proposes this and says whom it changes. A composition with no organization object screens nothing, as today.
- **Nothing is kept between requests.** The sets are read once per request and belong to the operation, not to the caller's context object: a context that lives for hours (a job, a flow run, a stream) reads them again at each operation it starts. ⛔ No cache outlives a request. This is the floor of ruling `7303145570`, whose record says: "the key does not ship without re-materialisation that reacts to membership changes and to tree changes. Otherwise a person who left the unit keeps access." Ruling `8000574017` replaced the mechanism. The floor now reads: a person who left a unit has no access through it at the next request.
- **A read that fails.** If the sets cannot be read to completion, no unit row admits the person for that request, and the failure is logged at `warn`. It is never read as "every unit". Owner, queue and person rows still decide the request. This is the answer ADR-0142 D2 gives an admission consumer (ruling record [`6594432222`](https://github.com/objectstack-ai/objectstack/issues/29604#issuecomment-6594432222) on #29604).
- **Two identities.** A request made on behalf of another person reads each identity's own sets, as it builds each identity's own filter today.

### D3 — The read arm

`packages/plugins/plugin-sharing/src/sharing-service.ts#buildReadFilter` adds the unit rows beside today's person arm: one arm per row type and organization, present when the person's set for it is not empty.

- **The set.** U(object, type, organization, units, levels) is the set of `record_id` values over the `sys_record_share` rows with `object_name = object`, `recipient_type = type`, `source = 'rule'`, `organization_id = organization` where there are organizations, `recipient_id` among `units`, a `record_id` that is neither NULL nor empty and, where `levels` is given, an `access_level` in `levels`. It is read as ADR-0155 D-0 reads its own set: with system authority, no cap and no ordering. That set reads every `source` and, by ADR-0155 question 1 (ruling `6942854600`), has no organization predicate. The person arm stays so. The unit arm reads a rule's rows only, in one organization ([P1](#p1--the-organization-a-row-is-matched-under)). The arm denotes the whole of U, so list, count and aggregate agree.
- **Only rows a rule wrote.** A unit row with another `source` admits nobody, in every reader of [D4](#d4--every-reader-of-a-grant-row). The rule is structural and holds however such a row came to be stored. A row whose rule is gone is removed as today: by the delete of [D5](#d5--what-changes-a-row-and-what-is-still-ordered)'s table and, at each start, by `packages/plugins/plugin-sharing/src/sharing-rule-service.ts#sweepOrphanedRuleGrants`.
- **Its own brand.** ADR-0155 D1 gives each meaning a brand of its own, and a new leaf needs a Tier H record. This is that record, for this one leaf. Its name and representation are the leaf PR's.
- **The description is enough for the answer.** `packages/spec/src/data/fixed-read-leaf.ts#FixedInnerRead` already describes this read: `equals` for the fixed columns, `source` among them, and `memberOf` for the unit list. An evaluator that compiles a leaf from its description needs the new leaf declared and pinned. ADR-0155 D5's rule holds for each evaluator: it evaluates the leaf exactly, or refuses it loudly.
- **On MySQL it is not enough for the plan.** Two builders send the arm to MySQL, as `id IN (SELECT record_id …)`, and leave the plan to it: the SQL driver's (`packages/drivers/driver-sql/src/sql-driver-internal-helpers.ts#fixedReadLeafSubquery`) and the analytics compiler's (`packages/services/service-analytics/src/read-scope-sql.ts#fixedReadLeafSubquerySql`). With one grant row per record MySQL 8.0 ran the unit subquery once per record, and a count over many records took about five times as long as with the id list built once ([Readings](#readings)). So on MySQL a count, or any read that must visit every match, does not run the unit subquery once per record, pinned by reading the plan on a live server ([#44857](https://github.com/objectstack-ai/objectstack/issues/44857) for the driver, in M1). A first page is not held to that plan: for a person who sees very many records it made the page slower (8 to 198 ms). A page's plan is the build's choice, made on measurements. A server that ignores the optimizer hint the Readings used, as a MariaDB server may, needs its own spelling and pin, and counts as not read until then. The person arm uses the same builders, and its plan is read with it.
- **What the seam checks.** The leaf carries the person its units were read for. The engine seam checks that person against the reading context, as it checks the recipient today. It cannot derive a person's units, so the organization and the unit ids are the producer's statement, as the access levels of the write form are. No request can spell the leaf and it does not survive a wire (ADR-0155 D1).
- **Where it cannot run.** On an object whose evaluator does not declare the leaf, a unit rule is refused at the save door as inert, as ADR-0155 refuses a grant there today. ⛔ It is never served by falling back to person rows. So a driver outside this repository that declares today's leaf and not this one loses its unit rules at the upgrade, until it declares it. M2 names such objects in the boot report ADR-0111 D10 asks for.

### D4 — Every reader of a grant row

A reader left out means access lost or access wrongly explained, so the list is part of the decision.

| Reader | What it does with a unit row a rule wrote ([D3](#d3--the-read-arm)) |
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
| A rule is switched off or deleted, or what it gives changes other than its access level | one delete keyed by the rule |
| A rule's access level is lowered | one update keyed by the rule |
| A rule is created or switched on, or its access level is raised; the upgrade | one whole-rule pass, one row per matching record |

A row that names a unit which is deleted or has left the organization admits nobody. Removing it is housekeeping and never a condition of access.

**What is still ordered.** Three pairs of writers can still disagree. Each is ordered in the database and not in a process, so it holds on several instances.

1. *A record write against a pass.* A pass writes a record's row only while it holds that record's row lock and has read there the values it judged. It asks for the lock without waiting, because its page holds other rows meanwhile. A record that is held or has changed it sets aside and judges again after its page, and it is not complete until none is set aside. It cannot leave such a record to the other write, which may have read the rules before this one existed (pair 3).
2. *A rule write against a pass.* The delete or the update of the table above runs in the transaction of the rule write. Each page of a pass reads the rule again, under a lock, in the transaction that writes the page, and writes nothing for a rule that is off, gone or changed. For a stored rule the lock is on the rule's row. A declared rule is switched in the activation ledger, where a rule that was never switched has no row; M2 says which row orders it.

   > **Note (2026-12-27, PR [#45993](https://github.com/objectstack-ai/objectstack/pull/45993)) — the row that orders a declared rule.** It is the rule's row in `sys_sharing_rule_pass`, the table that records where each rule's whole-rule pass stands. Every page of a pass locks that row before it reads the rule again. Switching a declared rule off takes the same row, creating it where there is none, before it removes the rule's grants in the same transaction, so the order holds for a rule that was never switched as well. A stored rule is ordered by its own row in `sys_sharing_rule`, as this item says (`packages/plugins/plugin-sharing/src/unit-rule-rows.ts#UnitRuleRows`).
3. *A rule created during a record write.* A record write reads the stored rules of its object after it holds the record's row, with a read that sees what was committed by then (ADR-0169 D4, "What it needs"). So either the write sees the rule and writes the row, or the rule's first pass locks the record after the write and reads the new value. A reading recorded on [#44851](https://github.com/objectstack-ai/objectstack/issues/44851) on 2026-12-24 found that the SQL driver's `beginTransaction` ignores the isolation level a caller declares, and that at MySQL's default level a plain read after the lock missed a row committed since the transaction's first read. [#44872](https://github.com/objectstack-ai/objectstack/issues/44872) is to give the read: the driver honours the level and the engine asks for read committed.

**No pass before its order.** M2 proves each pair by forcing the interleaving, on two connections and on two instances, on PostgreSQL, MySQL and SQLite, the dialects the SQL driver's row lock is measured on. The passes that write unit rows ship to a database only once each pair is proved there. On MySQL, and on PostgreSQL where the operator raised the isolation level, pair 3 waits for #44872: the order of D5 is not kept there yet. Until it is, such a database is under [P3](#p3--a-default-datasource-without-transactions), and so is a default datasource outside those three.

**A change of definition** is what ADR-0169 D4 lists under that name, two versions serving one deployment among them. It keeps the five lines of that paragraph ("Changes of definition") and the bounded window of ruling `7986190346`, whose record adds: "The window is for a change of definition only: a person who leaves a unit, and a unit that moves, lose access with no window."

**A record write under an `expandAs` rule** keeps ADR-0169 D4's rule: the write and the removal of the old row are one transaction, and a write whose removal cannot run fails. The new row joins that transaction, because writing it reads no membership; ADR-0169's queued grant half has no subject. A rule-wide unit rule reads nothing of the record but its condition, and its record write is evaluated as for every other rule kind.

Three pieces of ADR-0169 D4's surface ("What it needs") are still needed, and the rest of that list falls away: the unit of work a code-registered hook may ask for (pair 2 and the `expandAs` record write); a row lock with a read under it that sees what was committed before (pairs 1 and 3); and a lock request that does not wait (pair 1), which M2 builds as a published driver option beside `lockRows`, with its own declaration and changeset.

### D6 — What is no longer needed

For the two unit kinds: ADR-0169 D4's epoch rows, stored rule list, locks on membership and tree writes, per-anchor withdrawal and queued re-grant, and the recomputes after a unit-graph write or a passed membership date. The dated note ADR-0131 D2 was owed for the rule list falls away with the list.

Two things stay:

- The recompute after a unit-graph write, for a queue rule whose queue holds a unit. The pass after a passed date, for such queues, for position assignments and for the primary-unit projection. Those kinds still store people.
- The warning for a rule whose unit reaches nobody (`packages/plugins/plugin-sharing/src/sharing-rule-service.ts#warnOnEmptyUnitExpansion`, and ADR-0169 D8 for `expandAs`). It asks the expander and decides no row.

### D7 — Order of work, and moving the stored rows

| Milestone | Done when | Size (estimate) | Approval (proposed: [P4](#p4--who-approves-each-milestone)) |
|---|---|---|---|
| M1 Groundwork | Six pieces are pinned and nothing uses them yet: the leaf (spec, engine seam, analytics compiler, explainer); the SQL family's declaration of it, pinned per dialect; the person's units; the hook's unit of work; the reading on locked reads; the bench, with MySQL and a unit rule. A seventh changes behaviour, and M2's passes wait for it on MySQL ([D5](#d5--what-changes-a-row-and-what-is-still-ordered)): #44872, the isolation level of a transaction | +3,400 to 5,900 lines, six PRs | ordinary review, but for #44872 |
| M2 Unit rows | Today's rule-wide unit rules store one row per rule and record. Every reader of [D4](#d4--every-reader-of-a-grant-row) understands it, its read side is measured against today's (R1), the lock request that does not wait is built, the pairs of [D5](#d5--what-changes-a-row-and-what-is-still-ordered) are proved and the stored person rows are moved. No new key | +5,100 to 8,300 lines, six to eight PRs | governed approver |
| M3 `expandAs` | A rule may name the unit a record's column holds, with what the note on ADR-0169 says stands. Its skill text, and its Setup form, whose drawings go to the maintainer first | +1,500 to 2,500 lines, the text and the form | governed approver |

The task list, and the open PRs that M2's pass work follows, are kept on the tracking card [#44845](https://github.com/objectstack-ai/objectstack/issues/44845), not here.

- **Readers before the writer.** Every reader of D4 understands a unit row before any PR writes one.
- **Sizes** rest on the five PRs that built ADR-0155's leaf (#35739, #35839, #35893, #35945, #36116). The hook's unit of work, the locked reads and the proof of the pairs have no precedent and are the least certain. #44872, the lock request and the MySQL plan are not sized.

**Moving the stored rows.** At its first start the new version gives each unit rule one pass. The pass writes the rule's unit rows and, once they are complete, removes the rule's person rows ([P2](#p2--when-the-upgrade-removes-a-rules-person-rows)). The new version reads both shapes, so on its instances nobody loses access during the pass.

**Two versions side by side.** The old version reads person rows only. Its own passes write person rows back and remove the rows it does not understand. So while both versions serve one deployment:

- a leftover person row can admit a person who has since left the unit. This is the window of [question 3](#questions-answered);
- access through a unit rule can be missing for a time ([P2](#p2--when-the-upgrade-removes-a-rules-person-rows)). This fails closed.

The window ends when no old instance serves and the pass has left the rule with unit rows only. An old instance can write person rows back after a clean run, so the pass does not stop at the first one. M2's upgrade PR states what ends it, and is held to the five lines of ADR-0169 D4 for a change of definition.

**Going back.** An old version started again rebuilds person rows by itself. For a stored rule it does so at every start. For a declared rule it does so only when the recorded version of the declaration is not its own, so the move records a version the old one does not compute (`packages/plugins/plugin-sharing/src/declared-rule-backfill.ts#declaredRuleVersion`). Until that pass ends, access through the rule is missing on the old version, never left over. The unit rows it has not yet removed admit nobody there.

## Questions, answered

The maintainer chose option A on each on 2026-12-24, 11:44Z. Ruling record [`8034842516`](https://github.com/objectstack-ai/objectstack/issues/38414#issuecomment-8034842516) on the card holds the question asked, 「按哪个方案写成仓库里的正式设计？」, the three questions with their options, and the choice of A on each. Each question was weighed on four axes: real business need, long-term soundness, guarding against a mistake by an AI author, and not spreading scope. Only what decided each is kept.

**1. What is stored? Answered: A.**

- **A**: one row per rule and record, naming the unit. Ruling `8000574017` chose this.
- **B, rejected**: store nothing, and judge the rule when a record is read ("the condition holds and the record's unit is one of mine").
- *What decided it*: long-term soundness. Under A, lists, explanation, the share list and manual shares read one table, and a wrong rule leaves rows an administrator can see, count and delete. Under B two mechanisms stand side by side for good, every rule's condition enters every query on its object, and a wrong rule leaves no trace in the data. B stores nothing and was faster in an earlier hand run at 10,000 and 100,000 visible records, and was not run again. It is the option to reopen if R1 shows A too slow.

**2. Do the rule-wide unit rules in use today move as well? Answered: A, and first.**

- **A**: they move to unit rows, before `expandAs`.
- **B, rejected**: only rules with `expandAs` are stored by unit.
- *What decided it*: one meaning of "shared with a unit". Under B the same word is stored two ways, depending on where the unit id comes from, and both recomputes stay for good. A customer with a unit rule on a large object would gain only by rewriting the rule. A costs the upgrade pass and its window.

**3. The window while an old and a new version serve one deployment. Answered: A, accepted.**

- **A**: accept it, as [D7](#d7--order-of-work-and-moving-the-stored-rows) describes it. Ruling `7986190346` accepted this kind of window for a changed declaration. Here it falls on rules that already exist, so it needed its own yes.
- **B, rejected**: stop every server, upgrade, then start. No window, and downtime for every customer with a unit rule.
- *What decided it*: no downtime, and the same treatment as any other upgrade. B depends on an operator following a note, or on a new check at start that refuses mixed versions.

## Proposed here, not yet asked

Four points are proposals of this record, not rulings. They were not shown to the maintainer as questions. Approving the record settles them.

### P1 — The organization a row is matched under

- **Proposal**: a row is matched to the person's units in the organization the row carries, in every posture ([D2](#d2--the-persons-units)). The leaf takes that organization as an input ([D3](#d3--the-read-arm)).
- **Other**: the screen of the rule that wrote the row, which needs a stored fact per row.
- **The ruling it touches**: ADR-0155 question 1, ruled A (ruling `6942854600`, 「子查询不加租户墙」). The share-grant subquery carries no organization predicate, and "walling grants by their stamp remains a decision of its own, for every gate that reads them". The unit arm carries the row's organization, and the person arm keeps none. Approving this record settles that decision for unit rows only.
- **Whom it changes**: nobody behind a tenant wall and nobody under a stored rule, where a row carries its rule's organization, the rule's screen today. With no wall a declared rule is served deployment-wide: its expander has no screen today, and its rows carry each record's organization. Under the proposal it reaches a person on a record only when the membership, and every unit from it up to the named one, carry that record's organization. With one organization throughout, that is everyone it reaches today. Where they differ it reaches fewer people, never more.
- **Pin**: a row on a record of organization A that names a unit of organization B admits nobody, whichever rule wrote it.
- **What decided it**: one rule for every row, no new column, and a mismatch fails closed. Whether any deployment relies on the wider reach was not measured.

### P2 — When the upgrade removes a rule's person rows

- **Proposal**: per rule, as soon as that rule's unit rows are complete: its pass has ended with no record set aside ([D5](#d5--what-changes-a-row-and-what-is-still-ordered)).
- **Others**: keep them longer; or until no old instance serves, for which no signal was found.
- **Consequence**: once a rule's person rows are gone, a server still on the old version shows less through that rule until it is upgraded, never more.
- **What decided it**: missing access is reported by the person who lacks it, left-over access by nobody. R3 is still owed.

### P3 — A default datasource without transactions

The remote Turso arm refuses transactions today (`packages/drivers/driver-turso/src/turso-driver.ts#refuseRemoteTransaction`). [#44542](https://github.com/objectstack-ai/objectstack/issues/44542) is to add a short one for three named callers; a pass is not one of them. [D5](#d5--what-changes-a-row-and-what-is-still-ordered) sends here every database where its order is not kept yet.

- **Proposal**: such a deployment gets unit rows like every other, once it keeps the order of D5. The upgrade waits for that, as the passes do. Until then it keeps what it has today: person rows for its unit rules, recomputed as now, and no `expandAs` (ADR-0169 D5). It says so at boot. The code [D6](#d6--what-is-no-longer-needed) retires stays for it meanwhile.
- **Other**: it keeps person rows for good, which [question 2](#questions-answered) rejected.
- **What decided it**: one shape in the end. Unit rows written without the order would let a rule behave differently by database, with no sign.

### P4 — Who approves each milestone

- **Proposal**: M2 and M3 go to the governed approver. M1 lands by ordinary review.
- **Not covered**: #44872. It changes the isolation level of engine transactions (on MySQL, from the server's default to read committed), so its landing route is decided on its own card.
- **The ruling it reads**: "It moves a permission boundary, so the PR is Tier H" (ruling `7303145570`; `7934184461` and `7986190346` keep the tier). It names one PR. This record reads it as every PR of M2 and M3, and none of M1.
- **Other**: M1 goes to the governed approver too.
- **What decided it**: M1's six pieces change nobody's access and touch no governed path. On 2026-12-24 the tracking card already plans M1 this way.

## Consequences

- Rows no longer grow with the size of a unit, and a membership or tree write, a directory sync included, does no sharing work.
- Every request that builds a sharing filter reads the person's units once, and its filter carries up to two more arms for each organization the person has units in ([Readings](#readings)). On MySQL a count over them needs the plan of [D3](#d3--the-read-arm).
- Whoever may write the unit column chooses the audience. ADR-0169 D2 says so, and it stands.
- The grant table no longer lists the people a unit rule reaches. A screen or an audit that needs names expands the unit when asked, and gets today's members.

## Not decided here

- **Manual sharing with a unit.** `grant()` is unchanged.
- **Team, then position** (ruling `7934184461`), and queue rules. They follow M3 and store people until their own cards decide.
- **A multi-valued unit column** stays refused (ruling `7934184461`), and so does the injected `owning_business_unit_id` until something writes it (ADR-0169 D1).

## Readings

All figures are provisional, before review. Product and hand figures are kept apart: the hand figures are hand-written SQL, **not the product's code**, with no server time and a smaller share table, and give the size of an effect only.

**The product today, on person rows.** The bench of [#44852](https://github.com/objectstack-ai/objectstack/issues/44852) at `a766ad2f` (PostgreSQL 16.16) and `a1836118` (MySQL 8.0.46): 1,000,000 records, three unit rules, 2.44 million person rows. Medians of 20 requests in ms, for a person who sees 1,000, 10,000 or 100,000 records:

| Read | PostgreSQL | MySQL |
|---|---|---|
| First page without its total | 187/120/348 | 886/151/70 |
| Count | 180/204/440 | 626/652/1,168 |
| First page with its total | 287/240/728 | 1,472/758/1,222 |
| One record by id | 83/90/211 | 68/67/70 |

A person in 20 units, or two more rules, reads within 15% of these.

**Hand SQL, one unit row per record**, on the same databases: the owner, person and unit arms of [D3](#d3--the-read-arm) for a person who sees 100,000 records. Medians in ms, with 1, 4 or 20 unit ids:

| | Count | First page | One record |
|---|---|---|---|
| PostgreSQL | 188/229/194 | 59/64/70 | 62/64/67 |
| MySQL, left alone | 5,132/5,058/5,061 | 7/13/4 | under 1 |
| MySQL, hint `SUBQUERY(MATERIALIZATION)` | 1,139/1,038/1,038 | 183/107/107 | under 1 |

Without the person arm, with one unit id, MySQL without/with the hint at 1,000, 10,000 and 100,000 visible records, the faster of two warm runs: first page 700/202, 49/38 and 8/198 ms; count 566/663, 631/594 and 5,531/1,085 ms.

**What they show.** MySQL left alone runs the unit subquery once per record, and with the hint builds the id list once. PostgreSQL builds it once by itself and has no such problem. So on MySQL the count needs the pinned plan to stay about where it is today, and a first page at 100,000 visible records is faster without it. The questions were answered before these readings, on a draft that wrongly took MySQL's slow count to be independent of the stored shape.

**From an earlier hand run**, on hand-made tables with 900,000 unit rows. The person's units through 4 levels: 0.7 ms on PostgreSQL. The unit rows: 453 MB on PostgreSQL and about 541 MB on MySQL. A rule's rows removed in one statement: 900,000 in 1.0 s on PostgreSQL, 200,000 in 6.0 s on MySQL.

**Not measured**: unit rows through the product's own query path; MySQL's plan for one record by id; many people at once; other databases; the upgrade pass.

## Open readings

Each is owed on the head of the PR that builds the path, and goes to the maintainer with it.

- **R1** Reads through the product on PostgreSQL and MySQL at 1,000, 10,000 and 100,000 visible records, before and after, with one rule and with several, for a person in many units, and for a page that makes several requests. The "before" is the bench of #44852 ([Readings](#readings)). The "after" is owed with M2, through the product, at the same sizes, one record by id included, with MySQL's plan for the count and the page. The comparison goes to the governed approver with that PR.
- **R2** A record write on an object with a unit column, with no rule, one rule and five rules (ADR-0169 O1, now without expansion).
- **R3** The upgrade pass at 1 million and at 10 million stored person rows, with the time to remove them through the product.
- **R4** Whether the index on `(object_name, recipient_type, recipient_id)` should also carry `record_id`, `source` under D3 and `organization_id` under P1.
