---
'@objectstack/core': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/plugin-approvals': patch
---

perf: one request reads a person's grant rows once, so submitting or recalling an approval asks the database far less often

Clause-②: yes (widening)
Metadata-protocol: none

Submitting or recalling an approval took 6 to 8 seconds on a hosted database, because over a hundred statements ran one after another. More than a quarter of them read the caller's own grants again: for each flow the write starts, for the check of the person acting, for the notice, and once per member while the organization's administrators were looked for. On the measured document a submit went from 101 statements to 74 and a recall from 107 to 77, and an organization with more members no longer adds six statements for each.

- **What is held is rows, for one inbound request.** Every check still runs in full on them: the organization rule, the validity windows against its own clock, the switched-off permission sets. Nothing is kept for the next request.
- **A grant that changes is read again.** Any write to `sys_user`, `sys_member`, `sys_user_position`, `sys_user_permission_set` or `sys_metadata_activation`, by this request or another one in the same process, drops what is held, and so does another process's notice that authorization changed. A write in a transaction counts until the transaction commits or rolls back, so nothing read beside it in the meantime is kept. One limit: the engine is not told when a transaction opened on the driver itself ends, so a row read beside such a transaction can be served until the request ends or 30 seconds pass. A change another process makes without such a notice is seen by the next request, and by a request that runs for minutes within 30 seconds.
- **`@objectstack/core`**: new exports `withRequestGrantRows` (a transport runs each inbound request inside it; `@objectstack/plugin-hono-server` does), `readPrincipalRowsTogether` (read the grant rows of many people in one statement per object, before asking about each) and `readAccountRow`. A host with a transport of its own that does not call `withRequestGrantRows` reads as before.
