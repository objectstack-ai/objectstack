// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing (and, in one save order, a widening) of the bare item read, not
// of any key: ADR-0150 D3 (#34440) has the read that names no package judge a
// package-less row beside a disabled holder's row over the served holders,
// giving the answer it gives when the disabled holder is absent (#33210,
// entry two-row-holders-bare-read-refused): two or more enabled holders are
// refused naming exactly them, one is served. The answer followed save order
// there (the package-less row, one holder's row, or 404), and the layered
// read's refusal named the disabled package. The disabled holder may hold the
// name as a stored row, or in code alone beside two or more enabled packages'
// rows, where every bare door answered 404 (contract review S4 on #38640,
// measured). No key is added, removed or
// re-shaped and no stored row changes shape, so no tombstone and no D2
// conversion. No relevance question: the move turns on which installed
// packages are disabled, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'disabled-holder-package-less-row-bare-read-judged-as-absent',
  surface:
    'The read of a metadata item that names no package (GET /api/v1/meta/TYPE/NAME, '
    + 'GET /api/v1/meta/TYPE/NAME/layers, GET /api/v1/meta/TYPE/NAME/published, and the execution read of the same '
    + 'name) of a type the registry reads by package, for a name no enabled package ships in code, held as stored '
    + 'rows by one or more enabled packages and held by a disabled package while a package-less row of the name is '
    + 'stored: the disabled package holding it as a stored row, or in code alone beside the stored rows of two or '
    + 'more enabled packages',
  replacement:
    'Name the package: GET /api/v1/meta/TYPE/NAME?package=PACKAGE serves that enabled package\'s row. Beside two '
    + 'or more enabled holders the read that names no package answers 409 RESOURCE_CONFLICT (reason '
    + 'ambiguous-in-environment) naming exactly those holders in details.candidates, never the disabled package and '
    + 'never the package-less row; beside one it serves that holder\'s row, in every save order.',
  reason:
    'A disabled package holds no name (ADR-0150 D3), so a name it shares with enabled packages must read as it reads '
    + 'without it. Beside a package-less row the judgment left the read as it was: the plain read and the execution '
    + 'read served whichever row was stored first, GET /api/v1/meta/TYPE/NAME/published served the package-less row, '
    + 'GET /api/v1/meta/TYPE/NAME/layers refused naming the disabled package too, and one enabled holder saved after '
    + 'the disabled one and the package-less row answered 404; with the disabled package holding the name in code '
    + 'alone beside two or more enabled packages\' rows, every read that names no package answered 404. The read now judges that row as it does with no '
    + 'disabled holder: a package-less row is no holder and no tie-break. There is no mechanical rewrite: which '
    + 'package\'s row a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such name while its disabled holder stays disabled: with two or more enabled holders every read '
    + 'that names no package answers 409 RESOURCE_CONFLICT naming exactly the enabled holders in '
    + 'details.candidates, and each ?package=PACKAGE read of an enabled holder answers its own row; with one enabled '
    + 'holder every read that names no package answers that holder\'s row; GET /api/v1/meta/TYPE/NAME?package=ID of '
    + 'the disabled package answers 404, in every save order and after a restart.',
};
