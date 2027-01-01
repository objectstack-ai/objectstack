---
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(queues): Claim no longer takes a record from a colleague who was faster

Clause-②: yes (widening)
Metadata-protocol: none

- **Claim** on a record page takes the record only while nobody has it, whoever presses. For somebody who may change the owner of a record, such as a team lead, it was a plain change of owner: on a page loaded a moment ago it took the record from the agent who had just claimed it, and both were told that it worked. Two leads who pressed at once were both told so too. Now the one who comes second reads that somebody else claimed the record first.
- Taking a record from its owner is **Change Owner**, as before.
- A record in which only something else changed since the page loaded is still claimed.
- Where the page has no version of the record, because `updated_at` is hidden from the person or the object does not keep it, a lead's Claim still takes the record, as before. Where the platform does not store `updated_at` itself (an external object whose remote column no field maps), a record claimed earlier is left alone, but two leads at the same moment can still both be told that it worked.
- Of two agents who press at once on an object with private records, the second now often reads "This record is no longer waiting to be claimed." where "Someone else claimed this record first." came before: by then the record is out of their sight.
- The server is unchanged. An API caller who may change owners and sends `owner_id` alone still makes a transfer. To claim only while nobody has the record, send the `updated_at` you read as `If-Match`.
- `claimQueuedRecord` of `@object-ui/plugin-detail` takes the record the page shows as an optional fifth argument, and `ClaimWriter.update` gets an optional `{ ifMatch }`. A call with four arguments writes as before.
