# Record History schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

[#48394] One record's changes, answered from the audit ledger to a caller who
may read that record: `GET /api/v1/data/{object}/{id}/history`, the `history`
operation an object derives from `get` and `enable.trackHistory: true`.

The caller needs no right to `sys_audit_log` and gets none: the server reads
the ledger, for the one record the path names, and answers the shape below.

- **Who is answered.** A caller who can read the record and may read the
  record activity stream (`sys_activity`). A record the caller cannot read
  answers the by-id read's own 404. An object without
  `enable.trackHistory: true`, and every object the platform itself ships,
  answers 405 `OBJECT_API_METHOD_NOT_ALLOWED`.
- **Which fields.** Those the caller is served unmasked today, on both sides
  of a change. A field whose values the object or the field turns off
  (`fieldHistory`), whose type is masked, or whose type has no one-line text,
  is named without values. An update with no field left is not an entry.
- **Where it starts.** At the record's own creation. A restored record is
  the same record.
- **What it never carries.** An IP address, a browser, a whole-record
  snapshot, or any row that is not a create, update, delete or restore of
  this record.

> **Source:** `packages/spec/src/api/record-history.zod.ts`

## TypeScript Usage

```typescript
import { RecordHistoryActionSchema, RecordHistoryActorSchema, RecordHistoryChangeSchema, RecordHistoryEntrySchema, RecordHistoryResponseSchema } from '@objectstack/spec/api';
import type { RecordHistoryAction, RecordHistoryActor, RecordHistoryChange, RecordHistoryEntry, RecordHistoryResponse } from '@objectstack/spec/api';

// Validate data
const result = RecordHistoryActionSchema.parse(data);
```

---

## RecordHistoryAction

What happened to the record. `delete` is answered only for a record that was restored afterwards.

### Allowed Values

* `create`
* `update`
* `delete`
* `restore`


---

## RecordHistoryActor

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string \| null` | ✅ | The user the change was made as; `null` when no person made it (a flow, a scheduled job, a service). |
| **name** | `string` | optional | That user's name, read as the caller. Absent when the caller cannot read the user or the user is gone. |
| **impersonatedBy** | `string` | optional | The id of the administrator who made the change while signed in as that user. |
| **performedBy** | `string` | optional | The assistant or connected application that made the change for that user: an agent name or an OAuth client id. |
| **performedByClientName** | `string` | optional | The connected application's name, as it was when it made the change. |
| **agentRunId** | `string` | optional | The agent run the change was made in. |


---

## RecordHistoryChange

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The changed field, by machine name. |
| **from** | `any` | optional | The stored value before the change, `null` when it was empty. A lookup holds the target's id. Absent, with `to`, when the field's values are not shown: `fieldHistory` is off for it, its type is masked, or its type has no one-line text. |
| **to** | `any` | optional | The stored value after the change; see `from`. |


---

## RecordHistoryEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The entry's id. |
| **at** | `string` | ✅ | When it happened, an ISO 8601 instant. |
| **action** | `Enum<'create' \| 'update' \| 'delete' \| 'restore'>` | ✅ | What happened to the record. `delete` is answered only for a record that was restored afterwards. |
| **actor** | `{ id: string \| null; name?: string; impersonatedBy?: string; performedBy?: string; … }` | ✅ |  |
| **changes** | `{ field: string; from?: any; to?: any }[]` | ✅ | The fields an update changed, as the caller may read them; empty for every other action. |

### Nested Shape: `RecordHistoryEntry.actor`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string \| null` | ✅ | The user the change was made as; `null` when no person made it (a flow, a scheduled job, a service). |
| **name** | `string` | optional | That user's name, read as the caller. Absent when the caller cannot read the user or the user is gone. |
| **impersonatedBy** | `string` | optional | The id of the administrator who made the change while signed in as that user. |
| **performedBy** | `string` | optional | The assistant or connected application that made the change for that user: an agent name or an OAuth client id. |
| **performedByClientName** | `string` | optional | The connected application's name, as it was when it made the change. |
| **agentRunId** | `string` | optional | The agent run the change was made in. |

### Nested Shape: `RecordHistoryEntry.changes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **field** | `string` | ✅ | The changed field, by machine name. |
| **from** | `any` | optional | The stored value before the change, `null` when it was empty. A lookup holds the target's id. Absent, with `to`, when the field's values are not shown: `fieldHistory` is off for it, its type is masked, or its type has no one-line text. |
| **to** | `any` | optional | The stored value after the change; see `from`. |


---

## RecordHistoryResponse

One page of a record's history.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **entries** | `{ id: string; at: string; action: Enum<'create' \| 'update' \| 'delete' \| 'restore'>; actor: object; … }[]` | ✅ | One page, newest first: by time, then by entry id. A page may hold fewer entries than `limit`, even none, and still be followed by another: only `nextCursor` says whether one follows. |
| **nextCursor** | `string \| null` | ✅ | The cursor of the next page, or `null` when this page is the last. |
| **complete** | `boolean` | optional | On the last page only: whether the history reaches back to the record's creation. `false` when older changes are no longer kept online or were never recorded. |

### Nested Shape: `RecordHistoryResponse.entries[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The entry's id. |
| **at** | `string` | ✅ | When it happened, an ISO 8601 instant. |
| **action** | `Enum<'create' \| 'update' \| 'delete' \| 'restore'>` | ✅ | What happened to the record. `delete` is answered only for a record that was restored afterwards. |
| **actor** | `{ id: string \| null; name?: string; impersonatedBy?: string; performedBy?: string; … }` | ✅ |  |
| **changes** | `{ field: string; from?: any; to?: any }[]` | ✅ | The fields an update changed, as the caller may read them; empty for every other action. |


---

