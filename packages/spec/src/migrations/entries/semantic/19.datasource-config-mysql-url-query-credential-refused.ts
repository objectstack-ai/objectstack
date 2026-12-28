// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

export const entry: SemanticMigration = {
  id: 'datasource-config-mysql-url-query-credential-refused',
  surface: 'datasource.config.url (mysql) — the credential query parameters `?password=`, `?password1=` and ' +
    '`?passwordSha1=`; and an authored connector URL (`providerConfig`, `auth`) carrying `?password1=` or ' +
    '`?passwordSha1=`',
  replacement: 'the same URL with the credential parameter removed (other parameters such as `?charset=` stay legal), ' +
    "plus the datasource secret binder: the Setup → Datasources connection form's secret field (encrypted into " +
    '`sys_secret`, handle stored at `external.credentialsRef`), or a direct `external.credentialsRef` reference. A ' +
    'datasource defined in code reads it from the environment variable derived from its name. A connector names its ' +
    'secret with `auth.credentialRef`',
  reason:
    "Every driver's connection address is held to the same credential rule: the login secret is bound, never written " +
    'into the address. postgres and turso were already held to it (`datasource-config-url-query-credential-refused`); ' +
    'mysql now is, for each name its client reads the login secret from. Connector URLs are judged by a list that ' +
    'includes these names, so the two new ones are refused there too. There is no mechanical rewrite: the value has ' +
    'to be ENCRYPTED into a `sys_secret` row through a running secret binder, and removing the parameter alone would ' +
    'drop a live credential. A row stored before this refusal keeps connecting, and a save that does not touch the ' +
    'address keeps it. Runtime-environment DSNs (`OS_DATABASE_URL`) do not pass through the publish door.',
  acceptanceCriteria:
    'No mysql datasource carries `password`, `password1` or `passwordSha1` in the query string of `config.url`, and ' +
    'no connector URL carries them; each affected datasource has its secret bound (`external.credentialsRef`, or the ' +
    'derived environment variable for one defined in code) and `POST /api/v1/datasources/NAME/test` answers `ok: true`.',
};
