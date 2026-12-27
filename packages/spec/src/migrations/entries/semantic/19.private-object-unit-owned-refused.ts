// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0117 D1] A private object needs an owner the platform can read. A
// narrowing of the author-time doors, not of any key: `ObjectSchema` parses the
// pair as before, so no tombstone and no D2 conversion, and a stored or
// installed body is loaded with a finding (`private-object-owner-report.ts`,
// `@objectstack/plugin-sharing`).
export const entry: SemanticMigration = {
  id: 'private-object-unit-owned-refused',
  surface:
    "an object that declares sharingModel: 'private' together with ownership: 'business_unit', in a stack that `os "
    + "validate`, `os build` or `os lint` reads, or saved live or published at runtime (Studio, `PUT "
    + '/api/v1/meta/object/NAME`, a package publish, the MCP authoring door).',
  replacement:
    "Choose by who should read the records. ownership: 'user' keeps the object private to each record's owner and the "
    + "people the record is shared with. sharingModel: 'public_read' or 'public_read_write', with ownership: 'org', "
    + "opens the records to every member who holds read on the object. 'controlled_by_parent' fits a detail whose "
    + 'access follows its master. The rule id is `security-private-no-readable-owner`. A door that parses the object '
    + 'first refuses the value itself instead: at a save or a publish, `422 INVALID_METADATA` at `ownership`.',
  reason:
    'A private object needs an owner the platform can read, and the unit that owns a record is not one. The value '
    + "ownership: 'business_unit' itself is retired too (`object-ownership-business-unit-retired`). There is no "
    + 'mechanical rewrite: a person as the owner and a wider sharing model are different intents.',
  acceptanceCriteria:
    '`os validate` reports no `security-private-no-readable-owner`, and publishing each object that declared the pair '
    + 'answers 200. A stored or installed object that still declares it keeps being loaded, the server names it in a '
    + 'warning at start, and its next publish is refused until its ownership changes.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects'] },
};
