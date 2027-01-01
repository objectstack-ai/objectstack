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
 *  - **create**: create-only (`parentVersion: null` and `createOnly`), into the package the
 *    request names. No package named ⇒ the kernel's refusal, answered in this
 *    door's words ({@link inThisDoorsWords}). No exemption is
 *    added for this door (ruling 7184753035, question 2 A).
 *  - **update** (an edit, a credential migration): saved where its row is
 *    stored, the row's own package stated, so the save never moves it.
 *    Refused `409 RESOURCE_CONFLICT` when another save of the datasource came
 *    first ({@link isConcurrentSave}): nothing stored, and the same request
 *    can be sent again.
 *  - **an edit and a credential migration** send the body a read serves ({@link servedFormOf}; an
 *    edit's own `config` as it was sent, {@link editBodyOf}), never the record at
 *    rest: the kernel's schema judges what the author wrote,
 *    and its credential carry-forward (#8154) puts back what the read
 *    withheld, after every gate, exactly as on the `/meta` door's GET → edit
 *    → PUT. A row stored before #8078 with cleartext in `config` therefore
 *    keeps its `label` and `active: false` edits, and keeps the credential.
 *  - **what the save dropped**: a withheld position the save did not carry
 *    forward (ruling record 7416154891: a datasource's inline credential slot
 *    once the body binds `external.credentialsRef`) is read off the answer's
 *    notices and handed back, so the door names it too.
 *  - **a reference this write minted**: stated as `mintedCredentialsRef`,
 *    server-side only, so the own-reference judge lets exactly that reference
 *    through, when no other stored datasource row holds it (ruling record
 *    7408558495, A2).
 *
 * ⛔ No host without the save is served by a direct write instead: the door
 * refuses with `503 SERVICE_UNAVAILABLE`, nothing stored.
 */

import { getMetadataTypeRedactor } from '@objectstack/spec/kernel';
import { datasourceAdminRefusal } from './datasource-refusal.js';
import type { DatasourceRecordSaved, DatasourceRecordWrite, StoredDatasource } from './datasource-admin-service.js';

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
    createOnly?: boolean;
    packageId?: string;
    mintedCredentialsRef?: string;
  }): Promise<unknown>;
}

/**
 * What a read serves for `record`: the type's own read-path redactor, the one
 * the kernel's carry-forward compares an incoming body against. Sent as an
 * edit's body, every withheld position equals what the read served, so the
 * kernel restores the stored value there after its gates; nothing this door
 * holds is lost and no stored cleartext reaches the schema gate.
 */
function servedFormOf(record: StoredDatasource): StoredDatasource {
  const redactor = getMetadataTypeRedactor(DATASOURCE_TYPE);
  return redactor ? (redactor(record as unknown as Record<string, unknown>).item as unknown as StoredDatasource) : record;
}

/**
 * The body an edit sends the kernel save: what a read serves for `record`, with
 * the `config` the author sent where the edit sent one. The served form alone
 * would withhold a value the author has just entered at a withheld position,
 * and the carry-forward would then put the stored one back, or none.
 */
function editBodyOf(record: StoredDatasource, sentConfig: Record<string, unknown> | undefined): StoredDatasource {
  const served = servedFormOf(record);
  return sentConfig === undefined ? served : { ...served, config: sentConfig };
}

/**
 * [ruling record 7416154891] The rule id of the save's notice for a withheld
 * position it did not carry forward (`withheld-key-dropped` on the answer's
 * `advisories`), read structurally like the rest of this answer.
 */
const WITHHELD_KEY_DROPPED_RULE = 'withheld-key-dropped';

/**
 * The positions the save's answer names as dropped, in the redactor's dotted
 * spelling (`config.password`): the advisory path is the item's position in
 * its collection (`datasources[0].config.password`), so that root comes off.
 * A path that does not carry the root is kept as written, never left out.
 */
function droppedPositionsOf(answer: unknown): string[] {
  const advisories = (answer as { advisories?: unknown } | null | undefined)?.advisories;
  if (!Array.isArray(advisories)) return [];
  return advisories
    .filter((a): a is { rule: string; path: string } => a?.rule === WITHHELD_KEY_DROPPED_RULE && typeof a?.path === 'string')
    .map((a) => a.path.replace(/^datasources\[0\]\./, ''))
    .sort();
}

/** The value at a dotted position of `body`, `undefined` where it holds none. */
function valueAt(body: unknown, segments: readonly string[]): unknown {
  let node: unknown = body;
  for (const segment of segments) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/**
 * [#39737, maintainer ruling A 2026-12-07T11:25Z] A copy of `record` holding,
 * at each position the save dropped (dotted, `config.password`), what the row
 * at rest holds there: the value a read serves for `record` at that position
 * ({@link servedFormOf}), or no key where the served form holds none. So it
 * REPLACES a position as often as it removes one; the name says the served
 * form, not a removal.
 *
 * A dropped position keeps what the save's body held there, and the body this
 * door sends is the served form: a withheld slot the read removes
 * (`config.password`) is stored without it, while a value the read rewrites in
 * place (a URL with its password stripped) is stored as served. Deleting the
 * position outright would leave the registry slot without a URL the row still
 * holds. The other positions keep `record`'s value, which the save restored.
 */
export function withServedFormAt(record: StoredDatasource, positions: readonly string[]): StoredDatasource {
  if (positions.length === 0) return record;
  const copy: Record<string, unknown> = structuredClone(record as unknown as Record<string, unknown>);
  const served: unknown = servedFormOf(record);
  for (const position of positions) {
    const segments = position.split('.');
    const node = valueAt(copy, segments.slice(0, -1));
    if (!node || typeof node !== 'object') continue;
    const key = segments[segments.length - 1];
    const servedValue = valueAt(served, segments);
    if (servedValue === undefined) delete (node as Record<string, unknown>)[key];
    else (node as Record<string, unknown>)[key] = structuredClone(servedValue);
  }
  return copy as unknown as StoredDatasource;
}

/** How many writable packages this door's refusal names before it counts the rest. */
const NAMED_PACKAGES_CAP = 5;

/** The kernel's package-less create refusal (ADR-0070 D1's code, with no package named). */
type PackagelessCreateRefusal = Error & { writablePackages?: readonly string[]; details?: unknown };
function isPackagelessCreateRefusal(err: unknown): err is PackagelessCreateRefusal {
  const e = err as { code?: unknown; status?: unknown; packageId?: unknown } | null | undefined;
  return err instanceof Error && e?.code === 'WRITABLE_PACKAGE_REQUIRED' && e.status === 422 && e.packageId === undefined;
}

/**
 * The kernel's refusal of a datasource create that names no package, relayed
 * in this door's words: the same error, its code and status the kernel's
 * (this door stamps no code of its own), its sentence prescribing the request
 * body's `package`, which this door reads (the kernel's own sentence names the
 * `/meta` door's `?package=`). The writable packages ride on `details` too, so
 * a console can offer them.
 */
function inThisDoorsWords(err: PackagelessCreateRefusal, name: string): PackagelessCreateRefusal {
  const writable = err.writablePackages;
  const listed = writable === undefined
    ? ''
    : writable.length === 0
      ? ' No package in this environment is writable: create one first.'
      : ` Writable packages here: ${writable.slice(0, NAMED_PACKAGES_CAP).join(', ')}`
        + `${writable.length > NAMED_PACKAGES_CAP ? `, and ${writable.length - NAMED_PACKAGES_CAP} more` : ''}.`;
  err.message = `Cannot create datasource '${name}' with no package: a new datasource is saved into a writable package `
    + `(ADR-0070), so it travels with that package. Name one with \`package\` in the request body. `
    + `Nothing was saved.${listed}`;
  const kept = typeof err.details === 'object' && err.details !== null ? err.details : {};
  err.details = writable === undefined ? kept : { ...kept, writablePackages: [...writable] };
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
}): Promise<DatasourceRecordSaved> {
  const { protocol, record, write } = args;
  if (typeof protocol?.saveMetaItem !== 'function') throw noSaveDoorError(record.name);
  const packageId = write?.create ? write.packageId : await args.storedPackageOf(record.name);
  try {
    const answer = await protocol.saveMetaItem({
      type: DATASOURCE_TYPE,
      name: record.name,
      item: write?.servedForm ? editBodyOf(record, write.sentConfig) : record,
      // [#40125] A create says it is one (`createOnly`): the pin alone asks
      // for no PUBLISHED row, so a pending draft of the name in the landing
      // package passed it (the door's own check reads only registered
      // datasources) and the record was published beside that draft.
      ...(write?.create ? { parentVersion: null, createOnly: true } : {}),
      ...(packageId !== undefined ? { packageId } : {}),
      ...(write?.mintedCredentialsRef !== undefined ? { mintedCredentialsRef: write.mintedCredentialsRef } : {}),
    });
    return { droppedWithheldKeys: droppedPositionsOf(answer) };
  } catch (err) {
    if (write?.create && isPackagelessCreateRefusal(err)) {
      throw inThisDoorsWords(err, record.name);
    }
    // [#40125] The create was refused because the name is taken in the landing
    // package (a pending draft, or a row written since the door's own check):
    // the door's own already-exists refusal, which names the datasource once.
    if (write?.create && isMetadataConflict(err)) {
      throw Object.assign(
        datasourceAdminRefusal({ reason: 'already_exists', message: `Datasource '${record.name}' already exists.` }),
        { cause: err },
      );
    }
    if (!write?.create && isConcurrentSave(err)) {
      throw Object.assign(
        new Error(
          `Datasource '${record.name}' was changed by another save at the same time. Nothing was saved: load it again and repeat your change.`,
        ),
        { code: 'RESOURCE_CONFLICT' as const, status: 409, cause: err },
      );
    }
    throw err;
  }
}

/**
 * Did an update lose to another save of the same datasource? Where the store
 * lets two saves read one version (MySQL takes no lock on a name, `#40196`),
 * the later one is refused by the kernel's version check, or, when both passed
 * that check, by the unique keys of the metadata history.
 */
function isConcurrentSave(err: unknown): boolean {
  const e = err as { code?: unknown; object?: unknown } | null | undefined;
  return isMetadataConflict(err) || (e?.code === 'DUPLICATE_RECORD' && e.object === METADATA_HISTORY_OBJECT);
}

/** Where the kernel's save records each version of an item. */
const METADATA_HISTORY_OBJECT = 'sys_metadata_history';

/** `409 METADATA_CONFLICT`, read from the ADR-0112 envelope, never from the sentence. */
function isMetadataConflict(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown; statusCode?: unknown } | null | undefined;
  return e?.code === 'METADATA_CONFLICT' && (e.status ?? e.statusCode) === 409;
}
