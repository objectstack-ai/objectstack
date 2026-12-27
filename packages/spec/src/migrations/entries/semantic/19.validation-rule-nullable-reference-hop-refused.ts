// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the refusal of a validation rule that reads
// THROUGH a nullable reference with no guard the engine honours, the sequel of
// the null-guard refusal over injected columns at the same site
// (`validation-rule-required-when-injected-column-null-guard`). Notice only:
// no key is removed and no D2 conversion exists, because whether an empty
// reference should skip the rule or be refused is the author's call.
export const entry: SemanticMigration = {
  id: 'validation-rule-nullable-reference-hop-refused',
  surface:
    'data.Object validations[] (a rule\'s condition and a conditional rule\'s when, nested conditional branches '
    + 'included, on an object or an objectExtensions entry): a read through a reference the object does not declare '
    + 'required (record.parent.name, record.owner_id.name), whichever operator reads it, with no enclosing conditional '
    + 'whose when proves the reference set on that branch. Refused as expression-invalid by os validate / lint / '
    + 'compile / build, by the runtime publish gate on an object write and on an object_extension write, and by the '
    + 'MCP validate_expression tool at a validation site. Covers the injected references a write can leave empty '
    + '(owner_id, created_by, updated_by, organization_id). A field rule (requiredWhen and its siblings) is not '
    + 'affected: a read through a reference there is already refused',
  replacement:
    'Make the rule the then of a conditional rule whose when is record.parent != null (the rule is skipped while '
    + 'parent is empty), or, for a reference the object declares itself, make it required: true (an empty one is '
    + 'refused at the field). A reference the platform injects (owner_id, created_by, updated_by, organization_id) '
    + 'takes only the conditional. For a blocking rule, required: true keeps today\'s refusal of an empty reference, '
    + 'while the conditional starts accepting that write with the rule skipped; for an advisory rule (severity warning '
    + 'or info) the conditional keeps today\'s behaviour, while required: true starts refusing that write. required: '
    + 'true is judged at the field, not by the rule, so it also refuses an insert that leaves the reference empty, or '
    + 'an update that clears it, where the rule does not run (another event, a branch its when does not pick, an '
    + 'inactive rule). A test inside the same predicate is no guard.',
  reason:
    'Both doors accepted the rule, and every write that left the reference empty was then refused at run time: the '
    + 'engine resolves each one-hop read before it evaluates the predicate, so with the reference empty there is no '
    + 'related record to read and the write is refused ("no single related record") whichever operator reads it, '
    + 'equality included (an advisory rule is skipped instead). record.parent != null && record.parent.name ... reads '
    + 'the reference both as a value and through the relationship, which is refused on every write. Stored metadata '
    + 'is not rewritten or refused at boot. The next publish of an object carrying such a rule is refused with the '
    + 'fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error saying a validation rule has no related record to read through '
    + 'a reference; a publish of every object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
