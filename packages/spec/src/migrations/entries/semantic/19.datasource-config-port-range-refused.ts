// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Notice only: no key is removed and no D2 conversion exists, because only the
// author knows which port was meant. No `relevantWhen`: the datasources
// concerned include the ones Setup creates, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'datasource-config-port-range-refused',
  surface:
    'datasource.config.port (postgres, mysql, mongodb, mssql, oracle) outside 1 to 65535',
  replacement:
    'The port the database listens on, a whole number from 1 to 65535, or no `port` at all for the '
    + 'driver\'s default (5432, 3306, 27017, 1433, 1521)',
  reason:
    'No database can be reached on such a port, and the schema accepted any whole number. It is now refused '
    + 'wherever a datasource is authored: `os validate`, `os build`, and creating or editing one in Setup or over '
    + 'the API. A connection test answers `ok: false` with the same message. A stored datasource is not rewritten: '
    + 'it is still listed, opened, corrected and deleted. One stored with `port: 0` still opens the '
    + 'default port on PostgreSQL (`PGPORT` when that is set), MySQL and SQL Server, as before, and like any other is refused at its next save '
    + 'until the port is corrected or taken out. Also: with a bound secret, an option of the `pg` client itself '
    + '(`keepAlive`, `enableChannelBinding` and the like) is no longer read from a PostgreSQL `config.url`; a host '
    + 'that relies on one sets it in the `connection` object of an `SqlDriver` it builds.',
  acceptanceCriteria:
    'Every datasource `config` that names a `port` names one from 1 to 65535, and each still connects to the '
    + 'intended database.',
};
