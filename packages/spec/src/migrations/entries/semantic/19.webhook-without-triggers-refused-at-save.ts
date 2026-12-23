// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The metadata doors' refusal of an active webhook with no trigger event
// (#43823): the `webhook/without-triggers` rule `os validate` already runs,
// now run on a live save and a publish. Notice only: no key is removed and no
// D2 conversion exists, because only the author knows which events were meant
// or whether the webhook was meant to be off. No `relevantWhen`: the webhooks
// concerned are the ones a deployment stores, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'webhook-without-triggers-refused-at-save',
  surface:
    'A live save (`PUT /api/v1/meta/webhook/:name`), a publish (per item and `POST /api/v1/packages/:id/publish-drafts`), '
    + 'a rollback, a package duplicate, a move into a package and an unmanaged package install (`installMode: '
    + '\'unmanaged\'`) of a `webhook` that is not switched off (`isActive: false`) and has no `triggers`, or an empty list',
  replacement:
    'Name at least one event, `triggers: [\'create\', \'update\']`, or switch the webhook off with `isActive: false`',
  reason:
    'Such a webhook saved and read as live, and the dispatcher dropped it at every refresh and said so only in the '
    + 'server log, so it never sent anything. `objectstack validate` already refused it in a package\'s source; the '
    + 'metadata doors now refuse it with the same `webhook/without-triggers` finding: `422 INVALID_METADATA` on a save, the '
    + 'publish of one item, a rollback and an unmanaged install (rolled back whole), the webhook in `failed[]` with '
    + 'nothing published on a package publish, `outcome: \'refused\'` with nothing moved on a '
    + 'move, and `success: false` with the webhook in `failed[]`, the rest copied, on a duplicate. A draft of one still '
    + 'saves, and the read of the draft itself names what its publish refuses. A stored webhook is not rewritten or '
    + 'refused at boot: it is still read, repaired, switched off and deleted, and saving or publishing over one that is '
    + 'live without a trigger succeeds with the finding as an advisory. A managed install of a package that ships one is '
    + 'unchanged.',
  acceptanceCriteria:
    '`GET /api/v1/meta/diagnostics?type=webhook` lists no `webhook/without-triggers` finding, and every pending webhook '
    + 'draft reads `_diagnostics.valid: true`.',
};
