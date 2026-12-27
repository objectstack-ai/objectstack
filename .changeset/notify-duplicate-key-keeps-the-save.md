---
'@objectstack/service-messaging': patch
---

On PostgreSQL, a notification whose `dedupKey` was sent by another run at the same moment no longer costs the caller its save. `MessagingService.emit()` writes the notification in a savepoint when it has a key and is called inside an open transaction, so the refused duplicate is skipped, the flow step says why it sent nothing, and the rows the caller wrote in that transaction are stored. Before, PostgreSQL ended the whole transaction and the save was lost. Nothing changes for a notification without a `dedupKey`, or outside a transaction.

One limit: the savepoint covers everything the transaction runs while the refused insert is in flight. When code writes in the same open transaction at that same moment, for example the other branch of a `parallel` block, a write that answered successfully can be undone with the duplicate and no error says so. A statement that runs there before the rollback can also be refused, with PostgreSQL's "current transaction is aborted". Writes made before the notify step starts, or after it answers, are not affected.

Clause-②: no
Metadata-protocol: none
