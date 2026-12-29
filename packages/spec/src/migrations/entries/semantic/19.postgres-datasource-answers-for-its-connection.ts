// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Notice only: no key changes, and which value a server process supplied is
// known to its operator alone. No `relevantWhen`: the datasources concerned
// include the ones Setup creates, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'postgres-datasource-answers-for-its-connection',
  surface:
    'a `postgres` datasource that leaves its user, password or another connection value to the server process '
    + '(`PGUSER`, `PGPASSWORD`, `PGHOST` and the other `PG*` variables, or a password file)',
  replacement:
    'The user in `config.username` or in `config.url`; the password as a bound secret, or, for a datasource defined '
    + 'in code, in `OS_DATASOURCE_<NAME>_PASSWORD`; every other value in the datasource itself. TLS in place of `PGSSLMODE`: `config.ssl: true` or '
    + '`?sslmode=verify-full` in the URL, and `?sslmode=no-verify` where the certificate is not checked',
  reason:
    'A datasource now answers for its whole connection. What it leaves out is the documented default (host '
    + '`localhost`, port 5432, the user\'s name as the database, no TLS) or none. One that left TLS to `PGSSLMODE` goes '
    + 'on connecting, but without TLS, and nothing fails unless the database insists on it. One that names no user is refused by '
    + 'name, and one without a password fails when the database asks for one, with a message that says to bind a '
    + 'secret. This includes a default database the project declares (`datasourceMapping` with `default: true`): a '
    + 'server that starts today only because `PGPASSWORD` is set stops starting, and its message names the '
    + 'datasource and what to set. An `external.credentialsRef` on that one is not read, because the secrets are '
    + 'stored in the database it opens. A database the operator names (`OS_DATABASE_URL`, `--database`) is unchanged '
    + 'and reads the `PG*` variables as before.',
  acceptanceCriteria:
    'Every `postgres` datasource connects with all `PG*` variables removed from the server\'s environment, '
    + 'including the one the server starts on when the project declares it. Where `PGSSLMODE` was set, each of them '
    + 'names its TLS setting itself, and `pg_stat_ssl` on the database shows its connections with `ssl` true.',
};
