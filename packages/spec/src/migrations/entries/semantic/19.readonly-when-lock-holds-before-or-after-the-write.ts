// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the UPDATE write (by id and bulk): a
// `readonlyWhen` lock is judged on the stored record as well as on the record
// the write stores. The stored view covers the record's own fields; a
// `parent`-scoped predicate is judged against the header the write lands on,
// on both views, as before. No D2 conversion and no metadata to rewrite: the
// declared predicate is unchanged, only the records it is judged on. No
// `relevantWhen`: the surface is a deployment's record writes, which no
// question over the stack can prove absent.
export const entry: SemanticMigration = {
  id: 'readonly-when-lock-holds-before-or-after-the-write',
  surface:
    'objects[].fields and objectExtensions[].fields: a field\'s readonlyWhen, as the server enforces it on an '
    + 'update by id or a bulk update',
  replacement:
    'Nothing to rewrite in metadata. A readonlyWhen lock holds when its predicate is true on the stored record or '
    + 'on the record the write stores, reading the record\'s own fields on each; a predicate that reads the '
    + 'master-detail parent is judged against the header the write lands on. A caller\'s value for a field locked '
    + 'on either is ignored, or refused with ERR_READONLY_FIELD_REJECTED under strictReadonlyWrites. Write such a '
    + 'field once its lock is false on the stored record, and derive a value the server owns in a beforeUpdate '
    + 'hook, whose writes the lock does not judge.',
  reason:
    'A readonlyWhen declares a state in which the field may not change. The server now judges the lock on both '
    + 'records a write touches, the stored record and the record the write stores, so the field keeps its stored '
    + 'value whenever either is in the locked state. The stored record contributes its own fields only: a predicate '
    + 'that reads the master-detail parent keeps being judged against the header the write lands on, on both '
    + 'records, as before. A bulk update keeps the field for the whole batch when it is locked in at least one '
    + 'matched row. A predicate that cannot be evaluated on the stored record refuses the write, as one that cannot '
    + 'be evaluated on the record the write stores already does (ADR-0137 D2). Not convertible: the metadata is '
    + 'unchanged, and which writes to restructure is a fact only the author holds. ADR-0087.',
  acceptanceCriteria:
    'Run each update a client or automation makes to a field that declares readonlyWhen, with onFieldsDropped or '
    + 'strictReadonlyWrites set, and confirm no write reports that field as dropped where the caller expected it '
    + 'to land.',
};
