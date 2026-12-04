// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0070 D1, ruling record 7408558495] The datasource admin door's one write
 * of a runtime datasource record: the kernel's metadata save (`saveMetaItem` on
 * the `protocol` service), never a row written into `sys_metadata` directly.
 *
 * The door used to insert its row itself, with no package, so a datasource an
 * admin added in Setup was the one new item the kernel's create judgment never
 * saw. Saved through the kernel, every judge of that save answers this door's
 * write too: the schema, the package-less create judgment (a create names a
 * writable package, else `422 WRITABLE_PACKAGE_REQUIRED` and nothing stored),
 * the read-only-base and code-datasource refusals, and the own-reference rule
 * for `external.credentialsRef`. The save writes the row (with the checksum the
 * `/meta` door's optimistic lock reads) and runs the datasource mutation
 * projector, which registers the stored row in the metadata service.
 *
 *  - **create**: create-only (`parentVersion: null`), into the package the
 *    request names. No package named ⇒ the kernel's refusal, answered in this
 *    door's words ({@link packagelessDatasourceCreateError}). No exemption is
 *    added for this door (ruling 7184753035, question 2 A).
 *  - **update** (an edit, a credential migration): saved where its row is
 *    stored, the row's own package stated, so the save never moves it.
 *  - **a reference this write minted**: stated as `mintedCredentialsRef`,
 *    server-side only, so the own-reference judge lets exactly that reference
 *    through, when no other stored datasource row holds it (ruling record
 *    7408558495, A2).
 *
 * ⛔ No host without the save is served by a direct write instead: the door
 * refuses with `503 SERVICE_UNAVAILABLE`, nothing stored.
 */

import type { DatasourceRecordWrite, StoredDatasource } from './datasource-admin-service.js';

/** The metadata type a datasource record is saved as. */
const DATASOURCE_TYPE = 'datasource';

/**
 * The slice of the kernel save this door calls, read structurally: this
 * package does not depend on `@objectstack/metadata-protocol`.
 */
export interface MetadataSaveDoorLike {
  saveMetaItem(request: {
    type: string;
    name: string;
    item: unknown;
    parentVersion?: string | null;
    packageId?: string;
    mintedCredentialsRef?: string;
  }): Promise<unknown>;
}

/** How many writable packages this door's refusal names before it counts the rest. */
const NAMED_PACKAGES_CAP = 5;

/** The kernel's package-less create refusal (ADR-0070 D1's code, with no package named). */
function isPackagelessCreateRefusal(err: unknown): err is { writablePackages?: readonly string[] } {
  const e = err as { code?: unknown; status?: unknown; packageId?: unknown } | null | undefined;
  return e?.code === 'WRITABLE_PACKAGE_REQUIRED' && e.status === 422 && e.packageId === undefined;
}

/**
 * The refusal of a datasource create that names no package, in this door's
 * words: the prescription is the request body's `package`, which this door
 * reads (the kernel's own sentence names the `/meta` door's `?package=`). The
 * writable packages ride on `details` too, so a console can offer them.
 */
export function packagelessDatasourceCreateError(
  name: string,
  writable: readonly string[] | undefined,
): Error & { code: 'WRITABLE_PACKAGE_REQUIRED'; status: 422; details: { writablePackages?: readonly string[] } } {
  const listed = writable === undefined
    ? ''
    : writable.length === 0
      ? ' No package in this environment is writable: create one first.'
      : ` Writable packages here: ${writable.slice(0, NAMED_PACKAGES_CAP).join(', ')}`
        + `${writable.length > NAMED_PACKAGES_CAP ? `, and ${writable.length - NAMED_PACKAGES_CAP} more` : ''}.`;
  const err = new Error(
    `Cannot create datasource '${name}' with no package: a new datasource is saved into a writable package `
      + `(ADR-0070), so it travels with that package. Name one with \`package\` in the request body. `
      + `Nothing was saved.${listed}`,
  ) as Error & { code: 'WRITABLE_PACKAGE_REQUIRED'; status: 422; details: { writablePackages?: readonly string[] } };
  err.code = 'WRITABLE_PACKAGE_REQUIRED';
  err.status = 422;
  err.details = writable === undefined ? {} : { writablePackages: [...writable] };
  return err;
}

/** `503 SERVICE_UNAVAILABLE`: the host composes no metadata save. */
function noSaveDoorError(name: string): Error {
  return Object.assign(
    new Error(
      `Cannot store datasource '${name}': this host registers no metadata save (the 'protocol' service), `
        + 'which every datasource write goes through. Nothing was saved.',
    ),
    { code: 'SERVICE_UNAVAILABLE', status: 503 },
  );
}

/**
 * Store one runtime datasource record through the kernel save. `storedPackageOf`
 * reads the package an existing row is stored in, asked for an update only.
 */
export async function saveDatasourceRecord(args: {
  protocol: Partial<MetadataSaveDoorLike> | undefined;
  storedPackageOf: (name: string) => Promise<string | undefined>;
  record: StoredDatasource;
  write?: DatasourceRecordWrite;
}): Promise<void> {
  const { protocol, record, write } = args;
  if (typeof protocol?.saveMetaItem !== 'function') throw noSaveDoorError(record.name);
  const packageId = write?.create ? write.packageId : await args.storedPackageOf(record.name);
  try {
    await protocol.saveMetaItem({
      type: DATASOURCE_TYPE,
      name: record.name,
      item: record,
      ...(write?.create ? { parentVersion: null } : {}),
      ...(packageId !== undefined ? { packageId } : {}),
      ...(write?.mintedCredentialsRef !== undefined ? { mintedCredentialsRef: write.mintedCredentialsRef } : {}),
    });
  } catch (err) {
    if (write?.create && isPackagelessCreateRefusal(err)) {
      throw packagelessDatasourceCreateError(record.name, err.writablePackages);
    }
    throw err;
  }
}
