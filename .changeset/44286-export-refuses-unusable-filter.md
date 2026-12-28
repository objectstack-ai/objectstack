---
'@objectstack/rest': patch
---

fix(rest)!: an export whose `filter` holds no filter is refused, as the list refuses it, instead of exporting every record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a request-side change on one read door: no metadata key, accepted metadata value, public export or stored row changes, and the fix is a client leaving `filter` out or sending a filter, so there is nothing for an upgrader to migrate -->

`GET /api/v1/data/{object}/export?filter=null` answered `200` with a file of every record the caller may read, and so did `0`, `false` and `""` (a JSON empty string). They are valid JSON, but none is a filter: the export dropped them and read the object unfiltered, with nothing in the answer to say so. `GET /api/v1/data/{object}` has always refused the same text with `400 INVALID_FILTER`.

The export now hands such a value to the list's own rule, so the two answer the same status, code and message, for `csv`, `json` and `xlsx`, on the `GET` and on `POST /api/v1/data/{object}/export` with the filter as text. Nothing is written before the refusal. The audit log records the request as a failed export, as it does for any query the read refuses.

A filter encoded twice (JSON text inside a JSON string) is refused too, as on the list. `true`, a number and a non-empty string were already refused; the message now names `filter`, the parameter the caller sent, where it named `where`.

Unchanged: no `filter`, an empty one, `[]` and `{}` mean "no filter", and every filter object or array selects what it did.

**BREAKING** for a client that sends the export a `filter` of `null`, `0`, `false`, `""` or a twice-encoded filter: it was answered `200` with a file; it is answered `400 INVALID_FILTER` and no file. The client SDK's `data.export(object, { filter: null })` sends `null` and is refused the same way; `filter: undefined` sends none.
The fix for a client: leave `filter` out to export every record, or send the filter once-encoded, as an object or an array.
