// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the package and metadata doors, not of any key: ADR-0150 D3
// (maintainer ruling of 2026-12-11) keeps one holder for a permission-set name
// read with no package — a set every member receives by default, and a name
// grants carry with no package — as it already does for a name the platform
// requests by spelling. Every other permission set keeps ADR-0150 D9's one
// name per namespace. No key is added, removed or re-shaped and no stored row
// changes shape, so no tombstone and no D2 conversion. No relevance question:
// the move turns on which packages are installed and which grants are stored,
// which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'default-permission-set-second-holder-refused',
  surface:
    'A package install (POST /api/v1/marketplace/install-local, os package install, a package or permission set '
    + 'registered after the boot) or a permission-set save, publish or restore through the metadata door, where '
    + 'another package of another namespace already holds the set\'s name and that name is read with no package: '
    + 'a permission set declared isDefault: true (by either package), a set the everyone or guest anchor names, or '
    + 'a name sys_user_permission_set rows carry with an empty permission_set_package',
  replacement:
    'Give the arriving permission set a name of its own (prefix it with your package\'s namespace) and grant or '
    + 'suggest that name, or uninstall the package that holds the name first. Where only grants naming no package '
    + 'carry the name, bind each of them to the package meant after review (os migrate stored-references bind '
    + '--table sys_user_permission_set --id ID --package PACKAGE), then install or save again.',
  reason:
    'A permission set every member receives by default, and a name grants carry with no package, are read with no '
    + 'package, so their name keeps one holder (ADR-0150 D3), as a name the platform requests by spelling does. '
    + 'Two packages of two namespaces may still each hold an ordinary permission set of one name (ADR-0150 D9). A '
    + 'deployment where two installed or configured packages already hold such a name starts, and the security '
    + 'plugin\'s catalog reference report names the name and its holders at every start until one is renamed or '
    + 'uninstalled. A deployment where a configured package holds the name and the second holder is a set made in '
    + 'this system (in the environment, or in a package created there) does not start: the refusal names both '
    + 'holders. os migrate security-catalog-overlays lists such sets with no server running, and with --apply '
    + 'deletes them. Before --apply, compare each set made in this system with the package\'s set of the same name: '
    + 'after the deletion, what names the set with no package uses the package\'s set.',
  acceptanceCriteria:
    'Such an install answers 422 (NAMESPACE_CONFLICT from the registry; PLUGIN_REGISTER_FAILED at install-local) '
    + 'and such a save, publish or restore answers 422 NAMESPACE_CONFLICT, each naming the set\'s name, the package '
    + 'that holds it and, for grants naming no package, their row ids, with nothing registered, ledgered or stored. '
    + 'Two packages of two namespaces each holding an ordinary permission set of one name install and save as '
    + 'before.',
};
