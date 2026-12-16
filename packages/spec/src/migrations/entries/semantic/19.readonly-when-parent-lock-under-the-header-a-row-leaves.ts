// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the UPDATE write (by id and bulk): a
// `parent`-scoped `readonlyWhen` on a master-detail detail field is judged
// under the header a repoint leaves as well as the header it lands on
// (ADR-0058, #4889 addendum, as amended 2026-12-16). It narrows what
// `readonly-when-lock-holds-before-or-after-the-write` left as before: that
// entry judged a `parent` predicate against the landing header alone. No D2
// conversion and no metadata to rewrite. No `relevantWhen`: the surface is a
// deployment's record writes, which no question over the stack can prove
// absent.
export const entry: SemanticMigration = {
  id: 'readonly-when-parent-lock-under-the-header-a-row-leaves',
  surface:
    'objects[].fields and objectExtensions[].fields: a readonlyWhen that reads parent on a field of a '
    + 'master-detail detail object, the master_detail field included, as the server enforces it on an update by '
    + 'id or a bulk update that moves the record to another header',
  replacement:
    'Nothing to rewrite in metadata. A readonlyWhen that reads parent holds when it is true under the header the '
    + 'record leaves or under the header it lands on. A caller\'s value for a field locked under either is '
    + 'ignored, or refused with ERR_READONLY_FIELD_REJECTED under strictReadonlyWrites; a master_detail field '
    + 'locked that way keeps the record under its header. A header the caller cannot read binds no parent and '
    + 'holds the lock. Change such a field while the record is under an unlocked header, or in a beforeUpdate '
    + 'hook, whose writes the lock does not judge. A move that changes no locked field still lands. To freeze a '
    + 'whole document, declare closedStates on the header.',
  reason:
    'A parent-scoped readonlyWhen declares that a detail field may not change while its header is in a locked '
    + 'state. A move to another header is a change made under both headers, so the server now judges the lock '
    + 'under each, and the field keeps its stored value when either header is in the locked state. requiredWhen '
    + 'is unchanged. Not convertible: the metadata is unchanged, and which writes to restructure is a fact only '
    + 'the author holds. ADR-0087.',
  acceptanceCriteria:
    'Run each update a client or automation makes that moves a detail record to another header while changing a '
    + 'field whose readonlyWhen reads parent, with onFieldsDropped or strictReadonlyWrites set, and confirm no '
    + 'write reports that field as dropped where the caller expected it to land.',
};
