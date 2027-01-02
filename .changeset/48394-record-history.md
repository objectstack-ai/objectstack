---
'@objectstack/spec': minor
'@objectstack/plugin-audit': patch
'@objectstack/rest': patch
'@objectstack/client': patch
---

feat(data): a reader of a record can read its changes past 14 days, `GET /data/:object/:id/history`

Clause-②: yes (widening)
Metadata-protocol: semantic

On an object with `enable.trackHistory: true`, everyone who can read a record and the activity stream can read who changed which field, from what to what, and when, as far back as the audit log is kept online. Nobody gains a right to the audit log. Fields follow the reader's field permissions as they are today. Nothing to migrate and no storage is added: changes already recorded are answered at once.

| | FROM | TO |
| --- | --- | --- |
| An app object with `enable.trackHistory: true` | Members read 14 days of changes, from the activity stream. | They can also read older changes by API, those made before this upgrade included. |
| An app object with `trackHistory: true` and `activities: false` | Members are shown no changes. | They can read the record's changes by API. To keep changes from members, set `trackHistory: false`. |
| A record whose owner or company changed, or that was shared later | A new reader reads 14 days of earlier changes. | They read all of them: values written when they could not yet read the record are answered, within their field permissions today. |
| API keys and connected applications that read such an object | They read the record. | They can read its history too, as the user they act for. |
| The `history` operation | Declared, and served by no route. | Served. The objects the platform ships answer `405`. |

The SDK call is `client.data.getRecordHistory(object, id, { limit, cursor })`; the answer is `RecordHistoryResponseSchema` in `@objectstack/spec/api`.
