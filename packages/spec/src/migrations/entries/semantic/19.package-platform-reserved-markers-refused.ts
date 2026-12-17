// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #40601 — a package author's package may no longer declare a marker of the
// platform's own packages: a namespace ManifestSchema.namespace reserves
// (base, system, sys), scope 'system', or an id under com.objectstack.. The
// install, duplicate and publish doors refuse it; nothing is removed from the schema, so
// there is no tombstone. Not converted: the namespace, scope and id a package
// takes instead are its author's identity choices. No relevance question: the
// surface is the stack's manifest, which SemanticRelevanceKey leaves out.
export const entry: SemanticMigration = {
  id: 'package-platform-reserved-markers-refused',
  surface:
    'manifest.namespace a platform-reserved namespace (base, system or sys; judged on the namespace the package '
    + 'ends up holding), manifest.scope set to \'system\', or manifest.id starting with \'com.objectstack.\' '
    + '(com.objectstack.helpdesk), on a package that is '
    + 'installed through POST /api/v1/packages, copied through POST /api/v1/packages/:id/duplicate (its '
    + 'targetPackageId and targetNamespace) or the unmanaged import (its targetPackageId), installed through the '
    + 'local marketplace install (a bundled packages[].manifest included), or published through POST '
    + '/api/v1/packages/publish, os package publish or os plugin publish. Not the shape: the paired customization package of an installed platform '
    + 'base that is not a kernel package (com.objectstack.workbench.custom, ADR-0146 D3), whose id the ensure door '
    + 'derives from the base; the install doors exempt it, the publish doors do not. ADR-0146 D3 also fixes '
    + 'com.objectstack.organization-customization, the organization customization package, which its own ensure '
    + 'door (POST /api/v1/packages/ensure-organization-customization) creates: POST /api/v1/packages, the '
    + 'sys_packages boot hydration and the local marketplace install (its export, written as items into that '
    + 'package) admit it with namespace org_customization, every other door refuses it',
  replacement:
    'Give the package a namespace, scope and id of its own: scope: \'project\', an id under your own reverse '
    + 'domain (com.acme.helpdesk), a namespace that is not base, system or sys; rebuild it, then install or '
    + 'publish it again',
  reason:
    'These three values mark a package as the platform\'s own. The platform\'s packages load with the runtime and '
    + 'never arrive through an install or publish door, but those doors accepted an author\'s package carrying one, '
    + 'and readers then took it for the platform\'s (the kernel\'s permission-set holders, actions kept in scope in '
    + 'every app). The doors now refuse it, naming each marker, and install or publish nothing: POST '
    + '/api/v1/packages and POST /api/v1/packages/publish answer 400 INVALID_REQUEST with the markers in '
    + 'details.markers (a scope \'system\' manifest is refused at POST /api/v1/packages by its install schema, '
    + '400 VALIDATION_ERROR, before this check); POST /api/v1/packages/:id/duplicate answers 400 INVALID_REQUEST '
    + 'naming the marker in its message; the unmanaged import is refused by the same install primitive; the '
    + 'local marketplace install answers 400 INVALID_REQUEST, or 502 when the marketplace\'s own snapshot carries '
    + 'the marker; os package publish and os plugin publish print the '
    + 'message and exit 1. A package installed before keeps loading; os doctor reports it under Installed '
    + 'packages and the boot logs a warning for its sys_packages row. No conversion is registered: which '
    + 'namespace and id a package takes is its author\'s choice. ADR-0087.',
  acceptanceCriteria:
    'os doctor reports no Installed packages row naming a platform-reserved marker, the boot logs no '
    + 'platform-reserved marker warning for the package, and the package installs and publishes: no door refuses '
    + 'its namespace, scope or id.',
};
