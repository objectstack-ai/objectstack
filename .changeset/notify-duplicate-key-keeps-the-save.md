---
'@objectstack/service-messaging': patch
---

On PostgreSQL, a notification whose `dedupKey` was sent by another run at the same moment no longer costs the caller its save. `MessagingService.emit()` writes the notification in a savepoint when it has a key and is called inside an open transaction, so the refused duplicate is skipped, the flow step says why it sent nothing, and the rows the caller wrote in that transaction are stored. Before, PostgreSQL ended the whole transaction and the save was lost. Nothing changes for a notification without a `dedupKey`, or outside a transaction.

Clause-②: no
Metadata-protocol: none
