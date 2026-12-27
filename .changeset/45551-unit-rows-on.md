---
'@objectstack/plugin-sharing': patch
---

feat(plugin-sharing)!: a sharing rule for a business unit stores one grant for the unit

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — the words of a sharing rule do not change, and no published skill says how its grants are stored

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export is removed or re-shaped: every sharing rule parses and names its unit as before. The stored grants are moved by the server itself at its first start. What narrows is one save, of a rule whose object is stored where it could share nothing, and the message of the refusal names the way out -->

**BREAKING** On PostgreSQL and SQLite (and on MySQL, which has an entry of its own), a sharing rule for a business unit (`business_unit` or `unit_and_subordinates`) stores one `sys_record_share` row for each record it matches. The row names the unit. Until now it stored one row for each person in the unit (ADR-0170). Who is in the unit is read with each request, so once a rule's grants are moved, a change of a membership, of its dates or of the unit tree counts at once and rewrites no grant.

A server says at its start, in one line, which way it stores them. MariaDB, `node-sqlite3`, and Turso with an embedded replica or on a remote database keep one row for each person and work as before.

**What changes for you**

- Code or a report that reads `sys_record_share` to find out who may see a record: a row of a rule for a unit now has the unit's id in `recipient_id` and its kind in `recipient_type`. Read the two columns together, or ask the platform who has access.
- A rule for a business unit on an object of a database that cannot match a person to a unit (another datasource than the grants, or a driver without the lookup) is refused when it is created, or when its object or recipient changes: `422 SHARING_NOT_ENABLED`. A rule that is already stored there shares nothing, and the start names it in the log. Share with a position, a team or users there.

**The upgrade moves the stored grants**

- The first start runs each such rule once. It stores the unit's rows first and removes the rows of people after, so nobody loses access on this version meanwhile. A stored rule is run before the server listens, a rule an app declares after it.
- Servers of the earlier version may run beside this one. They do not know a unit's row and put rows of people back when a record is saved there or when they start. A new job, `sharing_unit_row_upkeep`, looks every five minutes, on one server, and runs a rule again that has such rows, or whose recompute was cut short. While the earlier version still runs, a record that only it has saved can be missing for the people of a unit that had no member at that moment, until the record is saved again or a server of this version starts.
- Until a rule has only grants for the unit, a leftover grant for a person can still admit somebody who has since left it (ADR-0170 D7). At the first start this ends with the rule's run. Beside a server of the earlier version it ends within one interval of the job and the run, or two intervals and the run where a server stopped inside that rule's run, or without a job service at the next start.
- Going back to the earlier version needs no step: its start stores the rows of people again. Until it has run a rule, the people of the unit do not see what that rule shares.
- `sys_record_share` gets an index on `(source, source_id, recipient_type)`, which that job reads. The first start builds it on every database, also on MariaDB and the others that keep one row for each person, where nothing reads it yet. PostgreSQL takes writes meanwhile. Measured: 14 s for ten million grants on PostgreSQL 16, 1.5 s for two million on SQLite.
- Two servers that start at the same moment can both run a rule. One of them then logs that the rule was held by another transaction, most likely a server that recomputes it, and the other one finishes it.
- Without a job service the check is made at each start only, and the log says so.

`SharingRuleService` gains two public methods for the plugin's own wiring, `unitRuleRefusal` and `withdrawUnservedUnitRows`.
