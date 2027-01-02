// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Notice only: no key is removed and the value still parses, because a stored
// datasource must stay readable. No D2 conversion exists: which database replaces
// one, and when its data moves, is the owner's decision. No `relevantWhen`: the
// databases concerned include the one `OS_DATABASE_URL` names and the
// datasources Setup creates, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'datasource-mongodb-and-memory-drivers-refused',
  surface:
    "datasource.driver 'mongodb' and 'memory', a mongodb:// or mongodb+srv:// database URL, and "
    + "OS_DATABASE_DRIVER / --database-driver 'mongodb'",
  replacement:
    "For MongoDB: `driver: 'postgres'` or `driver: 'mysql'`, or a postgres:// or mysql:// database URL, after the "
    + 'data is moved as https://objectstack.ai/docs/deployment/move-from-mongodb describes. For the in-memory driver: '
    + "`driver: 'sqlite'` with `config: { filename: ':memory:' }`",
  reason:
    'ObjectStack no longer supports MongoDB or its own in-memory engine. A server whose database is MongoDB stops at '
    + 'start and names the replacement; it never opens another database instead, and nothing in MongoDB is changed. A '
    + 'further datasource on either driver is not connected, for a federated MongoDB (`external`) too: a declared one '
    + 'that objects depend on stops the start, like any datasource that cannot connect, and one created in Setup shows '
    + 'the reason there while the server runs. Setup and the /api/v1/datasources API no longer offer, test or create one, '
    + 'or move one onto either driver. One saved through the metadata API is stored and not opened: its connection gives '
    + 'the same refusal. A stored one is still listed and read, its credentials still withheld, and it can be '
    + 'edited, switched off, moved to another driver and deleted. The data is not moved for you, and the in-memory driver\'s saved JSON '
    + 'file is not read by SQLite.',
  acceptanceCriteria:
    "No datasource names the driver 'mongodb', 'mongo', 'memory', 'mingo', 'in-memory' or 'inmemory', no database URL "
    + 'of a deployment starts with mongodb:// or mongodb+srv://, OS_DATABASE_DRIVER names neither, and the server '
    + 'starts on the new database with the records that were in the old one.',
};
