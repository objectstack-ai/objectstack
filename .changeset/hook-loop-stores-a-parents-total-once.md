---
"@objectstack/objectql": patch
"@objectstack/spec": patch
"@objectstack/plugin-approvals": patch
"@objectstack/plugin-audit": patch
"@objectstack/plugin-auth": patch
"@objectstack/plugin-pinyin-search": patch
"@objectstack/plugin-sharing": patch
"@objectstack/service-storage": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

perf(objectql): a hook that changes the lines of a document one by one stores their parent's total once

An app's hook that cancels the lines of a document in a loop had the total of the customer, and every total above it, added up and stored again after each line. Each is now stored once, when the hook ends, or earlier when something reads a total. The app does not change. On PostgreSQL such a save of 200 lines went from about 2.5 to 0.6 seconds.

It applies only where no record above the lines has a hook on its update: an app's hook, a hook or a middleware that a plugin registers, or a flow that starts on the update, a sharing rule included. Where there is one, each line updates the parent as before. The same holds where a rule reads the total, and where such a record has a stored computed field, an amount converted from a total, a validation rule that judges the whole record on an update, a field that is required on a condition, or a roll-up that might be refused whatever the records hold. A count, and an aggregate of a number field, are known not to be, with a filter that compares fields of the line with plain values. Others keep one update for each line: the latest of a date, a filter with a `{placeholder}`, on a related record or by a text search, and a roll-up over an external object. A loop that inserts or deletes lines keeps one update for each line as well while a plugin has an `afterInsert` or `afterDelete` hook on every object; the audit, file, auth, settings, email, approvals and sharing plugins have one after one of the two, so on most deployments such a loop gains nothing. The same holds for a hook that runs outside a transaction, and for one with `onError: 'log'`, because the save goes on when it fails. A record of another object that the loop also writes makes no difference. An app that needs the speed there uses `updateEach`.

The hook reads the same totals as before, wherever in the loop it asks. Three things to know:

- The parent is updated once for the whole loop, so one realtime event, and one webhook delivery, tells of it and not one for each line. The record's history does not change: it never held an update that stores roll-ups alone.
- When a total cannot be stored, the error names the parent record and the field. It no longer carries the line (`written`), since the total belongs to all lines of the loop. Where the database itself fails while it stores a total, the error comes when the hook ends or reads a total, so a `catch` around the write of one line does not see it. The save is refused then. If its caller holds the transaction and commits it all the same, the lines are stored and the total is not.
- If the hook changes a line through a database driver it holds itself, and not through the engine, a total it reads later in the loop may not hold that line yet. It does when the hook ends, if the hook changes a line of the same parent through the engine too.

Beside the hooks: a delete in a `POST /batch` that takes other records with it now puts their current totals into the recycle bin. It put the totals from before the batch there, and a restore brought those back.

For plugins: `registerHook` takes an optional `settledRollUps: true`. It says that the hook needs no run for each recompute of a roll-up, because one run on the final total does the same. The engine does not check it. Every update hook that does not say so counts as a hook of the record, so nothing changes for it. The platform's own hooks on every object say it.
