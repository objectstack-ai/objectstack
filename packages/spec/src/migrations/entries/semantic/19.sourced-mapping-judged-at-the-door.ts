// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0153 D1–D4 (#32062). A mapping that names a source is judged by one
// function at the build and at the metadata door, with four new rules. A
// structured TODO, not a D2 conversion: which field carries the source's key,
// which query parameter each value goes to, how many digits a key has and
// where a copy should live are facts no artifact records.
export const entry: SemanticMigration = {
  id: 'sourced-mapping-judged-at-the-door',
  surface:
    'data.Mapping with a connectorSource or a datasourceSource. (1) New at defineStack, os validate, os build and '
    + 'the metadata door: an upsertKey neither a fieldMapping entry nor the pull itself writes; '
    + 'connectorSource.watermark.param and connectorSource.paging.param of one name; a datasourceSource.object that is the targetObject; a targetObject '
    + 'with an external binding (the pull refuses this one too, mapping_target_refused). (2) New at the metadata door '
    + 'only (save, publish, package publish, rollback, move-in), refused by the build already: a target that is not '
    + 'managedBy synced, a source object that is not federated, source_key_missing, source_key_not_exact, a watermark '
    + 'field no window can be halved on, watermark_not_exact, watermark_field_unmapped, a javascript transform, a '
    + 'fieldMapping target that is no field of the object, and, on a rollback, a mode that is not upsert or no upsertKey',
  replacement:
    'Copy the source key onto the field upsertKey names, or name the field it is copied onto; give the watermark and '
    + 'the page a query parameter each; pull into an object the platform stores, managedBy: \'synced\' with no '
    + 'external binding, separate from the source. An id or a watermark field of type number declares scale: 0 and a '
    + 'precision of 15 or fewer digits',
  reason:
    'Such a mapping was saved with a 200 and failed at the job\'s first run. An unwritten upsertKey refused every row; '
    + 'a source that is its own target grew on every run; a pull into an external object wrote another system\'s '
    + 'database, in a table that has no column to say which rows are copies (_sync_source, _sync_source_package). '
    + 'Two of the refusals take away a pull that may work today: source_key_not_exact and watermark_not_exact, on a '
    + 'number that declares no scale or precision while its values are small. A stored mapping is neither rewritten '
    + 'nor refused at boot, and a package built earlier still loads and installs: its next save, publish, rollback or '
    + 'move-in is judged. A pull into an external object stops at its next run.',
  acceptanceCriteria:
    'os validate passes over every stack that declares a mapping with a source. For the mappings stored at run time, '
    + 'save each one again as it is: a 200 is done, and a 422 names what to change. No sys_sync_run row reads '
    + 'failure_reason mapping_target_refused.',
  relevantWhen: { kind: 'stack-declares', keys: ['mappings'] },
};
