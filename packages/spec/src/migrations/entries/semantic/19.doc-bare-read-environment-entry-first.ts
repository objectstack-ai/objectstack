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
// which no question over one stack can name. The plain read serves the
// environment's entry under the environment's own envelope (#38659): it once
// wore the first registered holder's, a deviation this entry's acceptance
// carried until that fix.
//
// Narrowed before 19.0.0 is stable (#38952, ruling 7380913307, ADR-0131 D6,
// ADR-0150 D4): beside exactly ONE enabled holder a package-less STORED row of
// the name is that holder's unserved leftover, never the environment's entry.
// The boot hydration does not register it, in either order the row and the
// package reach the registry, so every read naming no package answers the
// holder's doc, the row stays at rest, and the boot report names it. The
// environment's entry beside one holder is now only a doc registered with no
// package and no stored row; beside two or more holders both forms still are.
//
// And when the holder set changes after the hydration (#40387, ruling
// 7520215027): a late install or enable of the one holder, or the uninstall of
// one of two, takes the hydrated row's entry down inside that verb, so the
// plain read on both transports, the in-process item read and the registry's
// getItem and resolveItem answer the holder's doc at once, not after the next
// hydration. The running server's metadata service (its in-process
// get('doc', NAME)) is not kept in step with a package installed, enabled or
// uninstalled while the server runs (#40488), and no boot report runs between,
// so neither is claimed for these transitions. While
// every holder of the name is disabled, the hydrated row is the environment's
// own entry in the registry, no longer stamped as the disabled holder's doc.
// The transitions 19.0.0 left to the next hydration (a disable, and the
// reverse transitions that put a declined row back) are healed since by the
// later entry packageless-row-holder-set-change-answers-as-hydration (#40496).
export const entry: SemanticMigration = {
  id: 'doc-bare-read-environment-entry-first',
  surface:
    'The read of a doc that names no package (GET /api/v1/meta/doc/NAME, GET /api/v1/meta/doc/NAME/layers, '
    + 'GET /api/v1/meta/doc/NAME/published, and the in-process item read and layered read with no packageId) for a '
    + 'name one or more enabled packages hold while the environment has its own package-less doc of the same name '
    + '(a doc registered with no package; and, beside two or more enabled holders only, a package-less '
    + 'sys_metadata row once it is hydrated or saved into the registry\'s bare slot; a row only the store holds is '
    + 'no such entry, and beside exactly one enabled holder a package-less stored row is that holder\'s unserved '
    + 'leftover, not the environment\'s entry); and the in-process layered read with no packageId of a doc two or '
    + 'more enabled packages hold with no such entry',
  replacement:
    'To read the package\'s doc, name the package: GET /api/v1/meta/doc/NAME?package=PACKAGE (and the in-process '
    + 'reads with packageId) serve that package\'s own doc, beside the environment\'s entry or not. To read the '
    + 'environment\'s entry, name no package. To keep the wording of a package-less stored row beside one enabled '
    + 'holder, which no read naming no package serves as the doc (the layered read still lists it as its stored '
    + 'overlay layer), save it as a declared override in the holder\'s paired customization package. '
    + 'An in-process layered read that names no package of a doc two or more '
    + 'enabled packages hold now rejects with 409 RESOURCE_CONFLICT naming each holder in refusal.candidates, as the '
    + 'item read and every HTTP door already did; name the package there too.',
  reason:
    'The environment\'s own item answers first whatever number of packages hold the same name, and reads and writes '
    + 'give the same answer (ruling 6942962369). Beside one holder the doors that name no package served the '
    + 'holder\'s doc while the registry and the metadata facade served the environment\'s entry, so the same name '
    + 'answered two different docs depending on which reader asked; beside two or more holders the doors already '
    + 'served the entry. The in-process layered read swallowed the refusal the item read gives two holders and served '
    + 'the holder registered last, so its answer followed registration order. Narrowed for a stored row beside one '
    + 'holder (ruling 7380913307): a managed package\'s doc is sealed (ADR-0131 D6) and a package-less row bearing '
    + 'a package-held name is that holder\'s customization, never a second item (ADR-0150 D4), so such a row is '
    + 'the holder\'s unserved leftover, as it is for a page, app, dataset, book or mapping, and the holder\'s doc '
    + 'answers whichever of the row and the package reached the registry first. There is no mechanical rewrite: '
    + 'which doc a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every doc name the environment has a package-less entry of (a doc registered with no package beside one or '
    + 'more enabled holders, or a package-less stored row beside two or more): every read that names no package '
    + 'answers the environment\'s entry, and GET /api/v1/meta/doc/NAME?package=PACKAGE answers that package\'s doc. '
    + 'For every doc name exactly one enabled package holds and a package-less sys_metadata row also bears: in both '
    + 'hydration orders every read that names no package (the HTTP doors and the registry read) '
    + 'answers the holder\'s doc under the holder\'s envelope, the row is not registered and stays at rest, and '
    + 'the boot report names it. Right after a late install or enable of that holder, or the uninstall of a second '
    + 'holder, with no hydration between: GET /api/v1/meta/doc/NAME naming no package on both transports, the '
    + 'in-process item read and the registry\'s getItem and resolveItem answer the holder\'s doc under the holder\'s '
    + 'envelope and the row stays at rest; for these transitions neither the read of the running server\'s '
    + 'metadata service (its in-process get(\'doc\', NAME)) nor a boot report is claimed, because that service is not '
    + 'kept in step with a package installed, enabled or uninstalled while the server runs. '
    + 'For every doc name two or more enabled packages hold with no such entry: every '
    + 'read that names no package, the in-process layered read included, answers 409 RESOURCE_CONFLICT naming each '
    + 'holder, and each read naming a holder answers its own doc. The plain read naming no package serves the environment\'s '
    + 'entry under the environment\'s own envelope (no `_packageId`, the entry\'s own `_provenance`), never a holder\'s.',
};
