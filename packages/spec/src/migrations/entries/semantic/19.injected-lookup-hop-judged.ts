// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the hop checks a read through an injected
// lookup now meets at the two sites that serve one hop, as a read through a
// declared lookup already did. Notice only: no key is removed and no D2
// conversion exists, because the repair depends on what the read means.
export const entry: SemanticMigration = {
  id: 'injected-lookup-hop-judged',
  surface:
    'data.Object validations[] (every predicate a rule carries, on an object or an objectExtensions entry) and a '
    + 'formula field\'s expression: a read through a reference the platform injects and the object does not declare '
    + '(owner_id, created_by, updated_by, organization_id, owning_business_unit_id), as record.owner_id.FIELD. '
    + 'Refused as expression-invalid by os validate / lint / compile / build and by the runtime publish gate on an '
    + 'object or object_extension write: a FIELD the target does not declare (where the target is in the stack or '
    + 'among the door\'s objects, as for a declared lookup), and the reference read both through the hop and as a '
    + 'plain value (record.owner_id != null && record.owner_id.name == \'x\') or more than one hop deep, whatever the '
    + 'target',
  replacement:
    'Read a field the target declares. To skip the rule while the reference is empty, make it the then of a '
    + 'conditional rule whose when is record.owner_id != null; a != null test inside the same expression is refused.',
  reason:
    'The engine plans the hop over the served schema, where the injected columns are lookups, so it serves a read '
    + 'through one as through a declared lookup; both doors judged the hop against the declared fields only and '
    + 'accepted it. A validation rule reading record.owner_id.nmae refused every write, whatever owner_id held; one '
    + 'reading the reference both ways refused every write; a formula reading an undeclared leaf read null on every '
    + 'row. Stored metadata is not rewritten or refused at boot. The next publish of an object carrying such a read '
    + 'is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error naming a read through an injected reference; a publish of every '
    + 'object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
