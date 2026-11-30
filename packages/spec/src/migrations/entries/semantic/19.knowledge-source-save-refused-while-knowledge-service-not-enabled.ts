// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the save refusal for a `knowledge_source` while
// the knowledge service the runtime composed is not enabled at this boot
// (ADR-0161 K8, the dated note on item 12: an author's save, points 1 and 4).
// Notice only: the schema is unchanged, no key is removed and no D2 conversion
// exists, because the fix is the deployment's configuration, never the item.
export const entry: SemanticMigration = {
  id: 'knowledge-source-save-refused-while-knowledge-service-not-enabled',
  surface:
    'A `knowledge_source` saved by an author (Studio and REST `PUT /meta/knowledge_source/:name`, the runtime '
    + 'dispatcher\'s `/meta` save, the MCP `save_metadata_draft` tool, and `POST /packages/:id/move-in` of a '
    + 'package-less source) on a self-hosted deployment whose knowledge service the runtime mounts and which, at '
    + 'boot, has no embedder or no deployment knowledge store mounted; and the save on a deployment that runs no '
    + 'knowledge service, whose remedy now also saves an embedder provider',
  replacement:
    'Save an embedder provider on the AI settings page (or register an `embedder` service from a plugin) and, where '
    + 'the boot log says the deployment\'s knowledge store is not mounted, mount it; restart the server, then save '
    + 'the source. Where no knowledge service runs: add `requires: [\'knowledge\']` to the stack, restart, save an '
    + 'embedder provider, restart again, then save the source',
  reason:
    'Such a save used to be accepted while every source was held: kept, listed, and never built, synced or '
    + 'searched, so the author saw a saved source that nothing served. It is now refused at the save, 503 '
    + 'SERVICE_UNAVAILABLE, naming the half that is missing (the embedder, the deployment\'s store, or both) and the '
    + 'fix; nothing is written. The engine\'s own writes (a package install, a seed, a migration) are not refused, '
    + 'so a shipped source still installs and is held; a package duplicate is not refused for it; a knowledge '
    + 'service a host mounts itself is unchanged; stored items are not rewritten or refused at boot.',
  acceptanceCriteria:
    'On a deployment that should serve knowledge sources, the boot logs no line saying the knowledge service is not '
    + 'enabled, and an author\'s source save is accepted as before. On a deployment that should not, no author saves '
    + 'a knowledge_source; one a package brings installs and is held.',
};
