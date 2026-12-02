// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the held state of a knowledge service the runtime
// composes (ADR-0161 K8, the dated note on item 12): mounted is not enabled.
// Notice only: the schema is unchanged, no key is removed and no D2 conversion
// exists, because the fix is the deployment's configuration, never the item.
export const entry: SemanticMigration = {
  id: 'knowledge-service-held-without-embedder-or-store',
  surface:
    'A self-hosted deployment whose knowledge service the runtime mounts (the stack declares '
    + '`requires: [\'knowledge\']` or ships a `knowledgeSources` entry, served by `os serve`, `os dev` or '
    + '`@objectstack/verify`) and which, at boot, has no embedder (none registered by a plugin, and the saved '
    + '`ai.embedder_*` settings build none) or no deployment knowledge store mounted',
  replacement:
    'Save an embedder provider on the AI settings page (or register an `embedder` service from a plugin) and, '
    + 'where the boot log says the deployment\'s knowledge store is not mounted, mount it; then restart the server. '
    + 'An application whose own store embeds without the kernel\'s embedder mounts `KnowledgeServicePlugin` itself '
    + 'in `plugins[]`',
  reason:
    'Such a deployment used to start its boot build, its record sync and its reconcile job, list '
    + '`search_knowledge` on MCP, and answer every build and search with an error from a stand-in embedder; a '
    + 'source on a store the application registered was built and searched with no embedder saved. The service '
    + 'is now enabled by configuration, read once at boot: without both halves every source is held, whichever '
    + 'store it names. The sources are loaded and listed to administrators; none is built, synced, reconciled or '
    + 'searched; no lifecycle reap guard is registered and no store is called, so a retention sweep deletes rows '
    + 'on time; neither MCP transport lists `search_knowledge`; a direct search answers 503 SERVICE_UNAVAILABLE '
    + 'naming what is missing, never an empty answer. The boot says it once, at info when only a shipped source '
    + 'mounted the service and nothing was saved, at warn otherwise, and never refuses to start. A knowledge '
    + 'service a host mounts itself is unchanged.',
  acceptanceCriteria:
    'On a deployment that should search its knowledge sources, the boot logs no line saying the knowledge service '
    + 'is not enabled, `search_knowledge` is listed on MCP, and a search answers hits. On a deployment that should '
    + 'not, the boot logs that line once and the sources are listed and held.',
  relevantWhen: { kind: 'stack-declares', keys: ['knowledgeSources', 'requires'] },
};
