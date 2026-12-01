# Record Lock schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

[ADR-0162 D9] The one lock read, owned by the data layer:
`GET /api/v1/data/{object}/{id}/lock` for one record and
`POST /api/v1/data/{object}/locks` for a page of records.

It answers "is this record locked, and by which lock" for both producers the
record names: the engine's closed-state judgement (an object's
`closedStates`) and the approvals plugin's judgement of a pending request
under a node that locks, or of a passage of an approval on an object that
declares `closedStates`. It is there whether or not the approvals plugin is
installed; without it, only closed states lock.

- **Who is answered.** Every caller who can read the record, whether or not
  it may write it, and whether or not field permissions let it read the
  state field. A record the caller cannot read answers as one that does not
  exist.
- **What it never carries.** Which field or value closed the record, a
  request id, or participants.
- **`locked` means locked for a caller.** A system context is bound by
  neither lock; the read does not describe it.

The approvals-family read (`GET /api/v1/approvals/records/{object}/{id}/lock`,
`IApprovalService.getRecordLock`) is a different read and stays as
published: it answers for a pending request only.

> **Source:** `packages/spec/src/api/record-lock.zod.ts`

## TypeScript Usage

```typescript
import { GetRecordLocksRequestSchema, GetRecordLocksResponseSchema, RecordLockSchema, RecordLockEntrySchema, RecordLockReasonSchema, RecordLockSourceSchema } from '@objectstack/spec/api';
import type { GetRecordLocksRequest, GetRecordLocksResponse, RecordLock, RecordLockEntry, RecordLockReason, RecordLockSource } from '@objectstack/spec/api';

// Validate data
const result = GetRecordLocksRequestSchema.parse(data);
```

---

## GetRecordLocksRequest

The page lock read's body.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordIds** | `string[]` | ✅ | The records to answer, at least one and at most 200; a repeated id is answered at each of its positions. |


---

## GetRecordLocksResponse

The page lock read's answer (ADR-0162 D9).

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **records** | `({ recordId: string; locked: true; lockSource: Enum<'record' \| 'master'>; lockReason: Enum<'closed_state' \| 'approval'> } \| { recordId: string; locked: false \| null })[]` | ✅ | One entry per asked id, in order. |

### Nested Shape: `GetRecordLocksResponse.records[number][option 1]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The id as asked. |
| **locked** | `true` | ✅ | A caller's write of the record is refused by a lock. |
| **lockSource** | `Enum<'record' \| 'master'>` | ✅ | Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the request) and a line of a held master may not. Under `closed_state`, a caller's delete is refused for either source. |
| **lockReason** | `Enum<'closed_state' \| 'approval'>` | ✅ | Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request under a node that locks, or a passage of an approval on an object that declares closedStates). When both hold, `closed_state` is answered. |

### Nested Shape: `GetRecordLocksResponse.records[number][option 2]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The id as asked. |
| **locked** | `false \| null` | ✅ | `false` when no lock holds the record; `null` when the caller cannot read it or it does not exist. |


---

## RecordLock

One record's lock, as `GET /api/v1/data/{object}/{id}/lock` answers it (ADR-0162 D9).

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locked** | `true` | ✅ | A caller's write of the record is refused by a lock. |
| **lockSource** | `Enum<'record' \| 'master'>` | ✅ | Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the request) and a line of a held master may not. Under `closed_state`, a caller's delete is refused for either source. |
| **lockReason** | `Enum<'closed_state' \| 'approval'>` | ✅ | Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request under a node that locks, or a passage of an approval on an object that declares closedStates). When both hold, `closed_state` is answered. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **locked** | `false` | ✅ | No lock refuses a caller's write of the record. |

---


---

## RecordLockEntry

One record of the page lock read.

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The id as asked. |
| **locked** | `true` | ✅ | A caller's write of the record is refused by a lock. |
| **lockSource** | `Enum<'record' \| 'master'>` | ✅ | Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the request) and a line of a held master may not. Under `closed_state`, a caller's delete is refused for either source. |
| **lockReason** | `Enum<'closed_state' \| 'approval'>` | ✅ | Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request under a node that locks, or a passage of an approval on an object that declares closedStates). When both hold, `closed_state` is answered. |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **recordId** | `string` | ✅ | The id as asked. |
| **locked** | `false \| null` | ✅ | `false` when no lock holds the record; `null` when the caller cannot read it or it does not exist. |

---


---

## RecordLockReason

Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request under a node that locks, or a passage of an approval on an object that declares closedStates). When both hold, `closed_state` is answered.

### Allowed Values

* `closed_state`
* `approval`


---

## RecordLockSource

Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the request) and a line of a held master may not. Under `closed_state`, a caller's delete is refused for either source.

### Allowed Values

* `record`
* `master`


---

