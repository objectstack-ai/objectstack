# ADR-0172: A sharing rule reads a record's business unit from a field the application declares, and one more width shares with the units above it

**Status**: Proposed (2026-12-27) — draft, design record only. `docs/adr/**` is a Tier H governed surface (Prime Directive #14): the maintainer's merge adopts this record, and until then every decision below is a proposal except where it repeats a ruling. **This record declares; it implements nothing**: no schema, no code, no test, no changeset. One question waits for the maintainer ([Questions for the maintainer](#questions-for-the-maintainer)).

- **Date**: 2026-12-27
- **Card**: [#38414](https://github.com/objectstack-ai/objectstack/issues/38414); topic [#44845](https://github.com/objectstack-ai/objectstack/issues/44845), milestone M3.
- **Decisions it serves**, all by the maintainer on 2026-12-25, as record [`8071131173`](https://github.com/objectstack-ai/objectstack/issues/44845#issuecomment-8071131173) on #44845 reports them:
  - 「加进专题第三步」, on the card 「要不要在专题 44845 里加「本部门和上级部门的人可见」？」: M3 gets a width that reaches up, designed after the work already planned, and the design needs his approval.
  - 「平台不再自动创建这个字段。」 ([#45641](https://github.com/objectstack-ai/objectstack/issues/45641), record [`8070841443`](https://github.com/objectstack-ai/objectstack/issues/45641#issuecomment-8070841443)): the platform stops adding `owning_business_unit_id`.
  - 「新加 owning_company_id」 (#44081): a record's company has a column of its own.
- **Builds on**: [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md) (the key `expandAs`) and [ADR-0170](./0170-a-rules-grant-to-a-business-unit-is-one-row-matched-to-the-callers-units-at-read-time.md) (one grant row per rule and record). [D1](#d1--adr-0169-read-against-what-m2-built) says, decision by decision, what of ADR-0169 stands.
- **Rewords nothing.** ADR-0169 and ADR-0170 each carry a dated note that points here. Where a later fact has overtaken an accepted sentence, this record says so and the sentence stays as written.
- **Why a new record and not an amendment of ADR-0170.** ADR-0170 decides how a unit grant is stored and read, and all of it is built. This record adds an authorable word, a rule for which field a rule may name, and the cut of M3 into cards. An amendment would put a new width under a title that does not name it.

## TL;DR

1. **`expandAs` is built on M2's rows.** A rule with `expandAs` writes one row per record it matches. The row names the unit the record's field holds. An update of a record replaces that row inside its own transaction, on every object that has a field a rule could name; an insert and a delete open none ([D1](#d1--adr-0169-read-against-what-m2-built), [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for)).
2. **One more width, as a value of `expandAs` only.** The word is `unit_and_ancestors`. A record whose field names unit U is shared with everyone in U and in each unit above U. Everyone in those units, not only their heads ([D3](#d3--the-width-that-reaches-up)).
3. **It is read as a list of unit ids in the leaf M2 built**, behind a one-row probe. A reader that already holds the record's id sends no list: it tests the record's rows in memory. A reading through the product is owed before the word is authorable ([D3](#d3--the-width-that-reaches-up)).
4. **A rule names a field the application declares**, on an object of its own. A column the platform provides is refused by where it comes from, not by its name, and so is every field of a platform object ([D4](#d4--the-field-a-rule-may-name)).
5. **Where unit rows are off, `expandAs` is refused** at every door, with one sentence ([D5](#d5--databases-where-unit-rows-are-off)).
6. **The cards**, the upward width after the work already planned ([D7](#d7--the-cards)).

## Context

Code was read at `fbe3d1029` (2026-12-27). The first revision read `2cb6b271a`, and the branch has since merged `main` at `d1957d097`; no code file this record cites differs between the three (diff of the cited paths).

What M3 stands on:

- **Rows.** A rule-wide unit rule writes one `sys_record_share` row per record. `recipient_type` is `business_unit` or `unit_and_subordinates`, `recipient_id` is the unit (ADR-0170 D1).
- **A person's units.** `packages/plugins/plugin-sharing/src/business-unit-graph.ts#unitsOfUser` answers `direct` (the active units a membership in force names) and `reach` (those, and every unit above, climbing through active units only). `packages/plugins/plugin-sharing/src/caller-units.ts#CallerUnits` reads them once per operation and keeps nothing.
- **The leaf.** `packages/spec/src/data/unit-shared-record-ids.ts#UnitSharedRecordIds`. Two readers pair each word with its set, `packages/plugins/plugin-sharing/src/unit-share-arms.ts#unitLeaves` (list, count, update scope, edit check) and `packages/plugins/plugin-sharing/src/unit-grant-reader.ts#armsOf` (a person's own shares). A third, `packages/plugins/plugin-security/src/explain-unit-shares.ts`, decides by one test on `unit_and_subordinates`.
- **The unit of work.** A code-registered hook may ask for one (`requireTransaction`), and the engine takes the answer verb by verb (`packages/objectql/src/engine-hooks-and-functions.ts#opensAfterAbortUnit`). Today only the hooks on a rule's own write and on its activation ask (`packages/plugins/plugin-sharing/src/unit-rule-rows.ts#bindUnitRuleWriteOrder`). Every hook body in such a unit runs in a savepoint. [#46095](https://github.com/objectstack-ai/objectstack/issues/46095) opens the savepoint only when the body sends a statement.
- **A record write under a rule-wide unit rule.** `packages/plugins/plugin-sharing/src/unit-rule-record-write.ts#UnitRuleRecordWrite` settles the row and never throws.
- **The switch.** `packages/plugins/plugin-sharing/src/unit-row-storage.ts`: unit rows on PostgreSQL and on SQLite in a local file or in process; person rows everywhere else.
- **Nothing of M3 exists.** Under `packages/`, `ui/`, `skills/` and `content/`, `git grep` finds no upward word, and finds `expandAs` only as a wrong key the approval surface corrects ([D1](#d1--adr-0169-read-against-what-m2-built)).

Each choice below is weighed on four axes: **need** (a real business need), **sound** (holds in the long run), **AI author** (guards against a mistake by an AI that writes the metadata), **scope** (does not spread the work).

## Decision

### D1 — ADR-0169 read against what M2 built

| ADR-0169 | Stands | Changes because a grant is a unit row | Left for M3 |
|---|---|---|---|
| **D1**, the key | The shape and grammar; declared, never inferred; refused beside any `type` but `field`; a value joins the schema with its executor ([D7](#d7--the-cards) says how its cut reads that). | Nothing. | All of it. The refusal of one column by name gives way to [D4](#d4--the-field-a-rule-may-name). A third value: [D3](#d3--the-width-that-reaches-up). |
| **D2**, the sentence | The sentence, for the two words. An empty field shares with nobody. Access level and external members as for any rule grant. A failed read refuses. Whoever may write the field chooses the audience. | The grant is one row per rule and record: `recipient_type` is the `expandAs` word, `recipient_id` the field's value, the organization the rule's (ADR-0170 D1, P1). "The same expander" becomes "the same row": it is the row a rule-wide rule naming that unit writes, so the same leaf reads it. The row is written whatever the unit's state. An inactive, missing or foreign unit admits nobody at the read, and switching the unit on again needs no write. | `packages/plugins/plugin-sharing/src/unit-rule-pass.ts#unitRowVerdict` reads the unit off the rule; it must read it off the record. Pin: for one unit, a record-relative row and a rule-wide row admit the same people. |
| **D5**, the doors | One verdict at four doors. An update is judged with the patch applied. A system write is judged by the pass. | Nothing. | The two stored doors already judge a `field` recipient: `packages/plugins/plugin-sharing/src/rule-reference-refusal.ts#ruleReferenceRefusal` refuses a field that holds no users, at `defineRule` and at the `/data` guard. D5's column "Today for `field`" is no longer today's. M3 adds the `expandAs` clause to that one function, and no second guard. Lint is new. The verdict's clauses on the column and on the datasource are [D4](#d4--the-field-a-rule-may-name) and [D5](#d5--databases-where-unit-rows-are-off) here. |
| **D6**, what moves | The column on `sys_sharing_rule` (proposed `recipient_expand_as`); spec and contract; lint; module headers; the ledgers; documentation lines 1 to 4. | The epoch rows and the rule list are gone (ADR-0170 D6). The shared lock and the reverse semi-join are not needed. | Built by M2: the unit of work, the savepoint per hook body, the lock request that does not wait. Documentation line 1 says sharing never reaches "the units above": the card of [D3](#d3--the-width-that-reaches-up) changes that sentence in the PR that makes it untrue. |
| **D7**, phases | The first consumer and its three acceptance steps. Team and position stay its later phases; they are not M3. | Step 1's "once the re-grant queue has drained" has no subject: the row is written before the import's write returns ([D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for)). | The cut is [D7](#d7--the-cards) here. |
| **D8**, nobody | Never per record. Once per whole-rule pass. | The pass counts rows, not people. It warns when a rule matched records and wrote no row, or when no unit it named is active in its organization. ADR-0170 D6 says the warning "asks the expander"; for `expandAs` that is one read per unit named, so the pass asks only which named units are active. A unit with no member today admits whoever joins tomorrow, and is not a warning. | With M3-1a. |

**One fact neither record weighed.** The approval approver has a key `resolveAs` (`user`, `department`, `position`, `team`), and its schema answers the unknown key `expandAs` with "`expandAs` → `resolveAs`" (`packages/spec/src/automation/approval.zod.ts#ApprovalNodeApproverSchema`). Authors already mix the two up. The sharing key keeps the name ADR-0169 gave it, which ADR-0170 and record `8071131173` use: `resolveAs` has another vocabulary there (a `department`, no width) and another meaning (who approves). M3-1b owes the mirror: `resolveAs` on a sharing recipient is refused with a sentence that names `expandAs`, and the skills text says which key belongs to which surface.

### D2 — The record write, and where its unit of work is asked for

ADR-0170 D5 keeps ADR-0169 D4's rule: a record write under an `expandAs` rule and the removal of the old row are one transaction, the new row joins it, and a write whose removal cannot run fails.

**Decided: the unit is asked for on every update of an eligible object. An insert and a delete ask for none.** Only an update can leave a record shared with a unit it no longer names. ADR-0169 D4 ("The unit") says "on every write", and ADR-0170 D5 says the new row joins the write's transaction; the dated notes on both records say what this changes for an insert.

An object is *eligible* when it has a field [D4](#d4--the-field-a-rule-may-name) accepts, the engine can open a unit that covers its writes (`packages/objectql/src/engine.ts#canRequireTransaction`), and the deployment stores unit rows ([D5](#d5--databases-where-unit-rows-are-off)). A platform object has no such field, so it is never eligible. The answer comes from the registry and the datasource binding. It does not come from the rules.

**Where the answer comes from.**

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| **A.** Only on objects a served `expandAs` rule names | An object with no such rule pays nothing. | No. The answer must be the same in every process that serves the same definitions. The registry gives that; the rules a process has heard of do not. ADR-0169 question 6 accepts a window for a change of definition, and says a write to a stored rule has none. | No bearing. | Smallest. |
| **B.** Every eligible object, from the registry (**decided**) | An eligible object pays on every update, rule or not: one unit and one read of its rules. Every other object pays nothing. | Yes. Every process that serves the same definitions gives the same answer, so "the order is kept by the database and not by a process" (ADR-0169 D4) still holds. | No bearing. | None beyond M2's option. |
| **C.** Hooks on every eligible object; the unit only where the process knows a rule; a write that finds a rule outside a unit is refused once and the process binds again | No unit without a rule. | No. The hook that finds the rule runs after the write, and outside a unit the record is committed by then: the hook cannot refuse the write, it can only report a stored write as failed. A check before the write leaves a gap, because a rule can be committed between the check and the write. | No bearing. | A refusal path that cannot refuse. |

**Which writes ask.**

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| Every write, as ADR-0169 D4 says | A create, an import of new records and a delete each pay for a unit that orders nothing: an insert has no old row, and a delete leaves no record to open. | Yes. | No bearing. | None beyond M2's option. |
| **The update only** (**decided**) | Creates, imports of new records and deletes pay no unit. | Yes. The engine already takes the answer verb by verb, so nothing is added to it. A failure on an insert can only share less (the next table). | No bearing. | The insert goes the way M2 built. One sentence of ADR-0169 D4 and one of ADR-0170 D5 change for an insert. |
| Only an update whose patch carries an eligible field | An update that leaves the field alone pays nothing either. | Not decided here ("If the reading is over the bound", below). | No bearing. | A new engine option. |

**What each write does.** The engine has no upsert verb. An upsert, a batch row and an import row each arrive as an insert or as an update (`packages/metadata-protocol/src/protocol-batch-data.ts`, `packages/core/src/utils/import-runner.ts`) and are served as that verb.

| Write | What writes the row | Under which lock | What a failure leaves |
|---|---|---|---|
| **Insert**: one record, each row of a bulk insert, an upsert or import row that matches no record | The hook after the insert, through the entry M2 built (`UnitRuleRecordWrite`), before the insert returns. It asks for no unit and never throws. | Where a transaction is open (the caller's, or one the engine opened for another hook): that transaction holds the new record, and the row commits or rolls back with it. Otherwise the record is committed first and then held in a short transaction of the hook's own; the lock is asked for without waiting and asked again, and the rules are read under it. | The record, without its row: the rule shares it with nobody. The failure is reported and the rule is owed a whole pass. A new record has no earlier row, so nothing stale can stay. |
| **Update**: one record, each record of a bulk update or of an update by predicate, an upsert or import row that matches a record | The strict path below, in the unit the update asks for, or in the transaction that is already open. | The update's own lock on the record's row, held to the commit. | Nothing. The update fails, and the record and its rows are as they were. In a transaction that was already open, that has to hold also for a caller that catches the error and goes on to commit: there the update and its hooks are undone together, in a savepoint of that transaction. |
| **Delete** | Nothing new: the cascade that removes every share of a deleted record, whatever its source (`packages/plugins/plugin-sharing/src/record-share-cascade.ts`). | None. It runs after the delete and never fails it. | Rows that name a record that is gone, until the sweep at the next start removes them. M3 changes nothing here. |
| **Restore from the recycle bin** | No hook runs. A middleware judges each restored record as an insert (`packages/plugins/plugin-sharing/src/rule-hooks.ts#bindRuleRestoreRecompute`). For `expandAs` it takes its objects from the set of eligible objects, the set the hooks are bound on. | As an insert with no transaction open. | As an insert. The delete had removed the rows, so the record is back without them. |

The strict path of an update, in the unit:

1. The row is written first. Then the hook reads the object's `expandAs` rules: the stored ones from `sys_sharing_rule`, with a read that sees what was committed by then, and the declared ones from the registry. This is ADR-0169 D4's "the list is read after the row is held", with the rules themselves in place of the retired list.
2. For each rule, the row the record owes now is worked out from the written record. An old row that differs is deleted and the new one is inserted. A bulk update reads the rules once and replaces rows as sets. An update by predicate knows its rows too: where a hook is bound the engine reads them first, and refuses the write before anything is written when they are more than its ceiling for hooks that run once per row (`packages/objectql/src/engine-hook-dispatch.ts#assertBulkPerRowHookBudget`).
3. Any failure fails the update. A lock that cannot be had in time is a retryable error, and the record is unchanged. This path is strict and is an entry of its own: `UnitRuleRecordWrite` keeps "never throws", for rule-wide rules as M2 built it and for the insert above.

**When it is registered and dropped.** At boot, and again whenever the registry changes: an object gains or loses an eligible field, or its datasource binding changes. The card owns that trigger. A rule write changes nothing. An instance that does not yet know the field is behind a change of definition, the window ADR-0169 question 6 accepted.

**What changes for the other hooks of an eligible object.** A unit that a hook asked for surrounds every hook of the write (`packages/objectql/src/hook-write-unit.ts`). So on an eligible object, with a rule or without one, every other hook of an update runs before the commit, each body in a savepoint, with the record's row locked: the application's own hooks and the platform's alike. A code-registered hook after the update that throws now undoes the update; before, the record stayed stored. What such a hook reads through another connection does not show the update yet, and what it sends outside the database is sent before the commit. Hooks of an insert and of a delete run as before. The release note of M3-1b says this.

**What it costs an object with no such rule.** Not eligible: nothing. Eligible: an update pays a begin and a commit, a savepoint around each hook body that sends a statement, and one read of its rules inside. An insert pays that read after its commit, and no unit. A delete pays nothing new. #46095 spares a body that sends no statement, and it measures hooks that send nothing; M3's own body sends the read of the rules, and other hooks of a deployment send statements of their own. **Not measured here.** The reading is ADR-0169 O1's line "what a deployment with no such rule pays", and M3-1a takes it first, before the rest is built:

- one update of a record, a list of 200 updates, the same list inside one transaction of the caller's, and one bulk update of 2,000 rows; and one insert, to show it unchanged;
- each without M3's hook and with it, beside the hooks a default stack binds, on an eligible object and on an object with no such field, on each database that stores unit rows;
- two writers that update at once on SQLite, where a unit holds the one connection through every hook of the write (`packages/objectql/src/engine-update.ts`).

The maintainer sets the bound from it (O1 proposes 5% of the median write, with no measurement behind the figure).

**If the reading is over the bound.** Option C is no next step, for the reason in its row. What comes back to the maintainer with the reading is the third row of "Which writes ask": the unit only for an update whose patch carries an eligible field. It is not decided here, because it gives up three things.

- The engine decides from the verb and the object, before any hook runs. It would need an option that sees the patch, which is new engine surface.
- A `beforeUpdate` hook that sets the field after the engine has decided needs a rule of its own.
- An update that changes only an input of a rule's condition would go the insert's way, which never throws. After a failure the record keeps, until the owed pass, a row its rule no longer gives. That shares more than the rule says for that time, and it amends ADR-0169 D4's sentence on the withdrawal.

Pins: an update that changes the field leaves no row of the old unit when it returns, with the pass, a rule write and a second record write each forced against it on two connections; with the strict path removed the same test finds the old row (the ablation); two engines over one database, a rule stored through the first, a record updated through the second: the update runs in a unit and moves the row; an update that fails inside a caller's transaction leaves the record as it was, also when the caller commits; an insert opens no unit, and its row is there when it returns; an insert whose row is still to be written and an update of the same record, forced against each other, leave one row, of the unit the record holds; an insert whose row cannot be written leaves the record, no row, and the rule owed a pass; a restored record has its row; no hook of M3 is bound on a platform object.

### D3 — The width that reaches up

**The set, in one sentence.** A record whose field names unit U is shared with exactly the people who hold a membership in force in U or in a unit above U, where "above" climbs parent by parent through active units of the row's organization and stops at the first unit that is not one.

**Everyone in those units is admitted: every member, whatever their position, and not only a unit's head or a manager.** That is what 「本部门和上级部门的人可见」 asks for. The form, the documentation and the skills text say it in these words.

**As the mirror of `reach`.** One relation serves both directions: unit A *covers* unit U when A is U, or A is reached from U by that climb. `reach` of a person is every unit that covers one of their `direct` units. The new set, `below`, is every unit that one of their `direct` units covers. A `unit_and_subordinates` row admits a person when its unit is in their `reach`. A row of the new type admits them when its unit is in their `below`.

| Case | Answer |
|---|---|
| U is inactive, missing, or of another organization | Nobody. The row stays, and switching U on again needs no write. |
| An inactive unit lies between U and a unit A above it | The members of A, and of everything above the inactive unit, are not admitted. The downward width already stops at an inactive unit (ADR-0169 D2); a climb that stepped over one would make the two directions two relations with two pins. An administrator who retires a unit moves its children first, and the documentation says so. |
| A parent link loops | Both walks end on a unit seen before. The write that would make a loop is already refused (`packages/plugins/plugin-sharing/src/business-unit-parent-cycle-guard.ts`). |
| The person's units are in another organization | Not admitted: a row is matched under its own organization (ADR-0170 P1). |
| A membership outside its dates | Not in `direct`, so not in `below`. |
| A person in a sibling unit, or in a unit below U | Not admitted by this width. A second rule on the same field with `unit_and_subordinates` gives both directions. |
| The field is empty | No row. |

**The word.** **Decided: `unit_and_ancestors`.** It can still change until M3-6 ships; after that it is a published value that cannot be renamed cheaply.

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| `unit_and_superiors` | Reads as the pair of `unit_and_subordinates`. | "Superiors" in English is people of higher rank, and this width admits every member. | Two traps. Asked to "share with the owner's managers", an author reaches for this word: it parses, and shares with every member of every unit above. This surface already refuses a `manager` recipient (`packages/spec/src/security/sharing.zod.ts#ShareRecipientType`, "No `manager` member"). And the two words share their first eleven characters and mean opposite directions; a slip between them still parses. | One word. |
| `unit_and_ancestors` (**decided**) | Says the tree, as the spec already describes the other width ("every descendant unit's members"). | Names units, not rank. | Does not read as managers. Shares no long prefix with the other width. A guess of `unit_and_descendants` is refused by the enum, loudly. | One word. |
| `unit_and_above` | Plain. | Close to the depth scope `unit_and_below`, which looks down from the caller, not from the record. | An author may take the two for one family and write a depth scope as a recipient; refused, loudly. | One word. |

**A value of `expandAs` only.** No rule-wide `ShareRecipientType` member.

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| **`expandAs` only** (**decided**) | The ask is a unit a record names. | One new value in one enum. | The word cannot be put where it would mean something else. | Rows, the leaf, the readers. |
| Also a rule-wide type | Nobody asked. A fixed unit's chain is a few units, and can be written today as one `business_unit` rule per level. | It would become a queue member type with no decision taken: `packages/spec/src/security/queue.zod.ts#QueueMemberType` is `ShareRecipientType` without `field` and `queue`. The seven-member equality pin moves. And on a database that keeps person rows, a rule-wide type needs a people expander and a recompute on every tree write, the machinery ADR-0170 retired for unit rows. | One more word to pick wrongly in three enums. | The lint red-line table, both recompute headers, the queue form, the rule form. |

One consequence: ADR-0169 D2's sentence defines a record-relative form by its rule-wide kind, and this word has none. The sentence above is its definition. The row type joins `UnitShareRecipientType`, `RecordShareRecipientType` and the select on `sys_record_share`, and is no member of `ShareRecipientType`.

**How it is read.**

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| **1.** The ids of `below` listed in the same leaf, a third value of the leaf's row type (**decided**) | Serves every size measured. | One implementation of the walk, in the graph service, with the screens `reach` uses. Nothing kept between requests. | No bearing. | No new leaf. A descent a level at a time for all of a person's `direct` units together, a fixed number of parents to a read, with the screens the climb of `reach` uses; `packages/plugins/plugin-sharing/src/business-unit-graph.ts#descendants` reads one parent per read. |
| **2.** A probe before it (**decided**) | A person high in the tree pays the descent only on an object that has such rows. | One indexed read, `limit 1`, of the rows of this type for the object and organization, inside the same operation. No row: no descent, no arm. | No bearing. | A few lines where the object is known ("Where the probe is asked", below). |
| 3a. Only the ids the object's rows name | Shorter list on a sparse object. | Costs a distinct read of the rows on every operation. | No bearing. | A second read shape. |
| 3b. A recursive query inside the leaf | No list at all. | A second implementation of the walk, in SQL, per dialect, to hold equal to the first. Slower than the list at every size read. | No bearing. | A new leaf mechanism. The option to reopen if a tree outgrows what a driver can bind. |
| 3c. A stored closure of the tree | No descent. | A stored copy of the tree that a tree write must rewrite and that can be stale: what ADR-0170 removed. | No bearing. | A table and its writers. |
| 3d. One `business_unit` row per unit on the chain, written with the grant | No new read. | A tree change must rewrite rows, against ADR-0170 TL;DR 3. | No bearing. | Every tree write. |

**Where the probe is asked, and what a failed read answers.**

- `CallerUnits` is keyed by the person alone, and the probe is about an object. So the probe is asked in `packages/plugins/plugin-sharing/src/unit-share-arms.ts#unitLeaves`, which knows the object. `CallerUnits` works `below` out the first time a probe finds a row, and keeps it for that person until the operation ends.
- The person's own share list has no object (`packages/plugins/plugin-sharing/src/own-share-read.ts`). Its probe asks for any row of the new type in the organization. No index of `sys_record_share` serves the row type without the object or the rule, so where there is no such row this read can walk the table. M3-6 owes it an index, or another indexed read that answers the same question, and the reading owed below includes it.
- A probe or a descent that fails drops the upward arm alone, with one warning; `direct` and `reach` still answer in that operation. A failed read of the person's units drops every unit arm, as `CallerUnits` does today. Both answer less than the truth, never more.

**Sending the set, the reading owed, and the pin.**

- **Bind limits.** A limit is on a statement, not on a set, and a statement carries one set for each row type and organization beside its other values. Hand SQL: PostgreSQL takes 65,535 bound values and refuses 65,536; SQLite takes 32,766 and refuses 32,767. A set is bound one value per id in three places. `packages/drivers/driver-sql/src/fixed-read-leaf-compile.ts` is none of them: it lists the leaf's predicates.
  - The leaf: `packages/drivers/driver-sql/src/sql-driver-internal-helpers.ts#fixedReadLeafSubquery`.
  - The analytics compiler: `packages/services/service-analytics/src/read-scope-sql.ts#fixedReadLeafSubquerySql`.
  - The ordinary `$in`, which has a ceiling for two other dialects and none for these two (`packages/drivers/driver-sql/src/sql-driver-in-list-ceiling.ts`). It carries the set for the edit check, for the person's own share list and for explain.
- **Decided, for a reader that already holds the record's id: it sends no set.** The edit check (`packages/plugins/plugin-sharing/src/unit-share-arms.ts#recordsSharedWithUnits`) and explain's read of the records it judges (`packages/plugins/plugin-security/src/security-plugin-explain-access.ts`) read the unit rows of those records and test each row against the caller's sets in memory. `packages/plugins/plugin-sharing/src/unit-grant-reader.ts#UnitGrantReader` already tests a record's rows this way, by the description the drivers compile, so what is tested in memory and what the database matches cannot differ. One shape for `direct`, `reach` and `below`: a second shape for one set would be one more thing to hold equal.
- **Decided, where the set must reach the database: above a fixed size it is bound as one array value** (`= ANY` on PostgreSQL, `json_each` on SQLite), in the leaf, in the analytics compiler and in the ordinary `$in` that the own share list sends. M3-5 sets the size from what a statement carries in all, not from one set. Hand SQL found the array no slower at any size ([Readings](#readings)). The descent binds one value per parent, as the climb does, so it asks a level in reads of a fixed number of parents. A set is never cut short, and an arm is dropped only when its own read failed, with a warning.
- **The plan and the size** are in [Readings](#readings): with 10,111 units below a person, one page costs about 0.1 s and the list is 286 kB; with 60,667, about 0.6 s and 1.8 MB.
- **The reading owed before the word is authorable**, through the product and not by hand: a person whose `below` holds 10, 100, 1,000, 10,000, 30,000 and 60,000 units, on an object of 500,000 records with one such row each. Read the first page of a list, a count, one record by id, the edit check of one record and of a list of records, the person's own share list and explain; the descent alone; the probe on an object with no such row; and the own share list's probe in an organization with no such row. Each beside the same read for the same person through `reach`. On PostgreSQL and SQLite on the card's head, and on MySQL when #45965 turns it on. This record sets no threshold: as for every value of `expandAs` (ADR-0169 D7), the reading goes to the maintainer and he decides whether the word ships.
- **The pin that keeps the readers equal.** One exported table from row type to the caller's set (`direct`, `reach`, `below`), in `packages/spec/src/data/unit-shared-record-ids.ts` and typed over `UnitShareRecipientType`, so that a row type without a set does not compile. It replaces every private list of the unit row words: the spec's own `UNIT_RECIPIENT_TYPES`, which is not exported, the copy in `packages/plugins/plugin-sharing/src/unit-grant-reader.ts`, `packages/plugins/plugin-sharing/src/unit-rule-pass.ts#UNIT_WORDS`, and the copy in `packages/plugins/plugin-sharing/src/declared-rule-recipient-check.ts`. Until every list has a new word, its rows count as rows of a person, and the pass removes them (`packages/plugins/plugin-sharing/src/unit-rule-pass.ts#removeForeignRows`). Every reader takes the set from the table. One test goes through every row type on random trees (an inactive unit, a loop, two organizations, a membership outside its dates) and holds that the list, the count, the edit check, the person's own share list, the record's share list and explain admit the same pairs of person and row; and that `below` is exactly the units U with a `direct` unit on U's climb. The card lists every other source file that spells a unit row word as "decides by the word" or not, and a pin holds the list. Two lists hold the two rule-wide words for another reason, and the new word joins neither: `packages/lint/src/validate-org-axis-red-lines.ts` and `packages/plugins/plugin-sharing/src/ownership-queue-service.ts`.

### D4 — The field a rule may name

A rule names a business-unit field that **the application declares**. The platform writes nothing into it: the application fills it. A record whose field is empty is shared with nobody. **Whoever may write the field chooses who sees the record**, so the control is the field's own write permission (field-level security, a field lock, the lookup's filter), and not the rule. With the upward width one edit can show a record to a whole branch of the tree. The documentation, the form and the skills text say all four sentences.

**Decided: a column the platform provides is refused by provenance, not by name, and a field of a platform object is refused with it.** The verdict accepts a field when three things hold. Its object is not a platform object (`packages/spec/src/data/field-customization.ts#isPlatformObjectSchema`: the registry marks it `isSystem`, or its name starts with `sys_`). `packages/spec/src/data/injected-system-column-provenance.ts#resolveInjectedColumnProvenance` answers `author`. And the field is a single-valued `lookup` or `master_detail` to `sys_business_unit`.

| Option | Need | Sound | AI author | Scope |
|---|---|---|---|---|
| Refuse two names | Refuses the platform's columns. | It also refuses an application's own field of that name. `packages/spec/src/data/injected-system-column-provenance.ts#declaresOwnOwningCompanyColumn` says where `owning_company_id` is the author's: "on an object the platform adds no such column to (an `ownership` other than `'user'`, a managed table)". Objects with no person as owner are among them, and they are the objects the upward width was asked for. A third platform column would need a third name. | A list of names says nothing about why. | Two constants, and one to delete later. |
| **Refuse by provenance** (**decided**) | The same refusals where the column is the platform's. | The resolver already tells the platform's column from an author's field of the same name, in the spec, where lint can reach it. Nothing is lifted later. | The sentence can say the reason: the platform provides this column and the application cannot fill it. | One call. |

- **Platform objects.** The resolver answers `author` for every declared field the platform does not inject, and the platform declares such fields on its own tables: `sys_user.primary_business_unit_id`, which a platform projection fills; the unit fields of `sys_business_unit_member`, `sys_invitation` and `sys_user_position`; and the parent link of `sys_business_unit` itself. A rule that named one would read a field the application does not fill, and every update of those tables would open the unit of [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for). So the object is tested first, with the one test the sharing service and the rule's object picker already ask. `managedBy` is not that test: it says how an object's rows are managed, and an application sets it on objects of its own (`synced`, for one). A field an application adds to a platform object is refused with the rest, because the test is on the object.
- **`owning_business_unit_id`.** While the platform still adds it, its provenance is the platform's and it is refused: nothing writes it. Once the work of #45641 has removed it, a field of that name exists only where an application declares one, and it is accepted like any other. No refusal is lifted and no code changes. The four items ADR-0169 D1 says the lifting PR owes have no subject.
- **`owning_company_id`.** The platform's column is refused. A rule that named it would be a permission that reads the company mark, and ruling record [`8035626417`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8035626417) on #43915 says "no permission reads the mark"; company isolation is not ruled. Whether it is ever admitted is that topic's decision, not M3's.

Each refusal names the column and says why in one sentence. The form's field list is built from the same verdict.

### D5 — Databases where unit rows are off

At this head a deployment stores person rows, not unit rows, on MySQL (the dialect name also covers MariaDB and TiDB) until [#45965](https://github.com/objectstack-ai/objectstack/issues/45965), on `node-sqlite3`, on Turso with an embedded replica or on a remote database, on any driver without transactions, row locks or the unit leaf, and where the grant tables are not all on the default datasource.

**A raised isolation level is no longer one of these.** ADR-0170 D5 lists "PostgreSQL where the operator raised the isolation level". Since #44872 landed, every engine transaction opens at read committed (`packages/objectql/src/begin-unit.ts#beginUnit`), and `unit-row-storage.ts` decides by dialect, "whatever default the server was given".

**Decided: there, `expandAs` is refused. It is never served by person rows.** That is ADR-0170 P3 ("no `expandAs`"); the model with one row per person is the one ruling `8000574017` set aside.

| Door | What happens |
|---|---|
| Lint, at validate and publish | Judges the shape and the field. It cannot know the database, and its finding says so. |
| `defineRule` and the `/data` door on `sys_sharing_rule` | Refused, `VALIDATION_FAILED` under the recipient, one sentence from one function. |
| A declared rule, or a row a system write stored | Not served. Said once per rule at `error`, and in the line the start already prints about storage. Unit rows it left are withdrawn. No person row is written in their place. |
| The Setup form | The choices are not offered, and the form shows the same sentence. |

The sentence, as proposed: "This rule reads the business unit from a field of the record (`expandAs`). That needs one grant row per business unit, and this deployment stores one row per person, because *the first reason `unit-row-storage.ts` gives*. Name the business unit on the rule itself, or run the deployment on PostgreSQL or on SQLite in a local file." An object outside the default datasource gets a sentence of its own: there the write and its grant cannot be one transaction.

### D6 — What the Setup form lets an administrator say

In words; the drawings go to the maintainer before anything is built (ADR-0170 D7). ADR-0169 O6's five lines stand, and these are added.

1. **Who.** "Share with the business unit a record names", as one of three sentences: only that unit; that unit and the units below it; that unit and the units above it. The administrator never types the key. The third sentence arrives with its card.
2. **Which field.** Only the object's fields that [D4](#d4--the-field-a-rule-may-name) accepts, by their labels. With none: "This object has no field that names a business unit. Add one first." A platform column is not listed. On a platform object the sentence is another: such an object takes no rule of this kind.
3. **The effect, in one sentence written from the choices.** For example: "Everyone in the business unit named in *Owning unit*, and in every unit above it, can read the records this rule matches. That is every member of those units, not only their heads. A record whose *Owning unit* is empty is shared with nobody through this rule."
4. **Who decides.** "Anyone who can edit *Owning unit* decides who sees the record", with a link to that field's permissions.
5. **Where it cannot run.** The choices are absent and the sentence of [D5](#d5--databases-where-unit-rows-are-off) is shown.
6. **Afterwards.** The rule list and a record's share list say the width in words ("through rule *X*: *unit Y* and the units above it").

### D7 — The cards

In order. Sizes are estimates. "Governed approver" is ADR-0170 P4.

**M3-1 is cut in two, M3-1a and M3-1b, and no other card is renumbered.** With the files of M2 that decide by `recipient_type`, the reading of [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for) and the pass a start owes, it estimates at 3,000 lines or more; M2's card for its passes was estimated at 1,800 to 2,600 and landed at 2,520 (#45835). The seam is the one M2 used: the server merges first with nothing binding it outside tests, and the card that makes the key authorable binds it. ADR-0169 D1 adds a value "by the PR that lands its executor and its recompute, not before". This cut reads that as "no value before its executor", and M3-1a's PR asks the governed approver to confirm the reading, as M2's did for the sentence of ADR-0170 D4 it cut across.

- **M3-0, the lazy savepoint.** [#46095](https://github.com/objectstack-ai/objectstack/issues/46095), as filed. It measures hooks that send nothing, so it does not give D2's reading. *Waits for*: nothing. *Approves*: ordinary review.
- **M3-1a, the server, with no key yet.** *Goal*: everything that serves an `expandAs` rule is on `main`, and nothing outside tests reaches it: no door accepts the key, and a rule row that carries the column is not served. *First, before the rest is built*: the cost reading of [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for), on a head that has only the eligible set and the hook that asks for the unit and reads the rules. It goes to the maintainer, who sets the bound; over the bound, the card stops there. *Files*: a spec module for the field verdict that lint and the plugin both call, with the platform-object test of [D4](#d4--the-field-a-rule-may-name) in it; and in `packages/plugins/plugin-sharing/src`: `objects/sys-sharing-rule.object.ts` (the column), and the columns `sharing-rule-service.ts` reads (`RULE_ROW_FIELDS`); one test for "this rule writes unit rows" in place of each test of `recipient_type`, which is `field` here: `unit-rule-rows.ts` (`covers`, `withdrawUnserved`), `sharing-rule-service.ts` (`unitRulesOn`, which finds stored rules by the two words and so never finds this one), `declared-rule-recipient-check.ts`; the unit read off the record and not off the rule: `unit-rule-pass.ts` (`unitRowVerdict`), `unit-rule-rows.ts` (`unitOrganization`); the width in both versions of a rule, or a change of width alone looks like no change: `sharing-rule-service.ts` (`rulePassVersion`), `declared-rule-backfill.ts` (`declaredRuleVersion`); `rule-hooks.ts` (the eligible set, the insert, the restore); a new module for the strict update (`sharing-rule-service.ts` is past the size where a new concern takes a module of its own); in `packages/objectql`, the savepoint that keeps an update and its hooks together inside a transaction that is already open; changesets. *Size*: +1,700 to 2,400 lines. *Waits for*: M3-0. *Tests*: the pins of [D1](#d1--adr-0169-read-against-what-m2-built) and [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for); [D4](#d4--the-field-a-rule-may-name)'s verdict clause by clause: the two columns, an application's own field of the same name accepted, a field of a platform object refused; a field re-pointed under a rule, whose rows are withdrawn with no write within one upkeep interval; and with the binding left out, as it is outside tests, a rule row that carries the column writes no unit row. *Approves*: governed approver, with a contract review of record.
- **M3-1b, the key and the doors.** *Goal*: `expandAs` with the two existing words is authorable, judged at four doors, served, and documented. *Files*: `packages/spec/src/security/sharing.zod.ts` (the key, and the refusal of `resolveAs`), `packages/spec/src/contracts/sharing-service.ts`, `packages/lint`, and in `packages/plugins/plugin-sharing/src`: `rule-reference-refusal.ts`, the binding of M3-1a's hooks where the server starts, `unit-row-upgrade.ts`; the three documentation pages of ADR-0169 D6; the ledgers; changesets; the release note. *Size*: +1,300 to 1,900 lines. *Waits for*: M3-1a merged, with the bound set from its reading; same release. *A server of the earlier release beside this one* sees a plain `field` rule. A record it saves loses that rule's rows, and its upkeep removes the unit rows of a rule it does not count as a rule for a unit. That shares less and never more, but it leaves nothing a later upkeep can find. So a start owes every served `expandAs` rule a whole pass, a declared one included, whatever version is recorded for it; a stored rule has one at every start already. The release note says that access through such a rule can be missing while a server of the earlier release runs, and until the first start after the last of them has stopped. It also says what changes for the other hooks of an eligible object ([D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for)). *Tests*: every clause of the verdict at each door, an update by patch included; [D5](#d5--databases-where-unit-rows-are-off) at each door; the earlier release beside this one: its rows go, none is added, and the next start puts them back; the three acceptance steps of ADR-0169 D7 as written, on PostgreSQL and SQLite. *Approves*: governed approver, with a contract review of record.
- **M3-2, the skills text.** *Goal*: the published skill teaches this shape, the four sentences of [D4](#d4--the-field-a-rule-may-name), and not to write one rule per unit. *Files*: `skills/**` only. *Size*: about +40 lines, paid for by deletions under the byte ratchet. *Waits for*: M3-1b merged; same release. *Tests*: the skills gates; a live check that an assistant given the need writes the rule. *Approves*: governed approver (a governed card of its own).
- **M3-3, the Setup form.** *Goal*: [D6](#d6--what-the-setup-form-lets-an-administrator-say), lines 1 to 6 for the two widths. *Files*: `ui/packages/fields/src/widgets/RecipientPickerField.tsx`, `recipientKinds.ts`, and the rule form's fields in `sys-sharing-rule.object.ts`. *Size*: +400 to 700 lines. *Waits for*: the drawings approved; M3-1b merged; same release. *Tests*: the form writes exactly what `defineRule` accepts; screenshots; the field list equals the verdict. *Approves*: the maintainer for the drawings, then governed approver.
- **M3-4, the first consumer.** *Goal*: the consumer application declares the rule and deletes its own script (ADR-0169 D7). *Files*: in the consumer's repository; none here. *Size*: small. *Waits for*: the release that carries M3-1b. *Tests*: the three steps on its own data. *Approves*: that repository's owner.
- **M3-5, a long set binds as one value.** *Goal*: above a fixed size, a set of unit ids is bound as one array wherever it reaches the database ([D3](#d3--the-width-that-reaches-up)). *Files*: in `packages/drivers/driver-sql/src`, `sql-driver-internal-helpers.ts` (the leaf) and `sql-driver-in-list-ceiling.ts` (the ordinary `$in`, which the own share list sends); `packages/services/service-analytics/src/read-scope-sql.ts` (the analytics compiler); their tests; changesets. `fixed-read-leaf-compile.ts` binds nothing and does not change. The compiler for a remote Turso database is left alone: unit rows are off there ([D5](#d5--databases-where-unit-rows-are-off)). *Size*: +300 to 600 lines. *Waits for*: nothing; lands in the release of M3-6, which is its first caller. *Tests*: the same rows from both compilations around the size, in each of the three places; a statement with two sets in it past each dialect's limit; the plan unchanged below the size. *Approves*: ordinary review.
- **M3-6, the upward width.** *Goal*: [D3](#d3--the-width-that-reaches-up). *Files*: `sharing.zod.ts` (the third value); `unit-shared-record-ids.ts` (the row type, and the one table); the lists that the table replaces, in `unit-grant-reader.ts`, `unit-rule-pass.ts` and `declared-rule-recipient-check.ts`, and `unit-row-upgrade.ts`, which reads the second; `business-unit-graph.ts` (the descent); `caller-units.ts` (`below`, kept per person); `unit-share-arms.ts` (the probe, and the edit check in memory); `own-share-read.ts` (its probe) and `sys-record-share.object.ts` (the row type, and the index that probe is owed); `packages/plugins/plugin-security/src/security-plugin-explain-access.ts` (its read in memory) and `explain-unit-shares.ts`; the documentation sentence of D1's row for D6; changesets; the release note. *Size*: +1,200 to 1,800 lines. *Waits for*: M3-1b and M3-5 merged; question 1 answered; its reading taken on its own head and decided by the maintainer before the PR is handed over. If question 1 is answered B, this card gains the capability check at the doors and its refusal sentence. A server of the release before it removes rows of the new type; the pass a start owes and the release note are those of M3-1b. *Tests*: the pin of D3; each case of D3's table; a failed probe and a failed descent, which drop the upward arm alone; the three acceptance steps of ADR-0169 D7 turned upside down (a person in a unit above reads; removed, reads nothing; put back and the record's unit moved out from under theirs, reads nothing; no record written in between). *Approves*: governed approver, with a contract review of record.
- **M3-7, the upward width in the skills text**, and **M3-8, in the form**: one sentence and one choice. *Wait for*: M3-6 merged; same release. *Approve*: as M3-2 and M3-3.
- **M3-9, the notes owed at landing.** *Goal*: the dated notes on ADR-0057 D5, ADR-0117 and ADR-0170 D5, and the status lines of this record and of ADR-0169, by the seat that lands each behaviour: an implementation PR does not carry `docs/adr/**`. *Order*: [#46090](https://github.com/objectstack-ai/objectstack/issues/46090) adds the notes M2 owes, one of them under ADR-0170 D5, and goes first. Whichever change to that record lands second merges `main`, puts its note after the other's and rewords neither; that holds for the PR of this record too. *Files*: `docs/adr/**` only. *Approves*: governed approver.

MySQL is not a card of M3: #45965 owns it. Whichever lands second owes the other's proof on MySQL: the forced interleavings of D2, the array binding of M3-5, and the reading of D3.

## Questions for the maintainer

1. **Which side of the open and paid line is the upward width on?** With it, a deployment gives per object and per rule what the depth scope `unit_and_below` gives per permission set: people above see records by where they sit in the tree. The rule goes by a field of the record, the depth scope by the owner's unit. [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md)'s seam note keeps "explicit sharing recipients" open and makes "hierarchy-relative visibility" the paid capability, and ADR-0169 says any other line is the cloud repository's to draw.
   - **A (recommended)**: open, like the two existing widths. It is an explicit grant an administrator writes on one object, it admits every member and cannot be narrowed to a permission set, and it serves the objects without a person as owner that the depth scopes do not reach.
   - **B**: served only where the hierarchy capability is registered; the two downward widths stay open. Costs a capability check at the doors and a second refusal sentence.

M3-0 to M3-5 do not wait for the answer.

Not asked, because already settled: that every member of the upper units is admitted (the decision card's own words, 「…的人可见」); that the platform's `owning_company_id` is refused (ruling `8035626417`); that an update of a record and the change of its row are one transaction (ADR-0170 D5; what [D2](#d2--the-record-write-and-where-its-unit-of-work-is-asked-for) proposes for an insert is its own decision, above); that team and position come later (ruling `7934184461`).

## Readings

**Hand SQL, not the product.** Tables shaped like the unit tree, an object and `sys_record_share`, loaded by a script, read through the `pg` and `better-sqlite3` clients. No engine, no driver, no leaf was in the path. Medians of five warm runs, in milliseconds. PostgreSQL 16.16, local, 4 cores, `fsync` off; plans were not inspected.

Load: 60,667 units in six levels (1, 6, 60, 600, 6,000, 54,000), 500,000 records each naming a random unit, 2,000,000 share rows (per record one upward row, one downward row, two person rows), table 479 MB.

| Units below the person | Descent (reads) | Count: list / one array / recursive | First page of 50: list / one array / recursive | One record by id: list / one array / recursive |
|---|---|---|---|---|
| 1 | 0.8 (1) | 40 / not read / 104 | 42 / not read / 42 | 0.7 / not read / 1.3 |
| 10 | 0.9 (2) | 38 / not read / 75 | 30 / not read / 22 | 1.0 / not read / 1.4 |
| 101 | 2.9 (3) | 44 / not read / 71 | 9 / not read / 12 | 2.1 / not read / 2.4 |
| 1,011 | 4.6 (4) | 59 / 59 / 90 | 21 / 17 / 17 | 16 / 15 / 20 |
| 10,111 | 37 (13) | 207 / 200 / 256 | 116 / 106 / 164 | 129 / 106 / 169 |
| 60,667 | 194 (64) | 896 / 810 / 1,230 | 652 / 552 / 975 | 696 / 571 / 984 |

- The descent binds 1,000 parents to a read. The same page with no upward arm: 31 ms.
- The probe: 0.4 ms on an object with no such row, 0.1 ms on one with rows.
- The distinct units the object's rows name (option 3a): 163 ms for 60,649 units.
- Statement and values: 286 kB at 10,111 ids, 1.8 MB at 60,667.
- SQLite 3.53 in memory, a smaller load (200,000 records, 400,000 share rows): at 10,111 ids a page takes 164 as a list and 112 through `json_each`, a count 270 and 205; at 60,667 the list is refused ("too many SQL variables") and `json_each` answers in 585 and 612; the descent takes 115 (64 reads).
- Through `knex` and `better-sqlite3`, the call the driver's leaf makes, with no engine and no driver in the path: 32,766 bound values are taken, 32,767 are refused ("too many SQL variables"), and 60,667 ids as one `json_each` value are taken.
- The by-id figure grows with the set. That is this statement's plan; whether the product's is the same is part of the reading owed.

## Not run, not verified

- **No product code ran.** Every figure above is hand SQL, or a hand call of the library the driver binds with.
- **MySQL**: no server on the machine. Its bind limit, an array binding and every read are not measured; owed with #45965.
- **The cost of D2's unit** on an eligible object with no rule: not measured. It needs #46095, and M3-1a takes it first.
- **Two engines over one database**: not run; M3-1a's pin.
- **An earlier release beside M3**: what it does with a rule row that carries the new column was read, not run: it removes rows and adds none. M3-1b pins that, and the pass a start owes.
- **The test in memory** of the edit check and of explain: designed here, not built and not timed. It is part of the reading D3 owes.
- **The own share list's probe**: that no declared index serves it was read from `packages/plugins/plugin-sharing/src/objects/sys-record-share.object.ts`; the read was not timed.
- **The PostgreSQL bind limit** is the first revision's hand reading; it was not taken again.
- **The descent against `descendants`**: the hand descent had no inactive unit and one organization.
- **Open pull requests**: #45639 (a record proposed under the number 0171) was open on 2026-12-27. This record takes the number after that one and does not depend on it. #45753 (dated notes on ADR-0117) merged that day, at `d1957d097`. Its notes say what [D4](#d4--the-field-a-rule-may-name) relies on: an application that records a unit on a record declares the field itself, and the platform writes nothing into it. For the first revision, the first 100 files of each of the 62 pull requests then open were searched for another new record; none was found.

## References

- Records: [ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) (D5, the seam note); [ADR-0111](./0111-record-share-management-authority-and-verb-boundary.md) D7; [ADR-0117](./0117-owning-business-unit-record-stamp.md) (the note of 2026-12-24); [ADR-0169](./0169-record-relative-sharing-recipient-names-a-unit-team-or-position.md); [ADR-0170](./0170-a-rules-grant-to-a-business-unit-is-one-row-matched-to-the-callers-units-at-read-time.md).
- Cards: #38414, #44845, #45641, #43915, #45965, #46090, #46095.
- Code, at `fbe3d1029`: the files named above, each by path.
