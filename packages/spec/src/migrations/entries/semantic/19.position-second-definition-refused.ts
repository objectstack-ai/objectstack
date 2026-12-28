// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the metadata door, not of any key: a position's name has one
// definition per environment (ADR-0150 D7). No D2 conversion: which definition
// keeps the name is the authors' call. No `relevantWhen`: the holders are the
// packages and stored items of a deployment, which no question over one stack
// can prove absent.
export const entry: SemanticMigration = {
  id: 'position-second-definition-refused',
  surface:
    'a position saved, published or restored through the metadata door (a live or draft save, a per-item or package '
    + 'publish, a version rollback, a commit revert) under a name another package or the environment defines, and a '
    + 'package duplicate whose copy would keep a position\'s name',
  replacement:
    'Give the arriving position a name of its own (prefix it with your package\'s namespace) and assign that one. To '
    + 'change which permission sets a position an installed app ships grants, adjust it in Setup '
    + '(position_extension, ADR-0168). To move a definition, delete it where it is stored, then save it where it '
    + 'belongs. Before duplicating a package, give each of its positions the package\'s namespace prefix.',
  reason:
    'An assignment carries a position\'s name alone, so a name has one definition per environment (ADR-0150 D7). A '
    + 'database that stores two definitions of one name has one of them in force, and the security plugin\'s catalog '
    + 'reference report names it at every boot, with every holder and the permission sets each one grants, until one is '
    + 'left. No order between boots is promised: leave one definition rather than rely on it. '
    + 'Not convertible: which definition keeps the name is the authors\' call. ADR-0087.',
  acceptanceCriteria:
    'No boot lists a position name with more than one definition. A save, publish or restore of a position under a '
    + 'name another holder defines answers 422 NAMESPACE_CONFLICT naming that holder, with nothing written; a package '
    + 'publish and a commit revert list it in failed[] with that code; a package duplicate lists in failed[] each '
    + 'position it cannot rename and copies the rest. A position an installed app ships in '
    + 'code keeps its 403 at the save and the publish; a restore of one answers that 403 or the 422. The holder edits its '
    + 'own position as before.',
};
