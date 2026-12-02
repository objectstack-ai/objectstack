# Comment Threads — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

The comment threads read — `POST /api/v1/comments/threads/query`.

One request that answers the discussions on the records a list page shows:
the top-level comments (`sys_comment` rows with no `parent_id`) on the
records of one object that the list's own filter selects, newest first, one
page at a time, each with the record it is on (id and display name), how
many replies it has and the faces of its latest repliers.

## Which records

The request names the object and carries the list's filter in the syntax
`GET /data/{object}` accepts (the saved view's filter AND the reader's
temporary filters; a search box is not a filter and is not sent). The
threads are the ones on the records that filter selects AND the caller may
read: the server plans the caller's own read of the object with that filter
and places it, as one subquery, in the comment read. No id list is read
first, so a view of any size is answered in full; where the engine cannot
prove the planned read (a parent narrowed after its driver call, another
datasource), it reads the ids as the caller and refuses past its cap rather
than answer part of the view. An object whose driver cannot run the subquery
(MongoDB, OData) is refused up front.

## As the caller, every step

The object read is the caller's: its object grant, row scope and field
rules apply, so a filter naming a field the caller cannot read is a
`PERMISSION_DENIED`, never an empty answer, and a caller with no read on
the object gets that read's own refusal. The comment read is the caller's
too, so the comment read gate decides exactly as it does on
`GET /data/sys_comment`. The record names and the repliers are read as the
caller. The read answers nothing those two list reads do not already answer
the same caller.

## Paging

`cursor` is the `nextCursor` of the previous page, opaque. It is a keyset
over the threads' creation time and id, so a comment posted while a reader
pages does not shift the pages after it: no thread is answered twice and
none is skipped.

## Refusals, before anything is read

A body key this schema does not declare, any query parameter, a `limit`
out of range or a `cursor` the server did not issue is
`VALIDATION_ERROR` / 400; a `filter` the list read cannot lower is
`INVALID_FILTER` / 400, the answer `GET /data/{object}` gives the same
value, and `null` or `[]` is no filter. An unknown object is `OBJECT_NOT_FOUND` / 404,
an object the data door does not serve answers the data door's own refusal,
`sys_comment` itself is `VALIDATION_ERROR` / 400, and an object whose
comments are switched off (`enable.feeds: false`) is `FEEDS_DISABLED` / 403.

> **Source:** `packages/spec/src/api/comment-threads.zod.ts`

## TypeScript Usage

```typescript
import { CommentThreadSchema, CommentThreadRecordSchema, CommentThreadReplierSchema, CommentThreadsQueryRequestSchema, CommentThreadsQueryResponseSchema } from '@objectstack/spec/api';
import type { CommentThread, CommentThreadRecord, CommentThreadReplier, CommentThreadsQueryRequest, CommentThreadsQueryResponse } from '@objectstack/spec/api';

// Validate data
const result = CommentThreadSchema.parse(data);
```

---

## CommentThread

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comment** | `Record<string, any>` | ✅ | The thread's top-level `sys_comment` row, with the fields the comment read serves this caller. |
| **record** | `{ id: string; name: string }` | ✅ | The record the thread is on. |
| **replyCount** | `integer` | ✅ | How many replies the thread has, at any depth, as the caller may read them. |
| **repliers** | `{ id: string; name: string \| null; avatarUrl: string \| null }[]` | ✅ | The latest distinct repliers, newest first, at most 3. |

### Nested Shape: `CommentThread.record`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The record id. |
| **name** | `string` | ✅ | The record's display name, read as the caller from the object's title field; `Record #` and the id when that field is empty or not served to the caller. |

### Nested Shape: `CommentThread.repliers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The replier's user id. |
| **name** | `string \| null` | ✅ | The replier's display name, as the reply stored it. |
| **avatarUrl** | `string \| null` | ✅ | The replier's avatar, as the reply stored it. |


---

## CommentThreadRecord

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The record id. |
| **name** | `string` | ✅ | The record's display name, read as the caller from the object's title field; `Record #` and the id when that field is empty or not served to the caller. |


---

## CommentThreadReplier

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The replier's user id. |
| **name** | `string \| null` | ✅ | The replier's display name, as the reply stored it. |
| **avatarUrl** | `string \| null` | ✅ | The replier's avatar, as the reply stored it. |


---

## CommentThreadsQueryRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The object whose records the list shows, by machine name. Its threads are the ones answered; it may not be `sys_comment` itself. |
| **filter** | `any` | optional | The list's filter, in the filter syntax `GET /data/{object}` accepts: the saved view's filter AND the reader's temporary filters. It is run as the caller's read of the object, so it can only narrow the records the caller may read. Absent: every record of the object the caller may read. |
| **showResolved** | `boolean` | optional | Whether resolved threads are answered too. Absent or false: only threads that are not resolved. |
| **onlyMine** | `boolean` | optional | Only the threads the caller started, replied in or is mentioned in (the thread's stored participants). Absent or false: every thread. |
| **limit** | `integer` | optional | How many threads one page holds, from 1 to 50. Absent: 25. |
| **cursor** | `string` | optional | The `nextCursor` of the previous page, as it was answered. Absent: the first page. |


---

## CommentThreadsQueryResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **threads** | `{ comment: Record<string, any>; record: object; replyCount: integer; repliers: object[] }[]` | ✅ | One page of threads, newest first (by creation time, then id). |
| **nextCursor** | `string \| null` | ✅ | The cursor of the next page, or null when this page is the last. |

### Nested Shape: `CommentThreadsQueryResponse.threads[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comment** | `Record<string, any>` | ✅ | The thread's top-level `sys_comment` row, with the fields the comment read serves this caller. |
| **record** | `{ id: string; name: string }` | ✅ | The record the thread is on. |
| **replyCount** | `integer` | ✅ | How many replies the thread has, at any depth, as the caller may read them. |
| **repliers** | `{ id: string; name: string \| null; avatarUrl: string \| null }[]` | ✅ | The latest distinct repliers, newest first, at most 3. |


---

