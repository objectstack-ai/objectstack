---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

fix(metadata-protocol): requests holding one record version no longer all succeed; one writes and the rest get `409 CONCURRENT_UPDATE`

Clause-②: yes (widening)
Metadata-protocol: none

`PATCH` and `DELETE` of a record with `If-Match` / `expectedVersion` compared the version in a read and then wrote without a condition. Requests arriving together all passed the read, so each save replaced the one before it and every caller got `200`; a `DELETE` arriving with a `PATCH` removed the edit it had never seen. The version is now compared in the write itself. One request succeeds. The others get the `409` this door already documents, with `currentVersion` and `currentRecord`, or `404` when the winner deleted the record. Requests that send no version are unchanged.

In-process, a by-id `engine.delete` takes the optional `expect` that a by-id `engine.update` has: `engine.delete('account', { where: { id }, context, expect: { updated_at: row.updated_at } })` deletes the row only if it still holds the values read, and throws `409 CONCURRENT_UPDATE` otherwise. An `IDataEngine` implementation that cannot honour it must refuse it, never ignore it. The type is `DeletePreconditionOptions` (`@objectstack/spec/contracts`).

A caller whose field permissions hide `updated_at` keeps the read-only check, as does a record whose `updated_at` names no instant and an external object that does not map the remote `updated_at`.

A by-id `engine.update` with `expect` whose every key is dropped as read-only now writes nothing, as the same update without `expect` already did. It used to move `updated_at` and run the `afterUpdate` hooks. A stale `expect` on it is still refused with `409`.
