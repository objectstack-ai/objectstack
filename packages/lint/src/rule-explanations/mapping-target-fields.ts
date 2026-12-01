// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Import mapping targets (`validate-mapping-target-fields.ts`) ───────────

export const MAPPING_TARGET_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'mapping-target-field-unknown',
  covers: 'what an import mapping target may name',
  paragraphs: [
    'An import mapping\'s `fieldMapping[].target` names the field of its `targetObject` a column ' +
      'is written into. The import endpoint refuses a mapping with a target it cannot write before ' +
      'any row, on the dry run and the commit alike (`INVALID_FIELD`), so the mapping imports ' +
      'nothing; this rule reports the same target when the mapping is written, so the author meets ' +
      'the refusal at `os validate` rather than at the first import. An error: no reading of the ' +
      'mapping behaves as written.',
    'One verdict, two doors: what a target may name is decided by `unknownImportMappingTargets` ' +
      '(`@objectstack/spec/data`), which the import endpoint calls too, so the two never disagree ' +
      'about a name. A target may name a field the object declares (fields an `objectExtensions` ' +
      'entry merges into it included, from this stack or a sibling package of the same artifact), a ' +
      'column the platform provisions on it (`id`, `owner_id`, `organization_id`, the audit ' +
      'family), or a declared PART of a compound field (`mailing_address.street`): the endpoint ' +
      'assembles the parts one row maps into the field\'s one value.',
    'Refused besides a name that is no field: a part the field\'s value does not declare, a dotted ' +
      'target on a field with no parts (a dotted target never traverses a reference: map the column ' +
      'to the reference field with transform `lookup`, which resolves the cell\'s display text to a ' +
      'record id), and a part of a field the same mapping also writes whole (one row carries one ' +
      'value for a field, so the two collide). Not judged: a mapping whose `targetObject` this ' +
      'stack does not define, an object with no readable field map, and fields plugin code injects ' +
      'at run time, which the import endpoint still judges.',
  ],
};
