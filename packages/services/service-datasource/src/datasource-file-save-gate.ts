// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The file a datasource names, judged at a save through the METADATA door
 * (`PUT /api/v1/meta/datasource/:name`, and every other caller of the kernel
 * save). The admin door asks `DatasourceConnectionService.fileRefusal` at Test
 * and at Save, and the connect asks it before it builds a driver; the metadata
 * door asked nothing, so it answered "saved" for a datasource that never
 * connects.
 *
 * ⛔ No rule lives here. The judge is the one the connect of a stored
 * datasource asks (`datasource-file-place.ts`), so a save refuses exactly what
 * that connect refuses, and the answer is the admin door's own
 * (`400 DATASOURCE_ADMIN_ERROR`, `details.reason: 'invalid_config'`), with the
 * setting as the path of its one issue.
 *
 * It reaches the save through the protocol's per-type authoring gate
 * (ADR-0094), which runs before anything is stored, for a draft, a publish and
 * a restored version alike.
 *
 * A row that already names the refused file is not refused for KEEPING it: a
 * save that leaves the file as it is stays possible, so that such a datasource
 * can still be renamed, switched off and carried by a stored-row migration.
 * The admin door makes the same exemption for an edit that does not touch
 * `config`.
 */

import { datasourceAdminRefusal, listedRefusal, type DatasourceRefusalError } from './datasource-refusal.js';
import { namesTheSameFile } from './datasource-file-place.js';

/** The slice of the protocol's gate context (`MetadataAuthoringGateContext`) this reads, structurally. */
export interface DatasourceSaveGateContext {
  name: string;
  body: unknown;
}

interface NamedDatasource {
  name: string;
  driver: string;
  config?: unknown;
}

export interface DatasourceFileSaveGateDeps {
  /** `DatasourceConnectionService.fileRefusal`, for a stored datasource. */
  fileRefusal(ds: NamedDatasource): string | undefined;
  /** The active stored row of the name, or `undefined` when there is none. */
  storedDatasource(name: string): Promise<{ driver: string; config?: unknown } | undefined>;
}

/** The refusal of the metadata save: the admin door's, plus the issue a metadata client marks the setting by. */
type DatasourceFileSaveRefusal = DatasourceRefusalError & {
  issues: Array<{ path: string; message: string; code: 'custom' }>;
};

/** The gate to register for `datasource`: throws when the body names a file the datasource may not open. */
export function datasourceFileSaveGate(deps: DatasourceFileSaveGateDeps): (ctx: DatasourceSaveGateContext) => Promise<void> {
  return async ({ name, body }) => {
    const { driver, config } = (body ?? {}) as { driver?: unknown; config?: unknown };
    // A restored version is a row at rest, which no schema has judged here.
    if (typeof driver !== 'string') return;
    const ds: NamedDatasource = { name, driver, config };
    const finding = deps.fileRefusal(ds);
    if (finding === undefined) return;
    const stored = await deps.storedDatasource(name);
    if (stored && namesTheSameFile({ ...stored, name }, ds)) return;
    const refusal = datasourceAdminRefusal(
      listedRefusal('invalid_config', `Invalid configuration for driver '${driver}'`, [finding]),
    ) as DatasourceFileSaveRefusal;
    // `<key>: <what to write>` (`datasourceFileRefusal`).
    const [path] = finding.split(': ', 1);
    refusal.issues = [{ path, message: finding.slice(path.length + 2), code: 'custom' }];
    throw refusal;
  };
}
