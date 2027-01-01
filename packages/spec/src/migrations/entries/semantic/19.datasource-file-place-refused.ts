// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Notice only: no key is removed and no D2 conversion exists, because only the
// owner of the data can move a file. No `relevantWhen`: the datasources
// concerned are those Setup creates and those an installed package declares,
// and no project stack shows either.
export const entry: SemanticMigration = {
  id: 'datasource-file-place-refused',
  surface:
    'The file a datasource names: `config.filename` (sqlite, sqlite-wasm), a `file:` `config.url` (turso) and '
    + '`config.persistence.path` (memory), in a datasource created in Setup or over the API and in one an installed '
    + 'package declares',
  replacement:
    'In a package: a relative path inside the server\'s data directory, such as `.objectstack/data/my_app.db`, whose '
    + 'file name does not begin with a dot. In Setup: any file but the platform\'s own database, one the project declares, the files beside them, '
    + 'and an environment file. A datasource that needs another file is declared in the configuration of the project '
    + 'the server runs, where any path is accepted',
  reason:
    'A datasource never opens the platform\'s own database, one the project declares or an environment file (`.env`, '
    + '`.env.*`). It names its file by the path, with no `file:` in a SQLite `filename` and one in a turso `url`. A memory '
    + 'datasource writes only to a new file or to one it wrote before, and an installed package\'s file stays inside '
    + 'the server\'s data directory. The path is judged where it leads, links and `..` included. A connection test '
    + 'and a save in Setup are refused with the setting and what to write, and so is a save over the metadata API '
    + '(`PUT /api/v1/meta/datasource/:name`), a draft included. A datasource already stored or installed '
    + 'is left unconnected with the same reason in the datasource list, and the start goes on. What the project the '
    + 'server runs declares in its own configuration is not judged.',
  acceptanceCriteria:
    'After a start, no datasource in Setup reads as blocked for the file it names, and each package that declares a '
    + 'file-backed datasource finds its data at a relative path inside the data directory.',
};
