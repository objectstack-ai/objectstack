// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the metadata doors, not of any key (ADR-0168 D3.3): a
// `permission_extension` row of an app's paired `.custom` package (the
// adjustment of the app's permission set) changes only through the Setup
// door. No key is added, removed or re-shaped and no stored row changes
// shape, so no tombstone and no D2 conversion. No relevance question: the
// refusal turns on the row the deployment's published row holds, which no
// question over one stack can name.
export const entry: SemanticMigration = {
  id: 'permission-extension-setup-door-only',
  surface:
    'A permission_extension row (the adjustment of an app\'s permission set) written through the metadata save '
    + '(draft or publish), the draft publish (item and package), a restore (rollback or revert), the delete of the '
    + 'published row or the revert of a package commit that created it, and the pair install '
    + '(POST /api/v1/marketplace/install-local) carrying permissionExtensions',
  replacement:
    'Adjust an app\'s permission set in Setup → Permission sets (PUT '
    + '/api/v1/security/permission-sets/:name/adjustment). To install a pair that carries permissionExtensions, '
    + 'install it without them, then make the same adjustments in Setup.',
  reason:
    'Only the Setup door refuses what the set\'s audience may not hold, asks to confirm a widening and records the '
    + 'change (ADR-0168 D3.3); a generic save replaced the row whole and could widen the set with no confirmation.',
  acceptanceCriteria:
    'Such a save, draft, publish, restore or delete answers 400 VALIDATION_ERROR and writes nothing; a package publish '
    + 'or commit revert lists the row in failed[] with the same sentence; such an install answers 422 '
    + 'VALIDATION_ERROR before any write. A body equal to the published row saves as before, a pending draft can '
    + 'still be discarded, and the Setup door adjusts the set.',
};
