// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the bare publish save, not of any key: ADR-0150 D3/D5
// (#34346) has the writes that name no package give the answer the bare read
// gives. Two enabled packages ship the name and its stored rows are bound to a
// disabled package and to one of the shippers: the bare read refuses naming
// the two shippers, while the bare publish save wrote the one enabled
// binding's row and the bare draft save and delete refused naming that
// binding and the disabled package. No key is added, removed or re-shaped and
// no stored row changes shape, so no tombstone and no D2 conversion. No
// relevance question: the move turns on which installed packages are
// disabled, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'bare-write-beside-disabled-row-refused-naming-shippers',
  surface:
    'The save that names no package (PUT /api/v1/meta/TYPE/NAME, as a publish save and as a draft save, and the '
    + 'in-process save with no packageId) and the delete that names no package (DELETE /api/v1/meta/TYPE/NAME and the '
    + 'in-process delete with no packageId) of a name two or more enabled packages ship while its stored rows are '
    + 'bound to a disabled package and to one of the shippers, and no package-less row of the name is stored',
  replacement:
    'Name the package: PUT or DELETE /api/v1/meta/TYPE/NAME?package=PACKAGE (and the in-process save and delete with '
    + 'packageId) writes or removes that enabled package\'s row, as before. The write that names no package answers '
    + '409 RESOURCE_CONFLICT naming the enabled shippers, as the bare read does, and writes or removes nothing.',
  reason:
    'A disabled package holds no name (ADR-0150 D3), and reads and writes give the same answer (ruling 6942962369). '
    + 'The bare read of such a name refused naming the enabled shippers, while the bare publish save wrote the one '
    + 'enabled binding\'s row as if it were the only holder, and the bare draft save and delete refused naming that '
    + 'binding and the disabled package, one shipper short and one disabled package over. There is no mechanical '
    + 'rewrite: which package\'s row a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such name while its disabled holder stays disabled: the bare publish save, the bare draft save and the '
    + 'bare delete each answer 409 RESOURCE_CONFLICT naming the enabled shippers and never the disabled package, and '
    + 'every stored row stays byte-unchanged; the same writes naming an enabled shipper save or remove its own row and '
    + 'leave the disabled package\'s row byte-unchanged.',
};
