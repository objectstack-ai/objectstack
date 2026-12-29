---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/plugin-audit': minor
'@objectstack/lint': minor
---

feat(spec,objectql,plugin-audit,lint)!: a row of a platform table whose name its own read alone serves is named by its id everywhere else

Clause-②: yes (narrowing)
Metadata-protocol: semantic — for a reference into one of eleven platform tables, `referenceNameVisible` serves the id with the floor name `Record #<id>`. No key or accepted value changes.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value is removed and a declaration that loads keeps loading; what narrows is a served name, which has no stored form to convert -->

**BREAKING** narrowing: for a reference into `sys_activity`, `sys_comment`, `sys_comment_reaction`, `sys_attachment`, `sys_attachment_version`, `sys_email`, `sys_mail_message`, `sys_mail_association`, `sys_inbox_message`, `sys_user_device` or `sys_channel_user_link`, `referenceNameVisible` serves a reader who is refused the row `{ id, name: 'Record #<id>', readRefused: true }`. An activity row that records a changed lookup into one of those tables, or into `sys_metadata` or `sys_metadata_history`, names the target by its id. No switch restores the name. Read such a row's name through the table's own read (the record's activity stream, its comments and attachments, the mail log, the recipient's inbox), where the table's own rules decide who sees it.

**The name of a row of these tables is served by the table's own read, and by nothing else.** Each names its rows by text a person wrote or by text composed from other records' values, and serves its rows per reader by rules of its own.

- **The set.** `OWN_READ_NAME_OBJECTS` in `@objectstack/spec/kernel` holds the thirteen tables, with the reason for each and what belongs in it. It also names, each with its reason, the platform tables that serve their rows by a rule of their own and are not in it, because their name holds no value of a record (`sys_audit_log`, `sys_notification` and `sys_approval_request` among them).
- **The catalogue check.** A test walks the platform's catalogue on a booted stack: a platform table that carries a read rule registered for it by name, or that has no data door, is in the set, or is named as weighed with its reason.
- **Expanded reads.** The id is served as the key declares, and the name is the floor. A reader who can read the row is served it as without the key.
- **Activity rows.** The sentence for a changed lookup into a table of the set shows the id for every writer, a write as the system included, and so does the row's record event.
- **At author time.** `os validate`, `os build` and the object save door report a warning where `referenceNameVisible` is declared on a reference into one of the eleven tables. The declaration loads, builds and saves.
- **Unchanged.** Every other target of the key. Activity rows already stored keep the title they were written with: no stored row is rewritten.
