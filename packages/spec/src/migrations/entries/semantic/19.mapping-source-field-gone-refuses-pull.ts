// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A pull judges the source fields its mapping reads before it writes, and one
// the source does not have refuses the whole pull. A semantic entry and not a
// conversion: whether the field was renamed, dropped for good, or written as a
// path into the record is the author's knowledge, and the source's shape is
// not in the stack.
export const entry: SemanticMigration = {
  id: 'mapping-source-field-gone-refuses-pull',
  surface:
    'A `mapping` a job pulls (it has a `connectorSource` or a `datasourceSource`) whose `fieldMapping[].source` '
    + 'names a field the source does not have: a column its remote table lacks, a field the read operation\'s '
    + 'OpenAPI document does not declare on the record, or, for a `rest` connector, a field no record of a full '
    + 'pull carries. A dotted name such as `owner.name` is one of these: a source name is one key of the record, '
    + 'never a path into it. Also a `deletedField` that names a column the remote table lacks, or a '
    + 'field the OpenAPI document does not declare.',
  replacement:
    'Name a field the source has in `fieldMapping[].source` (for a `datasourceSource`, map the remote column in '
    + '`external.columnMap` of the source object), or remove the entry. Where the source still sends a field its '
    + 'OpenAPI document leaves out, declare it in the document. Where a `rest` source leaves an empty field out of '
    + 'every record, have it send `null`. For a `deletedField`, restore the field, name another one, or declare '
    + '`deletePolicy: \'ignore\'`.',
  reason:
    'Such a pull ended `completed` with every row counted as written, and every copied row kept the old value of '
    + 'the field (or none). It now fails before its first write with INTEGRATION_ERROR (502) and the reason '
    + '`source_column_missing`, naming the field, and stores no read position (ADR-0153 D6). A scheduled pull has '
    + 'no fault edge, so every run fails until the mapping or the source is fixed. A gone `deletedField` read as '
    + '"not deleted" on every row, so the pull cleared the delete marks of the rows it read. An incremental pull of a '
    + 'source that declares no response shape is not judged: its run record says `drift: unjudged`.',
  acceptanceCriteria:
    'One full pull of every sourced mapping completes, and its `sys_sync_run` row reads `drift: judged`. '
    + 'Two other values are no fault of the mapping: `unjudged, no rows read` for a source that is empty, and '
    + '`unjudged, columns not readable` where the columns of the remote table cannot be listed. A pull '
    + 'of a mapping that names a field the source lacks ends `failed` with `failure_reason: '
    + 'source_column_missing`, and no row of the target changes.',
  relevantWhen: { kind: 'stack-declares', keys: ['mappings'] },
};
