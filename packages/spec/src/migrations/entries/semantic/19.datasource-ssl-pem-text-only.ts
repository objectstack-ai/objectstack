// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Notice only: no key is removed and no D2 conversion exists, because the
// content of the file a path names is not in the metadata. No `relevantWhen`:
// the datasources concerned include the ones Setup creates, which no project
// stack shows.
export const entry: SemanticMigration = {
  id: 'datasource-ssl-pem-text-only',
  surface:
    'datasource.ssl.ca, datasource.ssl.cert and datasource.ssl.key holding a file path, and the same keys of an '
    + 'object stored in datasource.config.ssl',
  replacement:
    'The content of the file, pasted as PEM text from its BEGIN line to its END line with the line breaks kept, '
    + 'or no key at all',
  reason:
    'The descriptions offered a file path, and nothing ever read the file. A path in `cert` or `key` failed the '
    + 'connection with an error that named no setting. A path in `ca` was ignored by the database client: with '
    + '`rejectUnauthorized: true` the server certificate could not be verified, and with `rejectUnauthorized: '
    + 'false` the connection opened as if no `ca` were set. A PostgreSQL, MySQL or SQL Server connection with TLS '
    + 'on is now refused while one of the three keys holds a text that is not PEM, and the message names the key. '
    + 'So a datasource with a path in `ca` and `rejectUnauthorized: false`, which connected before, stops '
    + 'connecting until the key is corrected or taken out. If it is declared in code and objects are bound to it, '
    + 'a `datasourceMapping` rule routes objects to it, it has `validation.onMismatch: \'fail\'`, or it is the primary '
    + 'one, the server stops starting (`OS_ALLOW_DRIVER_CONNECT_FAILURE=1` starts it without that datasource); one '
    + 'created in Setup fails alone, with a warning. Where a PostgreSQL `config.url` sets TLS itself (`?sslmode=`, '
    + '`?ssl=`, `?sslrootcert=`, `?sslnegotiation=direct`) and `pg` can read it, the url replaces the `ssl` block, and '
    + 'the keys beside it are neither used nor judged. Saving a datasource is not refused.',
  acceptanceCriteria:
    'No datasource holds a file path in `ssl.ca`, `ssl.cert` or `ssl.key`, and each one with TLS on still connects.',
};
