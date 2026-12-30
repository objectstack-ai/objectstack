// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

export const entry: SemanticMigration = {
  id: 'datasource-config-address-login-positions-refused',
  surface: 'datasource.config.url (mysql) — an `ssl` query parameter whose TLS options object holds a private key ' +
    '(`key`); and datasource.config.url (postgres, mysql, mongodb, turso) and datasource.config.syncUrl (turso) — an ' +
    'address no database client can read because a `/`, `?` or `#` stands as it is in its password (`mysql://user:pa/ss@host/db`)',
  replacement: 'for the private key: the same URL without the `ssl` parameter, plus the datasource-level `ssl` block ' +
    '(`ssl: { enabled: true, rejectUnauthorized, ca, cert, key }`, PEM text) in the datasource\'s definition; the ' +
    'block has no slot for a passphrase, so the key is written without one. For the login: the address with at most a ' +
    'bare username, any reserved character in it percent-encoded, plus the datasource secret binder: the Setup → ' +
    "Datasources connection form's secret field (encrypted into `sys_secret`, handle stored at " +
    '`external.credentialsRef`), or a direct `external.credentialsRef` reference. A datasource defined in code reads ' +
    'its password from the environment variable derived from its name',
  reason:
    "A datasource's login secret lives in the bound secret and its certificates in the datasource-level `ssl` block; " +
    'the connection address carries neither. `mysql2` reads the `ssl` parameter as a JSON object of TLS options, so a ' +
    'private key could be written into the address there. An address in which what follows the `:` is not a port ' +
    'number while an `@` stands further on is one no database client can open; postgres already refused it, and the ' +
    'other drivers now do. There is no mechanical rewrite: a key has to move to another block and a password has to ' +
    'be ENCRYPTED through a running secret binder. ' +
    'A row stored in the database keeps connecting as it did, and a save that does not touch the address keeps it, ' +
    'except the one that binds the secret of an address no client can read: it stores the address as shown, ' +
    'where the host shown is certain. A project or a built artifact that declares such an address is refused at build ' +
    'and at start. Runtime-environment DSNs (`OS_DATABASE_URL`) do not pass through the publish door.',
  acceptanceCriteria:
    'No mysql datasource carries a private key in the `ssl` parameter of `config.url`, and no datasource address ' +
    'is one the write door refuses as unreadable (`POST /api/v1/datasources/NAME/test` does not answer with that ' +
    'refusal); each affected datasource has its key in the `ssl` block or its secret bound ' +
    '(`external.credentialsRef`, or the derived environment variable for one defined in code) and `POST /api/v1/datasources/NAME/test` answers `ok: true`.',
};
