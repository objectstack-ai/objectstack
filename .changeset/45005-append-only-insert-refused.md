---
"@objectstack/spec": minor
"@objectstack/plugin-security": minor
"@objectstack/plugin-audit": patch
---

feat(plugin-security)!: an app's automation adds rows only to an append-only object its own app owns

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: follow-up #47653

<!-- adr-0087: registered app-automation-append-only-insert-refused -->

**BREAKING.** A flow with `runAs: 'system'`, a hook that runs as system, an action body or handler, or a job that inserts into an object declared `managedBy: 'append-only'` which its app does not own is refused.

- FROM: the row was stored, and the server logged `[Security] Deprecated: inserting into …` once per kind and object.
- TO: `403 PERMISSION_DENIED`, as for a change or a delete of such a row. The refusal says what the automation may not do and what to do instead, with one `details.reason`, `not_own_ledger`. The server log names the owner.

It covers the platform's ledgers (`sys_audit_log`, `sys_activity`, `sys_email` and their siblings), another package's ledger, and code the platform cannot attribute to an app: an action handler or a hook that host code registers, a flow registered from code with no source, and a run that waited and goes on, after a restart, with an older version of its flow.

Not changed: an app's inserts into its own ledger, a write by a person, reads, and the rows the platform itself writes, the audit row of the automation's writes included.

A refused insert ends the body like any other refused write. An action answers 403, a job run is recorded `failed`, a flow run fails at that node, and a hook rolls back the write that fired it.

Before you upgrade, search the log of a 19.1 server for `[Security] Deprecated: inserting into`. Fix for each line:

- mail: `ctx.email.send` instead of a row in `sys_email`;
- a timeline entry: `ctx.activity.append` instead of a row in `sys_activity`;
- a record of your own: declare an append-only object in your package and insert into that;
- another app's ledger: call an action or a flow of that app;
- an action, a hook, a job or a flow stored in the environment that writes to a ledger a package ships: call an action or a flow of that package, or declare a ledger for the rows in the same package of the environment as the body;
- a handler or hook registered from code: declare it, with its `body`, in the package that owns the object.
