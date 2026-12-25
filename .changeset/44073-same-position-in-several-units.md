---
'@objectstack/plugin-security': patch
'@objectstack/metadata-protocol': patch
'@objectstack/driver-mongodb': patch
'@objectstack/cli': patch
'@objectstack/plugin-sharing': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(plugin-security): one person can hold the same position in several business units

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: follow-up #45313 — skills/objectstack-data/rules/security.md and skills/objectstack-data/evals/hooks-security-seeds-datasources.json still say that one person holds a position once; `content/docs/permissions/administrator-guide.mdx` and `positions.mdx` teach the new rule here

**One person holds a position once in each business unit.** `sys_user_position` was unique by `(user_id, position, organization_id)`, so "sales manager of East" and "sales manager of South" could not both be given to one person. The key is now `(user_id, position, business_unit_id, organization_id)`. Each assignment applies in its own unit, and they add up.

- **The same position in the same unit** is refused the second time, as before (409 `UNIQUE_VIOLATION`).
- **An assignment without a unit** applies in every unit the person belongs to. A second one would only repeat the first, and removing one would leave the other in force, so there is at most one per person, position and organization. It can stand beside assignments that name a unit. A SQL UNIQUE treats an empty unit as distinct from every other, so the wider key alone would admit a second one: the runtime index `uniq_sys_user_position_unitless`, on `(user_id, position, organization_id)` where `business_unit_id` is empty, refuses it. `metadata-protocol` builds it at schema sync on SQL, and `driver-mongodb` at collection sync. MySQL before 8.0.13 and MariaDB before 10.3 have no form for it: they keep the old key and refuse a second unit, and one `error` line says so each boot. The in-memory driver has no such index and stores a second assignment without a unit, which the old key refused there.
- **An upgraded database** keeps the old key until that index stands, so it is never without a rule over its rows. The old key goes with the next schema sync that applies safe changes, or with `os migrate apply`; a run that has to build the index first leaves the old key to the next run or start. Until then a second unit is still refused with 409. `os migrate plan` lists the new index and `os migrate duplicates` lists what would block it. No row is changed or deleted: a database that already holds two assignments without a unit for one person, position and organization keeps both, the build is refused, and the log names them.
- **What the new index costs a start.** On SQLite and PostgreSQL a schema sync now asks for four runtime-owned indexes before their tables: this one, and those of `sys_setting`, `sys_notification_preference` and `sys_metadata_activation`. An index that stands costs one read a sync where it cost two. So once the new index stands, a start makes no more reads than before where at least two of those three tables exist, and a few more where fewer do. On MySQL and MariaDB the new index costs two reads a start.
- **Setup → Positions → Members**: Add members lists the people who hold the position already too, so they can be added in another department. In the department chosen there they show as "already holds it" and cannot be picked. Moving a person to another position compares by department in the same way.
- **While a database still has the old key**, Setup says so where it refuses the second department, in every platform language: the person has an assignment already, its department can be changed, and whoever runs the system has to update the database (`os migrate apply`). On MySQL before 8.0.13 and MariaDB before 10.3 that command cannot lift the refusal: the server needs a newer version first. The page said that someone else had just changed the members, and asked to try again. A person whose assignment in another department has ended is not added by Add members then, where the add replaced the ended row before: "Add again" on that row does it, with the new department.
- **Remove, End early and Move** say so when the person holds the position in another department too: that assignment stays in force, and the dialog names its department. They said that the person loses what the position grants.
- **Edit and Add again** compare by department as Add members does: a department where the person holds the position already is refused with that reason, and an ended assignment there is replaced in the same request.
- **The people list of a permission set** shows a position once for a person who holds it in several units.
- **A renamed position** (`renamedFrom`) carries its holders unit by unit. A row stays on the old name only when the person already holds the new one in the same unit.
- **`os migrate record-depth`** proposes the same position in the other unit (`assign_in_second_unit`) where it proposed a second position.
- **The note on record depth in this release** says that one person holds a position once in an organization, and lists the ways to give a position's depth in another unit. This change ends that rule: assigning the same position in the other unit too is one more way. The version before the upgrade refuses it, so to prepare there, use a second position as that note says.

**Dates of a business unit membership written without a time zone** are read by the write rules as they are stored, in UTC. The rules read them in the server process's own zone before, so on a host that is not on UTC a membership whose end lay within that offset could be taken for ended, or a start and an end for the wrong order.

**Three things to know about the primary business unit**, whose rule is new in this release:

- Giving one membership the flag and taking it from the other happens in one transaction where the default datasource has one. Where its driver declares none, or the membership table is on another datasource, they are two writes: a failure between them answers an error and leaves two primary memberships.
- Every create of a membership runs in a transaction where there is one. Inside it the engine refuses a hook's write to an object on another datasource, except to a system ledger such as the audit log, which it writes outside the transaction. So a code-registered hook on `sys_business_unit_member` that makes a refused write makes the create fail, whether or not it names the flag.
- No lock is taken, so two writes at the same moment can both store a primary membership for one person: two that each name a unit primary, or two creates that name none, for a person who has no primary membership or whose primary one has ended. The next write that names one of them settles it.

The help of Primary Assignment says, in every platform language, that the next unit a person joins after the main one has ended becomes the main one.
