// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #40601 — a package author's package may no longer declare a marker of the
// platform's own packages: a namespace ManifestSchema.namespace reserves
// (base, system, sys), scope 'system', or an id under com.objectstack.. The
// install and publish doors refuse it; nothing is removed from the schema, so
// there is no tombstone. Not converted: the namespace, scope and id a package
// takes instead are its author's identity choices. No relevance question: the
// surface is the stack's manifest, which SemanticRelevanceKey leaves out.
export const entry: SemanticMigration = {
  id: 'package-platform-reserved-markers-refused',
  surface:
    'manifest.namespace set to a platform-reserved namespace (base, system or sys), manifest.scope set to '
    + '\'system\', or manifest.id starting with \'com.objectstack.\' (com.objectstack.helpdesk), on a package that is '
    + 'installed through POST /api/v1/packages or the local marketplace install (a bundled packages[].manifest '
    + 'included), or published through POST /api/v1/packages/publish or os package publish. Not the shape: the paired customization package of a '
    + 'platform base (com.objectstack.workbench.custom, ADR-0146 D3), whose id the ensure door derives from the base',
  replacement:
    'Give the package a namespace, scope and id of its own: scope: \'project\', an id under your own reverse '
    + 'domain (com.acme.helpdesk), a namespace that is not base, system or sys; rebuild it, then install or '
    + 'publish it again',
  reason:
    'These three values mark a package as the platform\'s own. The platform\'s packages load with the runtime and '
    + 'never arrive through an install or publish door, but those doors accepted an author\'s package carrying one, '
    + 'and readers then took it for the platform\'s (the kernel\'s permission-set holders, actions kept in scope in '
    + 'every app). The doors now refuse it with 400 INVALID_REQUEST naming each marker in details.markers, and '
    + 'install or publish nothing. A package installed before keeps loading; os doctor reports it under Installed '
    + 'packages. No conversion is registered: which namespace and id a package takes is its author\'s choice. '
    + 'ADR-0087.',
  acceptanceCriteria:
    'os doctor reports no Installed packages row naming a platform-reserved marker, and installing or publishing '
    + 'the package answers no 400 INVALID_REQUEST naming details.marker.',
};
