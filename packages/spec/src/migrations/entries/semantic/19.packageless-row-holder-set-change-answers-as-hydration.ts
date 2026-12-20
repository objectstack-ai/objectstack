// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the reads that name no package, not of any key
// (#40496): when the packages holding a name change after the boot hydration
// (an install, an enable, a disable or an uninstall), a package-less stored
// row of the name is laid in the registry, or taken out of it, inside that
// verb, as the next hydration lays it, instead of after the next hydration.
// For a doc (ADR-0131 D6, ADR-0150 D3 and D4) the disable is newly announced
// by the registry, and the reverse transitions now put the row back; the
// sealed sibling types (app, page, dataset, book, mapping) gain the same heal.
// The doc entry doc-bare-read-environment-entry-first, first shipped in
// 19.0.0, covers the transitions that 19.0.0 already healed; this entry is
// the later move, so a project upgrading from 19.0.x is told of it. No key is
// added, removed or re-shaped and no stored row changes shape, so no
// tombstone and no D2 conversion. No relevance question: the move turns on
// which installed packages hold a name and which are disabled, which no
// question over one stack can name.
export const entry: SemanticMigration = {
  id: 'packageless-row-holder-set-change-answers-as-hydration',
  surface:
    'The reads that name no package (GET /api/v1/meta/TYPE/NAME, the in-process item read, and the registry\'s '
    + 'getItem and resolveItem) of a doc, app, page, dataset, book or mapping name of which the environment has a '
    + 'package-less sys_metadata row, right after a package holding or shipping the name is installed, enabled, '
    + 'disabled or uninstalled, with no restart between',
  replacement:
    'Nothing to change in a project: each read now answers right after the change what it answered after a '
    + 'restart. A doc beside one of two holders disabled: the registry\'s getItem and resolveItem answer the remaining '
    + 'holder\'s doc, where they answered the row. A doc whose row was declined beside its one holder: with a second '
    + 'holder installed or enabled, every read naming no package answers the environment\'s row, where the doors '
    + 'answered 409 RESOURCE_CONFLICT; with the holder uninstalled, getItem and resolveItem answer the row, where they '
    + 'answered nothing; with the holder disabled, getItem and resolveItem answer the row as the environment\'s own '
    + 'entry, where they answered the disabled holder\'s doc. An app, page, dataset, book or mapping row hydrated while '
    + 'no package shipped its name: once a package that ships it is installed, every read naming no package answers '
    + 'that package\'s item, where it answered the row\'s body under the package\'s envelope; once that package is '
    + 'uninstalled, getItem answers the row again, where it answered nothing. To read one package\'s item, name the '
    + 'package (?package=PACKAGE), as before.',
  reason:
    'The hydration judges a package-less row against the packages that hold its name when it runs, and the registry '
    + 'kept that judgment until the next hydration, so the same name answered differently before and after a '
    + 'restart, and the registry and the doors could disagree. The judgment is now made again inside every registry '
    + 'verb that changes the holders, by the same rule the hydration asks (ADR-0131 D6, ADR-0150 D3: a disabled '
    + 'package holds no name; ADR-0150 D4).',
  acceptanceCriteria:
    'For each such name and each install, enable, disable or uninstall of a package holding or shipping it: right '
    + 'after the verb, GET /api/v1/meta/TYPE/NAME naming no package on both transports, the in-process item read and '
    + 'the registry\'s getItem and resolveItem answer what they answer after the boot hydration is run again, and the '
    + 'stored row stays at rest, unchanged. Beside a sole holder that is disabled the read doors still withhold the '
    + 'row with that holder (404, the withheld envelope in process), as after a restart.',
};
