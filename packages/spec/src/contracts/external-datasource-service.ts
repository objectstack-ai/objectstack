// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IExternalDatasourceService — External Datasource Federation contract
 * (ADR-0015 §4.5, §6).
 *
 * The service that turns a federated datasource (`schemaMode !== 'managed'`)
 * into something the rest of ObjectStack can use: it lists remote tables,
 * drafts `Object` definitions from them, and validates declared objects
 * against the live remote schema. Implemented in
 * `@objectstack/service-external-datasource` on top of the driver's
 * introspection capability; consumed by the CLI, the boot-validation plugin
 * (Gate 2), and the REST layer.
 */

import type { SchemaDiffEntry } from '../shared/external-errors';
import type { ExternalCatalog } from '../data/external-catalog.zod';

/**
 * A remote table discovered via introspection, filtered by the datasource's
 * `external.allowedSchemas`.
 */
export interface RemoteTable {
  /** Remote schema/database qualifier, when the dialect has one. */
  schema?: string;
  /** Remote table/view name. */
  name: string;
  /** Number of columns. */
  columnCount: number;
  /** Approximate row count, when the driver can supply it cheaply. */
  rowCountEstimate?: number;
  /**
   * The remote column an import saves as the object's `organization_id` field
   * by its own name, when the table has one. Imported with no
   * {@link ImportObjectOpts.organizationScope}, such a table is walled by it.
   */
  organizationColumn?: string;
}

/**
 * Options controlling how a remote table is turned into an `Object` draft.
 */
export interface GenerateDraftOpts {
  /** Restrict to a single remote schema. */
  remoteSchema?: string;
  /**
   * Remote column → local field name overrides. Over a database, a key of one
   * column is given the field `id` unless it is named here.
   */
  rename?: Record<string, string>;
  /** Override primary-key detection. */
  primaryKey?: string[];
  /** Only include these remote columns. */
  includeColumns?: string[];
  /** Exclude these remote columns. */
  excludeColumns?: string[];
}

/**
 * A generated `Object` draft: both the structured definition and a ready-to-
 * write `*.object.ts` source string (with `// REVIEW:` markers on lossy
 * column mappings).
 */
export interface ObjectDraft {
  /** Suggested object name (snake_case), derived from the remote table. */
  name: string;
  /** The datasource this object is bound to. */
  datasource: string;
  /** The structured object definition (parseable by `ObjectSchema`). */
  definition: Record<string, unknown>;
  /** Rendered TypeScript source for an `*.object.ts` file. */
  source: string;
  /**
   * The drafted fields over the remote table's primary key, in column order;
   * empty when the introspection reported none. For a composite key a driver
   * may report only the first column, so treat the list as a lower bound.
   * Where the caller named the key ({@link GenerateDraftOpts.primaryKey}), the
   * fields over the caller's columns instead. Absent from a producer that does
   * not read keys.
   */
  primaryKey?: string[];
  /**
   * By field name, the digits a numeric column declares: 12 and 2 for a
   * `decimal(12,2)`, a `scale` of 0 for a whole number. Said beside
   * `definition` and not in it: a field that declares digits refuses a write
   * that needs more of them, and in a draft that is the author's to choose. An
   * import stores them on the fields it saves
   * ({@link IExternalDatasourceService.importObject}). A field is absent where
   * its column declares none, or ones a field cannot declare.
   */
  digits?: Record<string, { precision?: number; scale: number }>;
  /**
   * By field name, a number no value of the column is below, for a 16- or
   * 32-bit integer column. PostgreSQL refuses a comparison with a number the
   * column cannot hold, so a caller that filters from the bottom starts here.
   * For a field that is absent nothing is claimed.
   */
  lowest?: Record<string, number>;
  /**
   * Columns whose mapping is lossy or unknown, or whose digits a field cannot
   * declare, surfaced for human review. So is the key of a table that has none
   * named `id`: the entry says that its column is saved as the field `id`, or
   * why none is and what to do. An entry about the table as a whole has the
   * table's name as `column` and `'table'` as `remoteType`.
   */
  review: Array<{ column: string; remoteType: string; note: string }>;
}

/**
 * Options for {@link IExternalDatasourceService.importObject}: a superset of
 * the draft options, plus the runtime-persona choices the Studio "Import as
 * Object" action exposes.
 */
export interface ImportObjectOpts extends GenerateDraftOpts {
  /** Override the auto-derived object name (snake_case). */
  name?: string;
  /**
   * Mark the imported object writable (`object.external.writable`). Default
   * `false` — federated objects are read-only unless explicitly opted in (and
   * the datasource must also set `external.allowWrites`, ADR-0015 Gate 3).
   */
  writable?: boolean;
  /**
   * Whose rows the remote table holds, saved as the object's organization
   * scope (ADR-0015 §10). A deployment under the `isolated` or `group` tenancy
   * posture needs one on every external object:
   *
   *  - `'shared'`: every organization reads the same rows. The object is saved
   *    with `tenancy: { enabled: false }`, and the review names the table's own
   *    organization column when it has one.
   *  - `{ column }`: the remote column that holds each row's organization id.
   *    It is imported as the object's `organization_id` field, so a member
   *    reads only the rows of the organization they act in or, under `group`,
   *    of the organizations they belong to.
   *
   * Refused, and nothing is saved: a value that is neither form, a column that
   * is not among the imported ones, and a `rename` that gives the column
   * another field name.
   *
   * Omitted, the object states only what its columns state: a remote
   * `organization_id` column is imported as that field.
   */
  organizationScope?: 'shared' | { column: string };
}

/** Outcome of importing a remote table as a live federated object. */
export interface ImportObjectResult {
  /** The object name as persisted. */
  name: string;
  /** The persisted object definition (parseable by `ObjectSchema`). */
  definition: Record<string, unknown>;
  /**
   * Review notes: the draft's (lossy/unknown column mappings) and, when the
   * import replaces an object that read the table already, one for each field
   * that now takes fewer digits than before.
   */
  review: ObjectDraft['review'];
}

/** Per-object validation outcome. */
export interface SchemaValidationResult {
  ok: boolean;
  datasource: string;
  object: string;
  diffs: SchemaDiffEntry[];
}

/** Aggregate validation outcome across many federated objects. */
export interface SchemaValidationReport {
  ok: boolean;
  results: SchemaValidationResult[];
}

/**
 * External datasource service contract.
 *
 * All methods are keyed by ObjectStack identifiers (`datasource` / object
 * `name`), never by live connections — credential resolution and driver
 * acquisition are the implementation's concern.
 */
export interface IExternalDatasourceService {
  /**
   * List remote tables on a federated datasource, filtered by
   * `external.allowedSchemas`.
   */
  listRemoteTables(datasource: string, opts?: { schema?: string }): Promise<RemoteTable[]>;

  /**
   * Generate an `Object` draft (structured + `*.object.ts` source) from a
   * remote table, using the type-compat matrix to map columns to field types.
   */
  generateObjectDraft(
    datasource: string,
    remoteName: string,
    opts?: GenerateDraftOpts,
  ): Promise<ObjectDraft>;

  /**
   * Persist a remote table as a live, runtime-origin federated `Object` so it
   * is immediately queryable — the backend of the Studio "Import as Object"
   * action (ADR-0015 §6.4, Addendum runtime persona). Builds the draft via
   * {@link generateObjectDraft}, stores on each number field the digits its
   * column declares ({@link ObjectDraft.digits}), applies the import overrides,
   * and writes it through the metadata store. Requires a writable metadata
   * store: throws when none is wired (e.g. a GitOps-only / read-only deployment).
   */
  importObject(
    datasource: string,
    remoteName: string,
    opts?: ImportObjectOpts,
  ): Promise<ImportObjectResult>;

  /**
   * Refresh and persist the cached remote schema snapshot as an
   * `external_catalog` metadata record (conventionally `<datasource>_catalog`).
   * Returns the snapshot. Persistence is best-effort: when no catalog store is
   * wired the snapshot is still returned, just not cached.
   */
  refreshCatalog(datasource: string): Promise<ExternalCatalog>;

  /** Validate one federated object against the live remote table. */
  validateObject(objectName: string): Promise<SchemaValidationResult>;

  /** Validate every federated object in parallel; each datasource's live schema is read once per call. */
  validateAll(): Promise<SchemaValidationReport>;
}
