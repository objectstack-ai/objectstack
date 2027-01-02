// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A datasource that holds objects is not removed through the metadata door,
 * as it is not through the datasource admin door (`DELETE
 * /api/v1/datasources/:name`): once it is gone, the objects its package's
 * `defaultDatasource` placed there are served by the main database, and the
 * app's new records go into it.
 *
 * ⛔ No rule lives here. The `datasource-admin` service answers what its own
 * delete would answer (`removalRefusal`), found by name per call in the
 * kernel's service table, and its refusal is thrown as it is. A host that
 * mounts no such service connects no stored datasource, so nothing is judged.
 *
 * Asked by `protocol-held-name.ts` at the delete door, the removal limb of a
 * commit revert and the undo of a save. Not asked where another stored row of
 * the name remains, in a package author's own kernel, for a draft, and for the
 * uninstall or move of the package that brought the datasource: there, objects
 * of other packages on it still lose their database.
 */

import type { ProtocolHost } from './protocol-host.js';

/** The envelope a refused removal carries, whichever owner judged it. */
export type RemovalRefusal = Error & { code: string; status: number };

interface DatasourceRemovalJudge {
    removalRefusal?(name: string): Promise<RemovalRefusal | undefined>;
}

/** The refusal of removing the stored datasource `name`, or `undefined`. */
export async function datasourceRemovalRefusal(
    host: Pick<ProtocolHost, 'getServicesRegistry'>, name: string,
): Promise<RemovalRefusal | undefined> {
    const admin = host.getServicesRegistry?.().get('datasource-admin') as DatasourceRemovalJudge | undefined;
    return admin?.removalRefusal?.(name);
}
