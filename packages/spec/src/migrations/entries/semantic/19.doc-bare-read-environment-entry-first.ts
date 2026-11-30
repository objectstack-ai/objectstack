// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the doc reads that name no package, not of any key:
// ruling 6942962369 (#34452) has the environment's own package-less doc entry
// answer first whatever number of enabled packages hold the same name, and
// the reads agree with the registry's own read of the name. Beside ONE holder
// the doors served that holder's doc, while the registry and the facade read
// served the environment's entry; beside two or more they already served the
// entry. And with no such entry the in-process layered read of a doc two or
// more enabled packages hold (#34190) refuses as the plain read does, where it
// served the holder registered last. No key is added, removed or re-shaped
// and no stored row changes shape, so no tombstone and no D2 conversion. No
// relevance question: the move turns on which installed packages hold a name,
// which no question over one stack can name. The known envelope deviation the
// acceptance names is carried by #38659 (the printed guidance names no tracker).
export const entry: SemanticMigration = {
  id: 'doc-bare-read-environment-entry-first',
  surface:
    'The read of a doc that names no package (GET /api/v1/meta/doc/NAME, GET /api/v1/meta/doc/NAME/layers, '
    + 'GET /api/v1/meta/doc/NAME/published, and the in-process item read and layered read with no packageId) for a '
    + 'name one enabled package holds while the environment stores its own package-less doc of the same name '
    + '(a doc registered with no package, or a package-less sys_metadata row once it is hydrated or saved into '
    + 'the registry\'s bare slot; a row only the store holds is no such entry); and the in-process layered read '
    + 'with no packageId of a doc two or more enabled packages hold with no such entry',
  replacement:
    'To read the package\'s doc, name the package: GET /api/v1/meta/doc/NAME?package=PACKAGE (and the in-process '
    + 'reads with packageId) serve that package\'s own doc, beside the environment\'s entry or not. To read the '
    + 'environment\'s entry, name no package. An in-process layered read that names no package of a doc two or more '
    + 'enabled packages hold now rejects with 409 RESOURCE_CONFLICT naming each holder in refusal.candidates, as the '
    + 'item read and every HTTP door already did; name the package there too.',
  reason:
    'The environment\'s own item answers first whatever number of packages hold the same name, and reads and writes '
    + 'give the same answer (ruling 6942962369). Beside one holder the doors that name no package served the '
    + 'holder\'s doc while the registry and the metadata facade served the environment\'s entry, so the same name '
    + 'answered two different docs depending on which reader asked; beside two or more holders the doors already '
    + 'served the entry. The in-process layered read swallowed the refusal the item read gives two holders and served '
    + 'the holder registered last, so its answer followed registration order. There is no mechanical rewrite: which '
    + 'doc a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every doc name the environment stores a package-less entry of and one or more enabled packages hold: every '
    + 'read that names no package answers the environment\'s entry, and GET /api/v1/meta/doc/NAME?package=PACKAGE '
    + 'answers that package\'s doc. For every doc name two or more enabled packages hold with no such entry: every '
    + 'read that names no package, the in-process layered read included, answers 409 RESOURCE_CONFLICT naming each '
    + 'holder, and each read naming a holder answers its own doc. Known deviation, carried by a follow-up card: the plain read '
    + 'naming no package serves the environment\'s entry under a holder\'s envelope (`_packageId` that holder, '
    + '`_provenance` `package`), as it already did beside two or more holders; the content served is the entry\'s.',
};
