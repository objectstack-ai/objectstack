---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(service-automation): the rows a pull refused stay listed, by key and reason, and the mapping stays degraded until they are written

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the pull's run record; `content/docs/automation/jobs.mdx` carries the rule and is updated here

A pull that refused a row and wrote a newer one stored a read position past the refused row. The next pull did not ask for the row again and read `completed`, and nothing said which row was refused or why. The rule is ADR-0153 D2's; the run record now keeps it.

- **`sys_sync_run` has three new columns.** `refused_rows` lists the first 50 rows a pull refused, each with its key in the source, the reason code and the field. `open_refused_rows` lists the rows refused and not written since, up to 200, on the run that holds the read position, which is never aged out. `open_refused_count` is how many were still not written when the run ended.
- **A mapping with such rows is `degraded`**, on `sys_sync_run` and as the job run's outcome, also when the pull itself refused nothing. An alert on `degraded` can now fire where the run read `completed`. The reason says how many rows, and what to do: fix the cause, then change the row at the source, or run a full pull.
- **A row leaves the list** when a pull writes it, or when a full pull ends without refusing it. A row the source deleted while it was refused leaves only with a full pull. A full pull of a `connectorSource` with no `paging` declared may have been answered a first page, so it removes only the rows it wrote. Rows refused before this version are not listed; one full pull finds them.
- **The two lists need the `setup.access` permission**, because a source key can be personal data. Other readers of the run see the counts and the status.
- **`ConnectorSourcePullResult`** (`@objectstack/spec/contracts`) has a new optional `openRefused`. `SyncRunLedger` has two new optional methods, `openRefusedSince` and `keepOpenRefused`, and `commit` takes the open rows as an optional last argument. Under a ledger without them, the list is stored only together with a read position.
