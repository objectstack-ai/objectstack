// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Thin REST client for the External Datasource Federation routes
 * (ADR-0015 §6.2, framework `registerExternalDatasourceRoutes`).
 *
 * Mounted server-side under `/api/v1/datasources/:name/external/*`. Each
 * payload below arrives INSIDE the `{ success: true, data }` envelope — the
 * shared `sendOk` writes every success body on these routes — and
 * {@link readExternalData} is the one place that unwraps it:
 *
 *   GET  /tables[?schema=]              → data: { tables: RemoteTable[] }
 *   POST /tables/:remote/draft          → data: { draft: ObjectDraft }
 *   POST /tables/:remote/import         → data: { object: ImportObjectResult }
 *   POST /refresh-catalog               → data: { catalog: ExternalCatalog }
 *   POST /validate                      → data: { ok, results: SchemaValidationResult[] }
 *
 * A refusal is the ADR-0112 envelope `{ success: false, error: { code,
 * message } }`, written by the shared `sendError`. Every route degrades to
 * `503` with `error.code` `SERVICE_UNAVAILABLE` when the host has not wired
 * the `external-datasource` service — callers surface that as a "federation
 * not enabled on this server" hint rather than a hard error.
 *
 * All calls go through `consoleApiFetch()` so the Bearer token,
 * `X-Tenant-ID`, and `Accept-Language` are injected exactly like every other
 * app-shell REST call (RecordDetailView, ObjectView, …).
 */

import { consoleApiFetch } from '../metadataClientFactory.js';
import { readEnvelopeFailureText } from '../../../utils/apiErrorEnvelope.js';
import type {
  GenerateDraftOpts,
  ImportObjectOpts,
  ImportObjectResult,
  ObjectDraft,
  RemoteTable,
  SchemaValidationResult,
} from '@objectstack/spec/contracts';
import type { ExternalCatalog } from '@objectstack/spec/data';

// ---------------------------------------------------------------------------
// Contract types — RE-EXPORTED from `@objectstack/spec`, not mirrored.
//
// Most of these used to be hand-written copies under the spec's own names, with a
// comment claiming they were "kept local so app-shell does not take a build
// dependency on the framework spec package". That reason was already false:
// `@objectstack/spec` is a direct dependency of this package (package.json),
// and the copies had drifted (objectstack#4115) — `SchemaDiffEntryKind` was
// missing `index_mismatch` and `unmapped_index`, so a validate run that
// reported an index divergence hit a `kind` this UI could not name, and
// `ExternalColumn.primaryKey` was optional here while the server always sends
// it (the spec schema defaults it to `false`).
//
// The wire shapes are produced by the framework parsing with these very
// schemas, so the spec's types are the accurate ones by construction. Import
// them; do not re-describe them.
// ---------------------------------------------------------------------------

/**
 * Introspection + drafting contracts (ADR-0015 §6.2), owned by
 * `@objectstack/spec/contracts`.
 */
export type {
  RemoteTable,
  GenerateDraftOpts,
  ImportObjectResult,
  ObjectDraft,
  SchemaValidationResult,
} from '@objectstack/spec/contracts';

/**
 * Schema-divergence vocabulary, owned by `@objectstack/spec/shared` — shared
 * with the framework's `external-errors` module so a diff `kind` this UI
 * renders is exactly a `kind` the server can emit.
 */
export type { SchemaDiffEntry, SchemaDiffEntryKind } from '@objectstack/spec/shared';

/**
 * Catalog-snapshot shapes, owned by `@objectstack/spec/data` (the
 * `ExternalCatalogSchema` family the refresh-catalog route parses with).
 */
export type { ExternalCatalog, ExternalColumn, ExternalTable } from '@objectstack/spec/data';

/**
 * Raised when the server replies `503` with the envelope code
 * `SERVICE_UNAVAILABLE` — the federation service is not wired into this host.
 * Callers render a friendly "enable federation on the server" message instead
 * of a generic failure.
 */
export class ExternalServiceUnavailableError extends Error {
  constructor() {
    super('external_service_unavailable');
    this.name = 'ExternalServiceUnavailableError';
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/** The console's one authenticated fetch: a read waits there while the system starts, a write is sent once (objectstack#44574). */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

function serverBase(): string {
  const raw = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SERVER_URL ?? '';
  return raw.replace(/\/+$/, '');
}

function externalBase(datasource: string): string {
  return `${serverBase()}/api/v1/datasources/${encodeURIComponent(datasource)}/external`;
}

/** The parsed body, or `undefined` when there is none to parse (a proxy's HTML 502). */
async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** `error.code` of an ADR-0112 refusal envelope, or `''` when the body is not one. */
function envelopeErrorCode(body: unknown): string {
  const error = (body as { error?: unknown } | null | undefined)?.error;
  if (!error || typeof error !== 'object') return '';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : '';
}

/**
 * Read one answer of the `/external/*` routes: the route's payload, unwrapped
 * from the `{ success: true, data }` envelope (objectui#11628).
 *
 * ## Why the unwrap lives here, once
 *
 * This client used to return the WHOLE body and read `tables` / `draft` /
 * `catalog` / `{ ok, results }` off its top level, where the server never puts
 * them. The panel therefore listed no remote tables (`tables ?? []` turned the
 * miss into an empty list), showed no catalog timestamp, and crashed the
 * Validation tab on `results.length`, while this module's tests mocked the bare
 * payload and stayed green. Every route here answers through the same `sendOk`,
 * so the envelope is unwrapped in this one reader and each caller reads its
 * own payload key off `data`.
 *
 * A 2xx body that is NOT that envelope is refused, naming the route, rather
 * than read as an empty answer: these routes have one success shape, and
 * reading anything else as "nothing there" is exactly how the defect hid.
 *
 * ## Refusals
 *
 * The ADR-0112 envelope `{ success: false, error: { code, message } }`, read by
 * {@link readEnvelopeFailureText} — app-shell's one rule for the prose a
 * person is shown. The old reader ran `String(body.error)` over the nested
 * object, so every refusal on this panel read `[object Object]`, and its 503
 * arm compared that same string with the pre-ADR-0112 code
 * `external_service_unavailable`, so the "federation not enabled" hint could
 * never show. The 503 is recognised by the envelope's own `code` now.
 */
async function readExternalData<T>(res: Response, url: string): Promise<T> {
  const body = await readBody(res);
  if (!res.ok) {
    if (res.status === 503 && envelopeErrorCode(body) === 'SERVICE_UNAVAILABLE') {
      throw new ExternalServiceUnavailableError();
    }
    throw new Error(readEnvelopeFailureText(body) ?? `${res.status} ${res.statusText}`);
  }
  const envelope = body as { success?: unknown; data?: unknown } | null | undefined;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') {
    throw new Error(`${url} answered ${res.status} without the { success: true, data } envelope.`);
  }
  return envelope.data as T;
}

/** List remote tables, optionally filtered to a single remote schema. */
export async function listRemoteTables(
  datasource: string,
  opts: { schema?: string } = {},
): Promise<RemoteTable[]> {
  const qs = opts.schema ? `?schema=${encodeURIComponent(opts.schema)}` : '';
  const url = `${externalBase(datasource)}/tables${qs}`;
  const res = await authFetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const data = await readExternalData<{ tables: RemoteTable[] }>(res, url);
  return data.tables;
}

/** Generate an Object draft (structured + `*.object.ts` source) from a table. */
export async function generateObjectDraft(
  datasource: string,
  remoteName: string,
  opts: GenerateDraftOpts = {},
): Promise<ObjectDraft> {
  const url = `${externalBase(datasource)}/tables/${encodeURIComponent(remoteName)}/draft`;
  const res = await authFetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await readExternalData<{ draft: ObjectDraft }>(res, url);
  return data.draft;
}

/** Refresh and return the cached remote-schema snapshot. */
export async function refreshCatalog(datasource: string): Promise<ExternalCatalog> {
  const url = `${externalBase(datasource)}/refresh-catalog`;
  const res = await authFetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  const data = await readExternalData<{ catalog: ExternalCatalog }>(res, url);
  return data.catalog;
}

/** Validate every federated Object bound to this datasource. */
export async function validateDatasource(
  datasource: string,
): Promise<{ ok: boolean; results: SchemaValidationResult[] }> {
  const url = `${externalBase(datasource)}/validate`;
  const res = await authFetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  return readExternalData<{ ok: boolean; results: SchemaValidationResult[] }>(res, url);
}

/**
 * Import one remote table as a live federated object, through the server's own
 * import door: the one "Sync objects" uses too.
 *
 * ⛔ Never a `PUT /meta/object/:name` from here. An authored item is saved into
 * a writable package (ADR-0070 D1), and which one is the server's rule: the
 * datasource's own package, or the `.custom` pair of a read-only one, whose
 * namespace the object's name then carries. So the name to show afterwards is
 * the ANSWER's, not the draft's.
 *
 * Writes stay off unless asked for (ADR-0015 Gate 3, which also needs the
 * datasource's own `external.allowWrites`). `organizationScope` is whose rows
 * the table holds, asked where organizations are kept apart (objectstack#44402).
 */
export async function importRemoteTable(
  datasource: string,
  table: RemoteTable,
  opts: Pick<ImportObjectOpts, 'writable' | 'organizationScope'> = {},
): Promise<ImportObjectResult> {
  const url = `${externalBase(datasource)}/tables/${encodeURIComponent(table.name)}/import`;
  const body: ImportObjectOpts = {
    ...(table.schema ? { remoteSchema: table.schema } : {}),
    ...(opts.writable ? { writable: true } : {}),
    ...(opts.organizationScope ? { organizationScope: opts.organizationScope } : {}),
  };
  const res = await authFetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readExternalData<{ object: ImportObjectResult }>(res, url);
  return data.object;
}

/** One table's outcome in {@link importRemoteTables}. */
export interface RemoteTableImport {
  table: RemoteTable;
  /** The object name the server saved the table under, when the import landed. */
  name?: string;
  /** The review notes (lossy columns, navigations left out). */
  review: ObjectDraft['review'];
  /** The refusal, when the draft or the import failed. */
  error?: string;
}

/**
 * Import several remote tables in one go, targets before the tables that
 * reference them (objectstack#27745).
 *
 * A draft turns a navigation into a lookup only when its target is already
 * imported, and an imported object cannot have a field retyped into a lookup
 * later without the save door's destructive-change acknowledgement. So the
 * order matters: each round drafts every table still pending and imports the
 * ones whose draft waits on no other pending table, then drafts the rest again
 * against the objects that round saved. A draft waits on a table when its
 * review names it as a navigation target the draft left out — the review entry
 * whose `remoteType` the service writes as `navigation → <entity set>`. When a
 * round saves nothing (a cycle), the remaining tables are saved as drafted,
 * their navigations onto each other left out and named in their reviews.
 */
export async function importRemoteTables(
  datasource: string,
  tables: readonly RemoteTable[],
  opts: Pick<ImportObjectOpts, 'writable' | 'organizationScope'> & { onProgress?: (done: number) => void } = {},
): Promise<RemoteTableImport[]> {
  const results: RemoteTableImport[] = [];
  let pending = [...tables];
  let forced = false;
  while (pending.length > 0) {
    const waiting: RemoteTable[] = [];
    for (const table of pending) {
      let draft: ObjectDraft;
      try {
        draft = await generateObjectDraft(datasource, table.name, { remoteSchema: table.schema });
      } catch (err) {
        results.push({ table, review: [], error: err instanceof Error ? err.message : String(err) });
        opts.onProgress?.(results.length);
        continue;
      }
      const waitsOn = !forced && draft.review.some((r) =>
        pending.some((other) => other !== table && r.remoteType === `navigation → ${other.name}`),
      );
      if (waitsOn) {
        waiting.push(table);
        continue;
      }
      try {
        const object = await importRemoteTable(datasource, table, {
          writable: opts.writable,
          organizationScope: opts.organizationScope,
        });
        results.push({ table, name: object.name, review: object.review });
      } catch (err) {
        results.push({ table, review: draft.review, error: err instanceof Error ? err.message : String(err) });
      }
      opts.onProgress?.(results.length);
    }
    forced = waiting.length === pending.length;
    pending = waiting;
  }
  return results;
}
