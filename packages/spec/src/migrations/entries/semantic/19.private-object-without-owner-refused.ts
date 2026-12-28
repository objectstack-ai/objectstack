// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A private object needs an owner the platform can read, and a record without
// an `owner_id` has none. A narrowing of the author-time doors, not of any key:
// `ObjectSchema` parses the declaration as before, so no tombstone and no D2
// conversion, and a stored or installed body is loaded with a finding
// (`private-object-owner-report.ts`, `@objectstack/plugin-sharing`). The
// unit-owned half is `private-object-unit-owned-refused`.
export const entry: SemanticMigration = {
  id: 'private-object-without-owner-refused',
  surface:
    "an object that declares sharingModel: 'private' and whose records have no owner: ownership: 'org' or 'none', "
    + "managedBy: 'synced' or another managed value, or systemFields: false, with no owner_id field of its own. In a "
    + 'stack that `os validate`, `os build` or `os lint` reads, or saved live or published at runtime (Studio, `PUT '
    + '/api/v1/meta/object/NAME`, a package publish, the MCP authoring door).',
  replacement:
    "Choose by who should read the records. sharingModel: 'public_read' opens them to every member who holds "
    + "read on the object, and fits a catalogue and a synced object; 'public_read_write' also opens editing to every "
    + "member who holds edit. ownership: 'user' gives each new record an owner and keeps the object private to them; the "
    + "records already stored get none by it, so assign their owner_id. A managed object declares an owner_id field of "
    + "its own (a lookup to sys_user) instead. 'controlled_by_parent' fits a detail whose access follows its master. The doors "
    + 'answer the rule id `security-private-no-readable-owner`; at runtime it arrives as `422 INVALID_METADATA`. An '
    + "installed package that ships such an object takes the change in the package's own source.",
  reason:
    "'private' means the owner of a record plus the people it is shared with, so it asks for an owner. There is no "
    + 'mechanical rewrite: a person as the owner and a wider sharing model are different intents.',
  acceptanceCriteria:
    '`os validate` reports no `security-private-no-readable-owner`, and publishing each object that declared it answers '
    + '200. A stored or installed object that still declares it keeps being loaded, the server names it in a warning at '
    + 'start, and its next publish is refused until one of the keys changes.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects'] },
};
