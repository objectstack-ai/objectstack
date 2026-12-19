// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the metadata doors, not of any key (ADR-0168 D3.1, D5): the
// `sharingModel` an object extension of an app's paired `.custom` package
// carries moves only through the Setup door. No key is added, removed or
// re-shaped and no stored row changes shape, so no tombstone and no D2
// conversion. No relevance question: the refusal turns on the value the
// deployment's published row holds, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'object-extension-sharing-model-setup-door-only',
  surface:
    'The sharingModel of an object_extension row in an app\'s paired .custom package, written through the metadata '
    + 'save (draft or publish), the draft publish, a restore (rollback or revert) or the delete of the published '
    + 'row, and the pair install (POST /api/v1/marketplace/install-local) carrying such an extension',
  replacement:
    'Set an installed app object\'s default visibility in Setup → Access overview (PUT '
    + '/api/v1/security/object-default-visibility/:object), then save, publish, restore or install a body that '
    + 'carries the value the published row holds. To install a pair whose objects carry another value, set each '
    + 'object to that value in Setup first, then install again.',
  reason:
    'Only the Setup door confirms a wider value, records the change and reconciles the object\'s sharing rules '
    + '(ADR-0168 D3.1, M1); a save replaces the row whole, so a body that leaves the key out removes it and can '
    + 'widen the object as surely as a new value can.',
  acceptanceCriteria:
    'Such a save, publish, restore or delete answers 400 VALIDATION_ERROR with issues[0].path sharingModel and '
    + 'writes nothing; such an install answers 422 VALIDATION_ERROR naming every object whose value differs, before '
    + 'any write. A body carrying the published value unchanged saves as before, and the Setup door moves the value.',
};
