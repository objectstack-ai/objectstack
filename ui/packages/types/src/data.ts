/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types - Data Source Types
 * 
 * Type definitions for data fetching and management.
 * These interfaces define the universal adapter pattern for data access.
 * 
 * @module data
 * @packageDocumentation
 */

// Spec-owned names are bound here, not re-declared (objectstack#4115). Each of
// these already carried a doc comment claiming it mirrored the spec; the import
// is what makes the claim true, and what makes a spec change break the build
// instead of drifting quietly.
import type {
  CommentThreadsQueryRequest,
  CommentThreadsQueryResponse,
  ImportJobProgress,
  ImportJobStatus,
  ImportJobSummary,
  ImportRowResult,
  ImportWriteMode,
  RecordLock,
  RecordPageExplainOperation,
  RecordPagePartRefusal,
  RecordPageReadBasis,
  RecordPageRequest,
  UndoImportJobResponse,
} from '@objectstack/spec/api';
import type { EngineAggregateOptions, FilterArray } from '@objectstack/spec/data';
import type { ValidationError } from '@objectstack/spec/kernel';
import type { Dataset, ListViewGroupHeaderRow } from '@objectstack/spec/ui';

export type { ImportJobStatus, ImportWriteMode, ValidationError };

/** The part of an expanded record a read asks for; see {@link QueryParams.$expandFields}. */
export interface ExpandedRecordFields {
  /** The object the relation points at. */
  object: string;
  /** The fields to bring; the whole record without it. */
  fields?: readonly string[];
}

/**
 * Query parameters for data fetching.
 * Follows OData/REST conventions for universal compatibility.
 *
 * The key set is CLOSED: the ten `$`-prefixed members below are the whole
 * contract. Every reader in this repository reads members of this set and
 * nothing outside it — `convertQueryParams` and `rawFindWithPopulate`
 * (`@object-ui/data-objectstack`), `queryParamsToRecord` (`@object-ui/core`'s
 * `ApiDataSource`) and `ValueDataSource.find` — so a key outside the set
 * reaches no branch and is dropped on the floor. The type refuses it instead
 * (objectui#7497).
 *
 * Until objectui#7497 this interface also carried a `[key: string]: any`
 * index signature described as "additional custom parameters". Nothing ever
 * read one: a census of every `find` / `findOne` call site and every
 * `QueryParams` literal across the packages, apps, examples, e2e and scripts
 * trees found zero non-`$` keys, and every adapter above reads only declared
 * members. What the signature DID do was make a misspelling compile —
 * `{ filter }` for `$filter`, `{ limit }` for `$top`, `{ options: { $top } }`
 * — and a published guide taught a test built on exactly that, which could
 * never pass (objectui#4734, #5458, #7497). Declared = enforced: the type now
 * says what the readers do, and `tsc` is the first gate a typo meets.
 *
 * ⛔ Do not reopen this with an index signature, a catch-all `extra` bag, or a
 * `$`-prefixed template-literal key. No reader consumes such a key, so each of
 * those is a declared-but-unenforced surface — the same defect in another
 * spelling. A genuinely new query option is a named member here PLUS the
 * branch in each reader that honours it, in the same change.
 */
export interface QueryParams {
  /**
   * Fields to select (projection)
   * @example ['id', 'name', 'email']
   */
  $select?: string[];

  /**
   * Filter expression, in either of the two forms the data sources accept:
   * the MongoDB-style field-keyed record, or a `FilterArray` — the spec-owned
   * ObjectQL AST sugar (`@objectstack/spec/data`).
   *
   * Both forms are normal here, and the array form is not an edge case: the
   * repo's own canonical sink `mergeFilterNodes` / `toFilterNode`
   * (`@object-ui/core`'s `filter-converter.ts`) returns AST nodes, and its two
   * standing producers — `plugin-list`'s `buildEffectiveFilter` (grid and
   * export) and `plugin-view`'s `ObjectView` (calendar / kanban / gallery /
   * timeline) — have fed arrays through this slot all along.
   *
   * ⛔ Do not add a "tolerant conversion" in a consumer to cope with the array
   * path. The array IS legal input; a consumer that needs one shape lowers
   * through the shared sink rather than widening itself to tolerate the
   * producer.
   *
   * The authoritative acceptable set is the one `translateFilterToAST`
   * (`@object-ui/data-objectstack`'s `index.ts`) enumerates — five input
   * shapes, of which the array forms below are three. Read it there rather than
   * trusting a second list here; a partial restatement is exactly how two
   * operator vocabularies drifted apart before.
   *
   * Note the declaration does not *narrow* anything: `Record<string, any>`
   * already structurally accepts arrays (they satisfy its string index), so the
   * union documents the shapes that were always accepted rather than admitting
   * new ones. It is the description that was wrong, not the runtime.
   *
   * @example { age: { $gt: 18 }, status: 'active' }
   * @example ['status', '=', 'active']
   * @example ['and', ['age', '>=', 18], ['status', '=', 'active']]
   * @example [['stage', '=', 'won'], ['amount', '>', 1000]]
   */
  $filter?: Record<string, any> | FilterArray;

  /**
   * Sort order
   * Can be an OData clause string 'field asc, other desc', a Map { field: 'asc' },
   * an Array of strings ['field', '-field'], or an Array of sort objects.
   * @example 'name asc'
   * @example { createdAt: 'desc', name: 'asc' }
   * @example ['name', '-createdAt']
   */
  $orderby?: string | Record<string, 'asc' | 'desc'> | string[] | Array<{ field: string; order?: 'asc' | 'desc' }>;

  /**
   * Number of records to skip (for pagination)
   */
  $skip?: number;

  /**
   * Maximum number of records to return
   */
  $top?: number;

  /**
   * Related entities to expand/include
   * @example ['author', 'comments']
   */
  $expand?: string[];

  /**
   * How much of each expanded record to bring: for every relation in `$expand`,
   * the object it points at and the fields to ask of it (no `fields`: the whole
   * record). An adapter that cannot ask for part of a record ignores this and
   * brings whole records, as `$expand` alone does.
   * @example { author: { object: 'sys_user', fields: ['id', 'name', 'image'] } }
   */
  $expandFields?: Readonly<Record<string, ExpandedRecordFields>>;

  /**
   * Search query (full-text search)
   */
  $search?: string;

  /**
   * Optional override of which fields `$search` matches (ADR-0061).
   * The server intersects this with the object's allowed searchable set and
   * ignores anything outside it — it can only *narrow*, never widen, the
   * server-resolved default (`object.searchableFields`). Omit to let the server
   * resolve fields from metadata (the normal case).
   */
  $searchFields?: string[];

  /**
   * Total count of records (for pagination).
   *
   * The total is reported by default; `false` declines it. A surface that
   * never draws a record count sends `false`, the server then skips the
   * `count(*)` it runs beside every paged read, and `QueryResult.total` is
   * absent.
   */
  $count?: boolean;
}

/**
 * Query result with pagination metadata
 */
export interface QueryResult<T = any> {
  /**
   * Result data array
   */
  data: T[];

  /**
   * Total number of records (if requested)
   */
  total?: number;

  /**
   * Current page number (1-indexed)
   */
  page?: number;

  /**
   * Page size
   */
  pageSize?: number;

  /**
   * Whether there are more records
   */
  hasMore?: boolean;

  /**
   * Cursor for cursor-based pagination
   */
  cursor?: string;

  /**
   * Additional metadata
   */
  metadata?: Record<string, any>;
}

/**
 * Result of a file upload operation.
 */
export interface FileUploadResult {
  /** Server-assigned unique ID for the uploaded file */
  id: string;
  /** Original filename */
  filename: string;
  /** MIME type of the uploaded file */
  mimeType: string;
  /** File size in bytes */
  size: number;
  /** Public URL to access the file */
  url: string;
  /** Thumbnail URL (for images) */
  thumbnailUrl?: string;
  /** Additional server-side metadata */
  metadata?: Record<string, unknown>;
}

/**
 * A `{ $ref: n }` placeholder inside a {@link BatchTransactionOperation}'s
 * `data`. Resolves to the id created by operation `n` (which must appear
 * earlier in the same batch) — used to link a child to a parent created in
 * the same transaction (master-detail create).
 */
export interface BatchRef {
  $ref: number;
}

/**
 * One operation in a cross-object transactional batch. Field names match the
 * server contract of `POST /api/v1/batch` (objectstack-ai/objectstack#1604 /
 * ADR-0034 item 4).
 *
 * This is the DataSource-level, object-aware shape consumed by
 * {@link DataSource.batchTransaction}.
 */
export interface BatchTransactionOperation {
  /** Target object/table name. */
  object: string;
  /** Operation to perform — defaults to `'create'` when omitted. */
  action?: 'create' | 'update' | 'delete';
  /** Target record id — required for `update` and `delete`. */
  id?: string;
  /**
   * Write payload for `create`/`update`. A value may be a
   * `{ $ref: <earlier op index> }` placeholder (see {@link BatchRef}).
   */
  data?: Record<string, any>;
  /**
   * `update` / `delete` only: the version token of the record as the caller
   * read it (its `updated_at`), the batch's form of `update(..., { ifMatch })`.
   * On a server batch, a stale token refuses the WHOLE batch with
   * `409 CONCURRENT_UPDATE` and nothing is written; under the client-side
   * per-record emulation, updates and deletes before the refused one have
   * already been written. The refusal names the operation
   * (`details.failedOperation.index`) and the record's `currentVersion`. Omit
   * for an unguarded write. The server refuses it on a `create`.
   */
  expectedVersion?: string;
}

/**
 * One save that may be sent more than once and is stored once. A form holds
 * one from its opening until a save is confirmed, and passes it to every
 * attempt. Made by `newRepeatableSave` in `@object-ui/core`; the data source
 * writes both fields.
 */
export interface RepeatableSave {
  /** The name the server knows this save by. New after each confirmed save. */
  key: string;
  /**
   * What was sent under `key` and never answered, oldest first. Any of them may
   * be stored.
   */
  unconfirmed: BatchTransactionOperation[][];
}

/** Options of {@link DataSource.batchTransaction}. */
export interface BatchTransactionOptions {
  /** The save this call belongs to, when it may be tried again after it failed. */
  save?: RepeatableSave;
  /** The answer was lost, and the data source now asks the server whether it was stored. */
  onConfirming?: () => void;
}

/**
 * Universal data source interface.
 * This is the core abstraction that makes Object UI backend-agnostic.
 * 
 * Implementations can connect to:
 * - REST APIs
 * - GraphQL endpoints
 * - ObjectQL servers
 * - Firebase/Supabase
 * - Local arrays/JSON
 * - Any data source
 * 
 * @template T - The data type
 * 
 * @example
 * ```typescript
 * class RestDataSource implements DataSource<User> {
 *   async find(resource, params) {
 *     const response = await fetch(`/api/${resource}?${buildQuery(params)}`);
 *     return response.json();
 *   }
 *   // ... other methods
 * }
 * ```
 */
/**
 * A single record hit returned by the platform's global search endpoint
 * (`GET /api/v1/search`). The backend's registered search service ranks these
 * across every searchable object the caller can see, so the returned ordering
 * is authoritative (best match first).
 */
export interface GlobalSearchHit {
  /** Object/table the record belongs to (e.g. `crm_account`). */
  object: string;
  /** Stable record identifier. */
  id: string;
  /** Server-resolved display title for the record, when provided. */
  title?: string;
  /** Optional highlighted/context snippet describing why it matched. */
  snippet?: string;
  /** The (partial) record payload, when the server includes it. */
  record?: Record<string, any>;
}

/**
 * Result of a {@link DataSource.searchAll} call — the query echoed back plus
 * the ranked cross-object hits.
 */
export interface GlobalSearchResult {
  /** The query string the server actually ran. */
  query: string;
  /** Ranked record hits across all searchable objects. */
  hits: GlobalSearchHit[];
}

/**
 * Outcome of a {@link DataSource.deleteView} delete against ONE of a view's two
 * homes — the pending draft, or the published overlay (objectui#4479).
 */
export interface ViewHomeDeleteOutcome {
  /**
   * True when this home held a row and the server removed it. False is the
   * "there was nothing here" answer, which is a success, not a failure: the
   * framework reports a missing home as a 200 carrying `reset:false`.
   */
  removed: boolean;
  /** The server receipt's `reset` flag, when it sent one. */
  reset?: boolean;
  /** The server receipt's human-readable message, when it sent one. */
  message?: string;
}

/**
 * Receipt for {@link DataSource.deleteView} (objectui#4479, moved here by
 * objectui#4564).
 *
 * The per-home fields are ADDITIVE over the original `{ deleted: boolean }`:
 * a caller that only reads `deleted` is unaffected, and one that needs to tell
 * "draft gone, overlay left" from "both gone" now can.
 *
 * Declared HERE rather than in the adapter that first returned it, because the
 * dependency runs `@object-ui/data-objectstack` -> `@object-ui/types` and never
 * the other way. While the shape lived downstream, the interface could only
 * declare the narrow `{ deleted: boolean }`, and a consumer reaching an adapter
 * THROUGH `DataSource` was handed a type that had already discarded the
 * per-home outcomes — the adapter's wider return being assignable to the
 * narrower declaration is what kept that silent (objectui#4564).
 */
export interface DeleteViewResult {
  /**
   * True only when no home is left serving the view AND at least one home
   * actually held a row. A view that existed in neither home answers `false`
   * — the same answer that shape has always given.
   */
  deleted: boolean;
  /** Outcome against the pending draft (`?state=draft`). */
  draft?: ViewHomeDeleteOutcome;
  /** Outcome against the published overlay. */
  published?: ViewHomeDeleteOutcome;
}

/**
 * The record-scoped field projection (`GET /data/{object}/{id}/field-access`,
 * `GetRecordFieldAccessResponse` in `@objectstack/spec`), as
 * {@link DataSource.getRecordFieldAccess} returns it.
 */
export interface RecordFieldAccess {
  /** Object name. */
  object: string;
  /** The record the projection was judged on. */
  recordId: string;
  /** Fields the caller may read on the object; reads are judged row-blind. */
  readable: string[];
  /**
   * Fields the caller may write on this record, as field-level security
   * judges an update of the stored row. The object grant, the record's
   * row-level write scope (see `writable`) and a field's own rules
   * (readonly, computed types) are not part of it.
   */
  editable: string[];
  /**
   * Whether the caller may update this record at all, judged by the write
   * gate on the stored row: the object grant, record sharing and ownership,
   * row-level security. `false` means an edit of this record is refused
   * whole, whatever `editable` lists. `true` does not promise that a save
   * succeeds: a pending approval that locks the record has its own reader
   * (the approvals record lock), and validation is judged on the values
   * sent. Absent from a server that predates the verdict.
   */
  writable?: boolean;
}

/** A record-grained operation a record page's header asks a verdict for. */
export type RecordPageOperation = RecordPageExplainOperation;

// The comment threads read a list page's comments column asks
// (`POST /api/v1/comments/threads/query`, objectstack#39085): the spec's shapes.
export type {
  CommentThreadsQueryRequest,
  CommentThreadsQueryResponse,
} from '@objectstack/spec/api';

// What a record page asks when it opens (`POST /data/{object}/{id}/page`) and
// the refusal a replaced read answers are the spec's own shapes.
export type {
  RecordPagePartRefusal,
  RecordPageRelatedRequest,
  RecordPageRequest,
} from '@objectstack/spec/api';

/**
 * The answer to {@link RecordPageRequest} (`RecordPageResponse` in
 * `@objectstack/spec`): each part is what the read it replaces answers the same
 * caller, or that read's refusal.
 */
export interface RecordPagePayload {
  object: string;
  id: string;
  record: Record<string, any>;
  related: Array<{
    object: string;
    field: string;
    total?: number;
    records?: Record<string, any>[];
    error?: RecordPagePartRefusal;
  }>;
  fieldAccess?: RecordFieldAccess | { error: RecordPagePartRefusal };
  explain?: Partial<Record<RecordPageOperation, unknown>>;
  /**
   * The record's approval requests and its lock: whether a locking approval
   * holds the record, and — on a locked record only — which one, as
   * `GET /approvals/records/{object}/{id}/lock` answers it: `record` (its own
   * approval) or `master` (the master of a master-detail line; it wins when
   * both hold). `lockSource` is absent on an unlocked record, and on a locked
   * one whose service names no kind. `lock` is null when the deployment
   * answers no lock.
   */
  approvals?:
    | { requests: Record<string, any>[]; lock: { locked: boolean; lockSource?: 'record' | 'master' } | null }
    | { error: RecordPagePartRefusal };
  /**
   * The record's data lock, exactly as `GET /data/{object}/{id}/lock` answers
   * the caller (`RecordLockSchema`, ADR-0162 D9): `locked`, and on a locked
   * record `lockSource` and `lockReason` (`closed_state` wins when both hold),
   * or that read's refusal (`501` where the data engine has no lock read).
   * Asked by `dataLock: true`; the approval part's own `lock` is a different
   * read.
   */
  dataLock?: RecordLock | { error: RecordPagePartRefusal };
  /**
   * What lets the caller read this record (`RecordPageReadBasisSchema`,
   * objectstack#46763): `own`, a right of their own, or `approval_step`, only a
   * pending approval step that waits on them, which opens the decision and no
   * other write; or that question's refusal. Asked by `readBasis: true`.
   */
  readBasis?: RecordPageReadBasis | { error: RecordPagePartRefusal };
  /**
   * The record's comment thread and those comments' reactions
   * (objectstack#28470), or the comment read's refusal. The reactions carry
   * their own refusal, which leaves the comments answered.
   */
  discussion?:
    | {
        comments: Record<string, any>[];
        reactions: { records: Record<string, any>[] } | { error: RecordPagePartRefusal };
      }
    | { error: RecordPagePartRefusal };
  /** The record's newest activity rows and their count, or their read's refusal (objectstack#28470). */
  activity?: { total: number; records: Record<string, any>[] } | { error: RecordPagePartRefusal };
  /** The record's newest attachments and their count, or their read's refusal (objectstack#28470). */
  attachments?: { total: number; records: Record<string, any>[] } | { error: RecordPagePartRefusal };
  /**
   * The size of the record's 动态 stream over the sources the request named
   * (objectstack#28737), or the refusal of a comment or activity read. The
   * total counts the sources' rows, so it is an upper bound of the entries the
   * 动态 panel draws, not their number: the panel draws fewer where its
   * `showCompleted` / `types` configuration filters entries out, and where a
   * ledger row has no displayable diff and so draws no entry.
   */
  timeline?: { total: number } | { error: RecordPagePartRefusal };
}

/**
 * The backend-agnostic data contract every adapter implements.
 *
 * ## One rule for record ids: a record id is a `string`
 *
 * An id parameter on this interface is a `string`, never `string | number`,
 * because `@objectstack/spec` declares every record door as `z.string()`. An
 * adapter for a backend whose primary keys are numeric converts at its OWN
 * boundary, in one typed place, rather than widening this contract for every
 * caller. **All five doors say it**, and there is ⛔ no exception to go
 * looking for: a reader who meets one method has learned the rule for all of
 * them. `update` narrowed at objectui#9333; `delete`, `bulkUpdate` and
 * `bulkDelete` at objectui#9712; `findOne` — the last door, and the only one
 * with call sites to pay for — at objectui#9511.
 *
 * ## Why `findOne` cost more than the other four
 *
 * Kept because the SHAPE of the cost is the reusable part, not the repair.
 * `delete`, `bulkUpdate` and `bulkDelete` had ZERO in-tree call sites to
 * change. `findOne`'s readers are AUTHORABLE metadata keys, so narrowing it
 * narrowed an accept set that authors write by hand:
 *
 * - `ObjectFormSchema.recordId`, `DetailViewSchema.resourceId` and
 *   `DetailSchema.resourceId` each moved on BOTH published faces — the
 *   TypeScript declaration and the hand-written zod mirror. A declaration
 *   alone would not have been enough: it does not run at parse time, so the
 *   mirror is the only face that can refuse an authored number.
 * - `DrawerForm`, `ModalForm`, `SplitForm`, `TabbedForm` and `WizardForm`
 *   followed on their own TypeScript-only faces, which carry no zod mirror and
 *   no registered node type. They had to move together with the key above:
 *   `ObjectForm` BUILDS all five of those schemas from its own (authorable)
 *   `ObjectFormSchema`, so narrowing one without the others only relocates the
 *   refusal onto the hand-off site.
 *
 * ⇒ an author who wrote `resourceId: 42` is refused AT PARSE with the quoted
 * form prescribed in the message; ⛔ nothing converts it silently, in either
 * direction. Ruled as one rule with no exception — director batch #195 item 1,
 * letter A on objectui#9511, standing on batch #136 item 5 letter B.
 *
 * ⚠️ Narrowing a parameter here does NOT reach implementors — TypeScript
 * compares method parameters bivariantly, so an adapter that still declares
 * `string | number` continues to satisfy this interface. The rule binds
 * CALLERS; adapters are asked to honour it, not forced to by the checker.
 */
export interface DataSource<T = any> {
  /**
   * Fetch multiple records.
   *
   * @param resource - Resource name (e.g., 'users', 'posts')
   * @param params - Query parameters
   * @returns Promise resolving to query result
   */
  find(resource: string, params?: QueryParams): Promise<QueryResult<T>>;

  /**
   * Full-text search across every object the caller can see, in a single
   * round-trip. Backed by the platform's global search endpoint
   * (`GET /api/v1/search?q=`), which is served by the registered search
   * service (e.g. the pinyin full-text plugin) and ranks hits across objects.
   *
   * This is intentionally distinct from `find(resource, { $search })`, which
   * runs a *per-object* metadata-driven search: the global endpoint consults
   * the search index and can surface records the per-object path misses. Global
   * affordances — the ⌘K command palette, the search page — should prefer this
   * and fall back to a per-object `find` fanout only when it is absent.
   *
   * Optional: adapters without a global search endpoint may omit it.
   *
   * @param query - Raw search term (the adapter trims/encodes it).
   * @param options - Optional caps: `limit` (max total hits) and `objects`
   *   (restrict the search to a whitelist of object names).
   * @returns Ranked hits across objects.
   */
  searchAll?(
    query: string,
    options?: { limit?: number; objects?: string[] },
  ): Promise<GlobalSearchResult>;

  /**
   * Fetch a single record by ID.
   *
   * @param resource - Resource name
   * @param id - Record identifier. A `string`, per the one record-id rule on
   *   {@link DataSource} — the last door to adopt it (objectui#9511). A
   *   backend whose primary keys are numeric converts at its own adapter
   *   boundary, ⛔ not here and ⛔ not at each caller.
   * @param params - Additional query parameters
   * @returns Promise resolving to the record or null
   */
  findOne(resource: string, id: string, params?: QueryParams): Promise<T | null>;

  /**
   * Create a new record.
   * 
   * @param resource - Resource name
   * @param data - Record data
   * @returns Promise resolving to the created record
   */
  create(resource: string, data: Partial<T>): Promise<T>;

  /**
   * Update an existing record.
   *
   * @param resource - Resource name
   * @param id - Record identifier. A `string`, as `@objectstack/spec` declares
   *   every record door; an adapter for a backend whose primary keys are
   *   numeric maps at its own boundary rather than widening this contract for
   *   every caller (objectui#9333).
   * @param data - Updated data (partial)
   * @param opts - Optional write options. Pass `opts.ifMatch` to enable
   *   Optimistic Concurrency Control: the implementation forwards the
   *   token (typically the `updated_at` value the caller previously read)
   *   to the server. On a mismatch the adapter rejects with a
   *   `ConcurrentUpdateError` (HTTP 409) so the UI can surface a
   *   conflict-resolution flow. Adapters that don't support OCC may
   *   ignore the option.
   * @returns Promise resolving to the updated record
   */
  update(
    resource: string,
    id: string,
    data: Partial<T>,
    opts?: { ifMatch?: string },
  ): Promise<T>;

  /**
   * Delete a record.
   *
   * @param resource - Resource name
   * @param id - Record identifier. A `string` — see the record-id rule on
   *   {@link DataSource} (objectui#9511).
   * @param opts - Optional write options — see {@link update} for `ifMatch`.
   *   `opts.onRecycleBinEntry` is told the id of the recycle-bin entry the
   *   delete wrote (ADR-0148), once the server answers it; it is not called
   *   when the delete wrote none (a platform object, a server with no recycle
   *   bin). Pass that id to {@link restoreRecycleBinEntry} to undo the delete.
   *   Adapters whose backend has no recycle bin never call it.
   * @returns Promise resolving to true if successful
   */
  delete(
    resource: string,
    id: string,
    opts?: { ifMatch?: string; onRecycleBinEntry?: (entryId: string) => void },
  ): Promise<boolean>;

  /**
   * Restore one recycle-bin entry of `resource` (optional, ADR-0148): its
   * records are written back under their original ids. It is a restore, never
   * a create. A refusal rejects with the server's error, whose `code` names
   * the reason (`RESTORE_UNIQUE_VALUE_TAKEN`, `RESTORE_PARENT_PURGED`,
   * `RESTORE_PACKAGE_UNINSTALLED`, `RESTORE_PARENT_IN_RECYCLE_BIN`, …).
   * Absent on an adapter whose backend has no recycle bin.
   *
   * @param resource - The object the entry belongs to
   * @param entryId - The entry id `delete`'s `onRecycleBinEntry` was told
   */
  restoreRecycleBinEntry?(resource: string, entryId: string): Promise<unknown>;

  /**
   * Execute a bulk operation (optional).
   * 
   * @param resource - Resource name
   * @param operation - Operation type
   * @param data - Bulk data
   * @returns Promise resolving to operation result
   */
  bulk?(resource: string, operation: 'create' | 'update' | 'delete', data: Partial<T>[]): Promise<T[]>;

  /**
   * Apply the **same** patch to many records in a single round-trip.
   *
   * This is the "Slack mark-all-as-read" / "Linear archive selection"
   * pattern: one logical operation, N targets, identical body. Adapters
   * that support a server-side bulk-update primitive should issue one
   * HTTP request; adapters without bulk support may fall back to a
   * sequential per-id loop (callers should not assume atomicity).
   *
   * Per-row failures (e.g. RLS-rejected, validation errors) are tolerated
   * when the adapter supports it; total errors throw.
   *
   * The result is EITHER a plain count of updated rows OR a
   * {@link BulkWriteResult}, which adds each failed record's id and the
   * server's reason (objectui#13442). An adapter whose server reports
   * per-row outcomes should return the {@link BulkWriteResult}: with only a
   * count, a caller can say how many rows failed but not which ones or why,
   * and is pushed onto a slow per-row path to find out. An adapter that has
   * only a count keeps returning the number. Callers accept both.
   *
   * @param resource - Object/table name
   * @param ids - Target record ids. Each a `string` — see the record-id rule
   *   on {@link DataSource} (objectui#9511).
   * @param patch - Field updates applied uniformly to every id
   * @returns The rows reported as updated: a count, or a
   *   {@link BulkWriteResult} that also names each failed id
   */
  bulkUpdate?(
    resource: string,
    ids: ReadonlyArray<string>,
    patch: Partial<T>,
  ): Promise<number | BulkWriteResult>;

  /**
   * Update many records, each with its OWN patch, in as few requests as the
   * server takes (objectstack#45404): a block of cells pasted into a list.
   * {@link bulkUpdate} is the same patch for every id and answers no record.
   *
   * Each record stands alone: one that is refused leaves the others written.
   * A record with an `ifMatch` is written only while it is still at that
   * version, as {@link update}'s is; one that has moved on is an outcome with
   * the code `CONCURRENT_UPDATE`, never a rejection.
   *
   * @param resource - Object/table name
   * @param records - The records to update, each with its fields. Name a record
   *   once: a second entry for it is judged against what the first one wrote.
   * @returns One {@link RecordUpdateOutcome} per record, in the order asked. A
   *   request that failed as a whole is the outcome of each record it carried.
   */
  updateRecords?(
    resource: string,
    records: ReadonlyArray<RecordUpdate<T>>,
  ): Promise<RecordUpdateOutcome<T>[]>;

  /**
   * Bulk delete multiple records by id in a single server call.
   *
   * Symmetric counterpart to `bulkUpdate` — collapses a "delete N rows"
   * intent into 1 HTTP request. Adapters that support a server-side
   * delete primitive should issue one DELETE call; adapters without
   * bulk support may fall back to a sequential per-id loop (callers
   * should not assume atomicity).
   *
   * Per-row failures (e.g. RLS-rejected, foreign-key constraint) are
   * tolerated when the adapter supports it; total errors throw.
   *
   * Returns a count or a {@link BulkWriteResult}, on the same terms as
   * {@link bulkUpdate}.
   *
   * @param resource - Object/table name
   * @param ids - Target record ids. Each a `string` — see the record-id rule
   *   on {@link DataSource} (objectui#9511).
   * @returns The rows reported as deleted: a count, or a
   *   {@link BulkWriteResult} that also names each failed id
   */
  bulkDelete?(
    resource: string,
    ids: ReadonlyArray<string>,
  ): Promise<number | BulkWriteResult>;

  /**
   * Atomically persist an ordered set of cross-object operations (optional).
   *
   * Contract: **either every operation commits or none do**. `results` is
   * index-aligned with `operations` — a create/update echoes the written
   * record, a delete echoes `true`. A field value inside an op's `data` may
   * be a `{ $ref: <earlier op index> }` placeholder (see {@link BatchRef})
   * that resolves to the id produced by that earlier operation, so a child
   * row can reference a parent created in the SAME batch (master-detail).
   *
   * Backends with a transactional batch endpoint should issue one server
   * call (true atomicity). Adapters WITHOUT server-side atomicity must still
   * implement this method by emulating it client-side with best-effort
   * compensation — see `emulateBatchTransaction` in `@object-ui/core`.
   * Callers may therefore assume this method always saves, but only a
   * server-backed implementation is genuinely atomic.
   *
   * An implementation whose server stores a save once per key repeats it by
   * itself after an answer that was lost, and may then reject with
   * `SaveNotConfirmedError` or `SaveAlreadyStoredError` (`@object-ui/core`).
   * One whose server does not, ignores `options`.
   *
   * @param operations - Ordered cross-object operations
   * @param options - The save this call belongs to
   * @returns `{ results }` index-aligned with `operations`
   */
  batchTransaction?(
    operations: BatchTransactionOperation[],
    options?: BatchTransactionOptions,
  ): Promise<{ results: any[] }>;

  /**
   * Cancel (recall) the active pending approval request for a record.
   * Returns the recalled request id and final status. Throws when no
   * pending request exists or when the caller is not the submitter.
   *
   * `incomplete`: the request is recalled, and the steps its flow takes after a
   * recall did not all run, so the person is to be told (objectstack#48354).
   *
   * Optional — adapters that don't speak to an approvals service can omit it.
   */
  cancelPendingApproval?(
    objectName: string,
    recordId: string,
  ): Promise<{ requestId: string; status: string; incomplete?: boolean }>;

  /**
   * The field projection of ONE stored record (objectstack#26594): which
   * fields the caller may read, and may write on THIS record as field-level
   * security judges an update of its stored row — so a field permission whose
   * `when` names only some rows locks the field only on those rows. The
   * record form's edit dialog reads it through `RecordFieldAccessScope`
   * (`@object-ui/permissions`).
   *
   * `null` means no answer: the record is absent or hidden from the caller,
   * or the server offers no record-scoped projection. The caller then keeps
   * the row-blind answer `/auth/me/permissions` gives.
   *
   * Optional — adapters that don't speak to an ObjectStack server can omit it.
   */
  getRecordFieldAccess?(resource: string, id: string): Promise<RecordFieldAccess | null>;

  /**
   * Everything a record page asks of the server when it opens, in ONE read
   * (objectstack#27627): the record, each related list's count and first rows,
   * the field projection, the header's access verdicts and the approval state.
   * Every part passes the permission, row-level and field-level filters of the
   * read it replaces.
   *
   * `null` when the record is absent or hidden from the caller, as
   * {@link findOne} answers it. A refused read is thrown.
   *
   * Optional — adapters that don't speak to an ObjectStack server omit it, and
   * the page then asks each part on its own.
   */
  getRecordPage?(resource: string, id: string, request: RecordPageRequest): Promise<RecordPagePayload | null>;

  /**
   * Start {@link getRecordPage} for a record the reader is likely to open next
   * (the previous / next record of a stepper, the row a list reader presses
   * or rests on), so its open is served from the answer already on its way.
   * Fire-and-forget; a later `getRecordPage` with the same arguments takes it,
   * and a write to the object drops it.
   *
   * An adapter may answer a promise that settles, never rejecting, once the
   * read has answered either way (objectstack#42428): a caller that limits
   * how many it keeps on the wire waits on it. One that answers nothing gives
   * such a caller no way to tell, and the caller treats each ask as settled.
   */
  prefetchRecordPage?(resource: string, id: string, request: RecordPageRequest): void | Promise<void>;

  /**
   * The last few list answers this data source holds, so a list the reader
   * returns to shows its rows at once while it reads them again
   * (objectstack#43826). See {@link HeldListReads}.
   *
   * Optional: a list over a data source without it loads as a first visit does.
   */
  readonly heldListReads?: HeldListReads;

  /**
   * One page of the comment threads on the records a list filter selects
   * (objectstack#39085): `POST /api/v1/comments/threads/query`, its request
   * and answer the spec's `CommentThreadsQueryRequest` /
   * `CommentThreadsQueryResponse`. The object's own read plans the records,
   * as the caller, from the filter the request carries — any filter `find`
   * takes as `$filter`, which the source normalises exactly as `find` does,
   * so one stored filter selects the same records on both reads — and the
   * answer names no thread on a record the caller cannot open.
   *
   * A refused or failed read is thrown, as a read's: the caller tells a
   * server that does not mount the route (`404`, `501`) and a filter it
   * cannot lower (`400`) from a refusal (`401` / `403`) and a failure.
   *
   * Optional, and presence is the capability: a list page offers its
   * comments column only over a data source that declares it. A source that
   * cannot plan the caller's read leaves it undeclared rather than answer
   * part of the view.
   */
  queryCommentThreads?(request: CommentThreadsQueryRequest): Promise<CommentThreadsQueryResponse>;

  /**
   * Get object schema/metadata.
   * Used by ObjectQL-aware components to auto-generate UI from object metadata.
   * Required for all DataSource implementations to support schema-aware components.
   * 
   * @param objectName - Object name
   * @returns Promise resolving to the object schema
   */
  getObjectSchema(objectName: string): Promise<any>;

  /**
   * What {@link getObjectSchema} would answer, when it is in hand now: no
   * request, and `undefined` when it is not. A list asks it for the objects its
   * lookups point at, and asks for whole related records while it answers
   * `undefined`. Optional: without it every related record is asked for whole.
   */
  peekObjectSchema?(objectName: string): unknown;

  /**
   * List the platform's registered objects (lightweight `{ name, label }`
   * headers) for object-picker widgets — e.g. a sharing rule's `object-ref`
   * field. Backed by the metadata-registry list endpoint, so it includes both
   * code- and DB-defined objects. Optional: adapters that can't enumerate
   * objects may omit it, and callers should fall back gracefully (e.g. query
   * the metadata object) when it is absent. `isSystem` is `true` on an object
   * the registry marks as the platform's own, so a picker can offer the app's
   * objects first.
   */
  getObjects?(): Promise<Array<{ name: string; label?: string; isSystem?: true }>>;

  /**
   * List the items one metadata registry type declares (lightweight
   * `{ name, label }` headers) for a record-form field that names a registry
   * item by name (objectui#7611): the `position-ref` and `permission-ref`
   * field widgets. Backed by the registry's list route for that type,
   * `GET /api/v1/meta/:type`, so it answers the declared items and the
   * environment-authored ones alike (ADR-0131 D3).
   *
   * An empty array means "the registry declares no item of this type" and is
   * AUTHORITATIVE, so a failure MUST reject, never resolve `[]`: the widget
   * renders a failed load as a failure, and an empty list as an empty
   * catalog. That is the contract {@link getObjects} does not keep, which is
   * why this is a separate member and not a generalisation of it.
   *
   * Optional: an adapter that cannot enumerate a registry omits it, and the
   * widget then takes a typed name.
   *
   * `packageId` (objectstack#32770, ADR-0150 D4) is the package the registry
   * served the item under — the item's `_packageId`, VERBATIM, overlay
   * sentinel included — when the answer carries one, and absent otherwise.
   * The registry serves one item per `(package, name)`, so two items of one
   * name are two holders of it, and `permission-ref` lists one option per
   * holder. An adapter that does not report it gives every item one holder,
   * which is what the widget showed before the member existed.
   *
   * @param type - The registry type (`position`, `permission`)
   * @throws on transport, permission or envelope failure — do NOT resolve `[]`
   */
  listMetadataItems?(type: string): Promise<Array<{ name: string; label?: string; packageId?: string }>>;

  /**
   * Who carries one capability: the permission sets that grant it, and the
   * positions that grant one of those sets, as they are in force (the
   * organization's adjustment of an app's set included). `position-ref` and
   * `permission-ref` ask it to say, before a save, that the picked name gives
   * administrator-level access.
   *
   * `packageId` is the holder of the set, as {@link listMetadataItems} serves it.
   *
   * Optional and informational: an adapter that cannot answer omits it, and a
   * failure rejects. The widget then shows no notice; the pick and the save
   * are unaffected either way.
   */
  listCapabilityCarriers?(capability: string): Promise<{
    permissionSets: Array<{ name: string; packageId?: string }>;
    positions: string[];
  }>;

  /**
   * Get a view definition for an object.
   * Used by view components to render server-defined UI configurations.
   * Optional — implementations may return null to fall back to static config.
   * 
   * @param objectName - Object name
   * @param viewId - View identifier (e.g., 'all', 'active', 'my_records')
   * @returns Promise resolving to the view definition or null
   */
  getView?(objectName: string, viewId: string): Promise<any | null>;

  /**
   * Batch-fetch all persisted view overrides for an object in one call.
   *
   * Optional companion to {@link getView} that returns a `{viewName: override}`
   * map instead of fetching each view individually. Adapters should implement
   * this when the underlying transport can enumerate the view namespace in one
   * request. When not implemented, callers fall back to per-view
   * {@link getView}.
   *
   * TWO CONTRACT TERMS, and they are not the same value (objectui#3774):
   *
   * - The map MUST be keyed by the SAME view identity the view writes
   *   ({@link createView}, {@link updateView}) persist under and {@link getView}
   *   reads back by. An implementation that enumerates a different key space
   *   than the one it writes to answers `{}` forever, and every saved
   *   preference reads back as "didn't save".
   * - An empty map means "no overrides exist" and is AUTHORITATIVE — callers
   *   may trust it and skip the per-view reads. A failure MUST therefore
   *   REJECT, never resolve to `{}`: swallowing it into an empty map is
   *   indistinguishable from the authoritative answer, which silently disables
   *   the caller's per-view fallback instead of triggering it.
   *
   * @param objectName - Object name (e.g. 'lead')
   * @returns Promise resolving to a map of view name → override config
   * @throws on transport/permission failure — do NOT resolve `{}` instead
   */
  listViewOverrides?(objectName: string): Promise<Record<string, any>>;

  /**
   * List user-created overlay views for an object (ADR-0005 metadata
   * customization overlay). Returns view specs (not physical sys_view
   * records). Implementations route to
   * `GET /api/v1/meta/view` and filter client-side by `data.object`.
   *
   * `options.previewDrafts` (ADR-0037): when true, read the draft-overlaid
   * world — pending drafts win by name and draft-only views surface (tagged
   * `_draft`) — so a view just created via "Add View" is visible before it is
   * published. Omitted/false reads published views only.
   */
  listViews?(objectName: string, options?: { previewDrafts?: boolean }): Promise<any[]>;

  /**
   * Create a new overlay view. The view's `name` field is the stable
   * identifier; if omitted, a unique snake_case name is generated.
   * Routes to `PUT /api/v1/meta/view/:name`.
   */
  createView?(objectName: string, spec: Record<string, any>): Promise<Record<string, any> | void>;

  /**
   * Apply a partial update to an overlay view (read-merge-write because
   * overlay rows store the full view document). Routes to
   * `PUT /api/v1/meta/view/:name`.
   */
  updateView?(objectName: string, viewName: string, partial: Record<string, any>): Promise<Record<string, any> | void>;

  /**
   * Delete an overlay view. Routes to `DELETE /api/v1/meta/view/:name`,
   * which resets to the artifact default if one exists or removes the
   * overlay entirely if it was a user-created view.
   *
   * A view has TWO homes — the pending per-item draft (`?state=draft`) and the
   * published overlay — and "remove this view" is satisfied only when neither
   * is left serving it (objectui#4479). The receipt is
   * {@link DeleteViewResult}: `deleted` is the unchanged single-bit answer, and
   * the optional per-home outcomes let a caller tell a partial result ("draft
   * gone, overlay left") from a complete one instead of having it rounded up.
   * Implementations that address only one home report the other absent.
   */
  deleteView?(objectName: string, viewName: string): Promise<DeleteViewResult>;


  /**
   * Get an application definition by name or ID.
   * Used by app shells to render server-defined navigation, branding, and layout.
   * Optional — implementations may return null to fall back to static config.
   * 
   * @param appId - Application identifier
   * @returns Promise resolving to the app definition or null
   */
  getApp?(appId: string): Promise<any | null>;

  /**
   * Get a page definition by name or ID.
   * Used by page renderers to fetch server-defined page layouts.
   * Optional — implementations may return null to fall back to static config.
   *
   * @param pageId - Page identifier (e.g., 'home', 'settings', 'onboarding')
   * @returns Promise resolving to the page definition or null
   */
  getPage?(pageId: string): Promise<any | null>;

  /**
   * Get a semantic-layer dataset definition by name (ADR-0021), the document
   * `GET /api/v1/meta/dataset/:name` serves.
   *
   * A dataset-bound dashboard widget learns its base object (`Dataset.object`)
   * only from here before its first query: the dashboard filter bar reads the
   * object's field definitions to decide how a filter on a field holding
   * several values (`multiple: true`, `multiselect`, …) is lowered, since the
   * server refuses `=` / `$in` on such a field.
   *
   * `options.callerPackage` is the READER's package (ADR-0150 D3), the one the
   * dataset query names: the dataset name resolves from it.
   *
   * Resolves `null` when no dataset of that name is served. A failure
   * (transport, permission, an ambiguous name) REJECTS, so a caller can tell
   * "no such dataset" from "could not read it".
   *
   * Optional: an adapter without it leaves the dashboard lowering filters
   * without the field definition, which the dashboard reports per filter.
   *
   * @param datasetName - Dataset name (what a widget's `dataset` stores)
   * @throws on transport, permission or envelope failure — do NOT resolve `null`
   */
  getDataset?(datasetName: string, options?: { callerPackage?: string }): Promise<Dataset | null>;

  /**
   * Upload a single file to a resource.
   * Optional — only supported by data sources with file storage integration.
   *
   * @param resource - Resource name
   * @param file - File or Blob to upload
   * @param options - Upload options (recordId, fieldName, metadata)
   * @returns Promise resolving to the upload result
   */
  uploadFile?(
    resource: string,
    file: File | Blob,
    options?: {
      recordId?: string;
      fieldName?: string;
      metadata?: Record<string, unknown>;
      onProgress?: (percent: number) => void;
    },
  ): Promise<FileUploadResult>;

  /**
   * Upload multiple files to a resource.
   * Optional — only supported by data sources with file storage integration.
   *
   * @param resource - Resource name
   * @param files - Array of Files or Blobs to upload
   * @param options - Upload options
   * @returns Promise resolving to array of upload results
   */
  uploadFiles?(
    resource: string,
    files: (File | Blob)[],
    options?: {
      recordId?: string;
      fieldName?: string;
      metadata?: Record<string, unknown>;
      onProgress?: (percent: number) => void;
    },
  ): Promise<FileUploadResult[]>;

  /**
   * Perform server-side aggregation on a resource.
   * Used by chart widgets to offload grouping/aggregation to the backend,
   * avoiding large data downloads.
   * Optional — when not implemented, chart components will fall back to
   * fetching all records via `find()` and aggregating client-side.
   *
   * @param resource - Resource name (e.g., 'opportunity')
   * @param params - Aggregation parameters (field, function, groupBy, filter)
   * @returns Promise resolving to aggregated results
   */
  aggregate?(resource: string, params: AggregateParams): Promise<AggregateResult[]>;

  /**
   * Answer a grouped list view's GROUP HEADER query (objectui#7189).
   *
   * `query` is what `compileListViewGroupQuery` (`@objectstack/spec/ui`)
   * compiles a grouped view into — an `EngineAggregateOptions` whose `groupBy`
   * is the grouping fields in nesting order and whose `aggregations` carry the
   * group count plus any per-group summary. The answer is one header row per
   * group, every grouped field under its own name holding the RAW stored value
   * (`null` for the empty group) and the group's TOTAL row count under
   * `count`. Those numbers are properties of the query, not of any fetched
   * page: that is the whole contract, and it is what lets a grouped grid show
   * every group with its true size and page the rows inside each one.
   *
   * Optional, and presence is the capability: a grid only asks a data source
   * that declares this member. A source that cannot answer it must leave it
   * undeclared rather than approximate it — a grouped grid that fetches its
   * own rows over such a source refuses grouping, naming this member, and
   * fetches no rows (objectui#10881). Rows a host hands in whole are still
   * grouped where they are.
   *
   * The same query with NO `groupBy` asks for the whole filtered set as ONE
   * header row: a flat grid whose rows are one page of more reads its column
   * footer's figures off that row, so they describe the rows the grid's count
   * counts rather than the page on screen (objectui#12081). A source that
   * answers grouped queries only may refuse it; the footer then says its
   * figure is the page's.
   *
   * ⛔ Not a second spelling of {@link aggregate}: that member takes the
   * analytics-shaped {@link AggregateParams} (one field, one function, one
   * `groupBy`) and may degrade to a client-side reduction; this one takes the
   * compiled header query verbatim and never degrades.
   *
   * A source that answers only PART of the groups (the platform cuts a
   * grouped read to a deployment's default page size) says so with
   * `hasMore: true` on the answer — see {@link ListViewGroupHeaderAnswer}. A
   * caller that reads the answer as the WHOLE set of groups (a total folded
   * over them, an absent group read as an empty one) must check it first.
   *
   * @param resource - Object name
   * @param query - The compiled header query (`EngineAggregateOptions`)
   * @returns One header row per group, as the platform answers it
   */
  queryGroupHeaders?(resource: string, query: EngineAggregateOptions): Promise<ListViewGroupHeaderAnswer>;

  /**
   * Subscribe to mutation events.
   * When implemented, data-bound views (ListView, ObjectView) can auto-refresh
   * after any create/update/delete operation on relevant resources.
   *
   * @param callback - Invoked after each successful mutation
   * @returns Unsubscribe function to remove the listener
   *
   * @example
   * ```typescript
   * const unsub = dataSource.onMutation?.((event) => {
   *   if (event.resource === 'contacts') {
   *     refreshList();
   *   }
   * });
   * // later…
   * unsub?.();
   * ```
   */
  onMutation?(callback: (event: DataSourceMutationEvent<T>) => void): () => void;

  /**
   * Run `work` with this data source's {@link onMutation} events held back,
   * then deliver them coalesced once `work` settles (objectui#13442).
   *
   * A caller that writes many rows in a loop (a bulk action on its per-row
   * path, an undo that replays N updates) otherwise fires one event per row,
   * and every subscribed view refetches and re-renders once per event. On a
   * 100-row list that refetch storm, not the server, is what makes the run
   * slow. Held, the run costs one refresh per touched resource.
   *
   * Contract for implementations:
   *
   * - Writes run exactly as they would outside the scope. Only the delivery
   *   of their events is deferred.
   * - When `work` settles, resolved or rejected, the held events are
   *   delivered: per `(resource, type)` pair, the original event if only one
   *   was held, or ONE event naming just `resource` and `type` (no `id`, no
   *   `record`) if several were. A resource-level event already means "this
   *   resource's lists may be stale", which is the right refresh for a run.
   * - Scopes nest. Events are delivered when the outermost scope settles.
   * - The scope is not per caller: an unrelated write made while it is open
   *   is held too, and is delivered when the scope settles.
   *
   * Optional: without it, a caller runs `work` directly and every write
   * notifies as it lands.
   *
   * @param work - The writes to run. Its result is passed through.
   * @returns What `work` resolved to; rejects with what it rejected with
   */
  batchMutationEvents?<R>(work: () => Promise<R>): Promise<R>;

  /**
   * Synchronously download a server-streamed export of a resource.
   *
   * It resolves directly to the exported file as a `Blob`: the server streams
   * matching rows in the chosen
   * format (`csv` / `json` / `xlsx`), applies type-aware value formatting
   * (lookup → name, select → label, boolean → 是/否, dates formatted) and
   * enforces object / field / row permissions. Suited to interactive
   * "click Export → file downloads" flows up to the server's row cap (tens of
   * thousands of rows), with no client-side buffering of the full dataset
   * during generation.
   *
   * Optional — when not implemented, callers fall back to the client-side
   * export path (csv / json only, raw values, no type-aware formatting).
   *
   * @param resource - Resource name (e.g., 'account', 'opportunity')
   * @param request - Export request (format, fields, filter, sort, limit, …)
   * @returns Promise resolving to the exported file as a Blob.
   */
  exportDownload?(
    resource: string,
    request: ExportDownloadRequest,
  ): Promise<Blob>;

  /**
   * Bulk-import rows into an object in a single server call.
   *
   * Callers send **raw** spreadsheet values (CSV text or JSON row objects) plus
   * an optional `mapping` from source column → target field. The server coerces
   * every cell to its storage value from the object's field metadata (booleans,
   * numbers, dates→ISO, select label→code, lookup name→id), so the client does
   * NOT pre-convert special values. `writeMode` selects insert / update /
   * upsert (the latter two require `matchFields`); `dryRun` validates + previews
   * without persisting. The result carries per-row outcomes for an import
   * report + failed-row re-export.
   *
   * Optional — adapters without a server-side `/import` primitive may omit this
   * (the wizard falls back to a per-row `create` loop).
   *
   * @param resource - Object/table name
   * @param request - Import payload + options (see {@link ImportRequestOptions})
   * @returns Promise resolving to the aggregate + per-row import result
   */
  importRecords?(
    resource: string,
    request: ImportRequestOptions,
  ): Promise<ImportRecordsResult>;

  /**
   * Download the server's import template for a resource: the spreadsheet a
   * user fills in and uploads back through {@link importRecords}.
   *
   * The server owns the template (objectui#9600). It lists only the columns an
   * import can write for this caller, marks the required ones, and adds
   * dropdowns and fill-in instructions. A client-built copy would be a second
   * definition of those column rules. It resolves to the file (an xlsx
   * workbook) as a `Blob`; the caller triggers the browser download.
   *
   * The server judges this request like the import itself. The object must be
   * open for import, else it answers 405. The caller must be allowed to create
   * records of it, else it answers 403. Offer the template only to a user who
   * can create records of the object.
   *
   * The template's labels and dropdown values are written in the request's
   * locale, and the import accepts a translated label only in its own request's
   * locale. So an adapter sends this request in the same locale its
   * {@link importRecords} request uses.
   *
   * Optional, and there is no client-side fallback: when it is absent, no
   * template is offered. Feature-detect with
   * `typeof dataSource.downloadImportTemplate === 'function'`.
   *
   * @param resource - Object/table name
   * @param options.fields - The template's columns, in order, when the caller
   *   already fills one of them and wants a file without it (a related list's
   *   import fills the relationship field, objectstack#42538). The server takes
   *   a named list as sent, so it carries only columns an import can write.
   *   Left out, the server's own column rule decides.
   * @param options.mappingName - The saved mapping a file filled from this
   *   template is imported with: its columns are the mapping's. Not beside
   *   `fields`, which the server refuses.
   * @returns Promise resolving to the template file as a Blob.
   */
  downloadImportTemplate?(resource: string, options?: { fields?: readonly string[]; mappingName?: string }): Promise<Blob>;

  /**
   * Initiate an **asynchronous** import job — the large-file counterpart to
   * {@link importRecords}. The whole payload is posted once; the server persists
   * a job, returns immediately with a `jobId`, and processes rows in the
   * background (up to its row ceiling, typically 50,000). Callers poll
   * {@link getImportJobProgress} for live counters and
   * {@link getImportJobResults} for the capped per-row report.
   *
   * Optional — adapters whose backend lacks async import jobs omit this (the
   * wizard then keeps every file on the synchronous {@link importRecords} path).
   * Feature-detect with `typeof dataSource.createImportJob === 'function'`.
   *
   * @param resource - Object/table name
   * @param request - Same payload shape as {@link importRecords}
   * @returns Promise resolving to job tracking info ({ jobId, status, total, … })
   */
  createImportJob?(
    resource: string,
    request: ImportRequestOptions,
  ): Promise<CreateImportJobResult>;

  /**
   * Poll the progress of a previously-created import job.
   * Optional — required only if {@link createImportJob} is implemented.
   *
   * @param jobId - The job identifier returned by {@link createImportJob}.
   * @returns Promise resolving to current counters / terminal status.
   */
  getImportJobProgress?(jobId: string): Promise<ImportJobProgressInfo>;

  /**
   * Fetch the per-row results of an import job (server-capped; failures first).
   * Optional — required only if {@link createImportJob} is implemented.
   *
   * @param jobId - The job identifier.
   * @returns Progress fields plus `results` and a `resultsTruncated` flag.
   */
  getImportJobResults?(jobId: string): Promise<ImportJobResultsInfo>;

  /**
   * List recent import jobs (history), newest first.
   * Optional — implementations without a history endpoint omit this.
   *
   * @param options - Optional filters (object, status) + pagination.
   */
  listImportJobs?(options?: ListImportJobsOptions): Promise<ImportJobSummaryInfo[]>;

  /**
   * Cancel a pending/running import job (cooperative — the worker stops at its
   * next progress boundary). Optional; the UI hides Cancel when omitted.
   *
   * @param jobId - The job identifier to cancel.
   */
  cancelImportJob?(jobId: string): Promise<void>;

  /**
   * Logically roll back a finished import job: delete the records it created
   * and restore the records it updated to their pre-import field values.
   * Optional — only jobs the server captured an undo log for are undoable
   * (see {@link ImportJobProgressInfo.undoable}). The UI hides Undo when this
   * is omitted or the job reports `undoable: false`.
   *
   * @param jobId - The job identifier to undo.
   * @returns Counts of deleted / restored / failed reversal operations, and
   *   one `failures` entry per row the undo did not revert.
   */
  undoImportJob?(jobId: string): Promise<ImportJobUndoResult>;
}

/**
 * The lifecycle state of one client connection: a data adapter's link to its
 * server, or a realtime socket. `@object-ui/data-objectstack`'s adapter reports
 * it through `getConnectionState()` / `onConnectionStateChange`, and
 * `@object-ui/collaboration`'s `useRealtimeSubscription` returns it as
 * `connectionState`. Both packages re-export this one declaration under the
 * same name.
 *
 * `waking` is the data adapter's alone (objectstack#43217): the server answered
 * that its environment is still starting, and the adapter is sending the reads
 * again. A realtime socket never reports it.
 *
 * Declared here once (objectui#6349, batch 10). Those two packages each used to
 * declare the same states, and neither depends on the other, so the one
 * authority sits in this package, which both already depend on.
 */
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'waking' | 'error';

/**
 * How each incoming import row is committed against existing data. Imported from
 * `@objectstack/spec/api` at the top of this module.
 * - `insert` — always create a new record (default; ignores `matchFields`)
 * - `update` — update the record matched by `matchFields`; skip when none match
 * - `upsert` — update when matched, else create
 */

/**
 * A single source-column → target-field mapping with optional per-column
 * transform metadata. Mirrors the server's `FieldMappingEntry`.
 */
export interface ImportFieldMappingEntry {
  sourceField: string;
  targetField: string;
  transform?: 'none' | 'uppercase' | 'lowercase' | 'trim' | 'date_format' | 'lookup';
  defaultValue?: unknown;
  required?: boolean;
}

/**
 * Options + payload for {@link DataSource.importRecords}. Mirrors the server's
 * `ImportRequest` (`POST /api/v1/data/:object/import`).
 */
export interface ImportRequestOptions {
  /** Payload shape — inferred from `csv`/`rows` when omitted. */
  format?: 'csv' | 'json';
  /** CSV text (when `format = 'csv'`). */
  csv?: string;
  /** Row objects (when `format = 'json'`). */
  rows?: Array<Record<string, unknown>>;
  /** Source column → target field mapping (compact record or entry array). */
  mapping?: Record<string, string> | ImportFieldMappingEntry[];
  /**
   * Name of a registered `mapping` metadata artifact (objectstack-ai/objectstack#2611). When
   * set, the server resolves the mapping by name and applies its
   * fieldMapping pipeline (rename + transforms, strict projection); mutually
   * exclusive with the inline `mapping` rename above.
   */
  mappingName?: string;
  /** Validate + coerce every row without persisting. @default false */
  dryRun?: boolean;
  /** insert / update / upsert semantics. @default 'insert' */
  writeMode?: ImportWriteMode;
  /** Fields that identify an existing record (required for update/upsert). */
  matchFields?: string[];
  /** Fire triggers/hooks for each imported row (off by default for bulk). */
  runAutomations?: boolean;
  /** Import as established historical facts. Skips the `state_machine` rule so
   *  mid-lifecycle rows (already-closed tickets, closed_won deals) aren't rejected
   *  by `initialStates` (objectstack-ai/objectstack#3479), AND preserves the original audit timeline:
   *  a supplied `updated_at`/`updated_by` and business `readonly` fields are kept
   *  instead of stamped-now / stripped (objectstack-ai/objectstack#3493). @default false */
  treatAsHistorical?: boolean;
  /** Trim leading/trailing whitespace from string cells. @default true */
  trimWhitespace?: boolean;
  /** Strings treated as null/blank besides the empty string. */
  nullValues?: string[];
  /** Keep unmatched select values instead of failing the row. @default false */
  createMissingOptions?: boolean;
  /** Skip rows whose `matchFields` are blank. @default false */
  skipBlankMatchKey?: boolean;
}

/**
 * Outcome of one imported row — the server's own `ImportRowResult`, re-exported
 * by reference (objectstack#4115) rather than mirrored.
 *
 * The mirror it replaces declared `action` optional while the route's schema
 * makes it required, so the import report's outcome column was typed as
 * possibly-absent for a value that is always sent.
 */
export type { ImportRowResult } from '@objectstack/spec/api';

/**
 * Aggregate summary + per-row results from {@link DataSource.importRecords}.
 * Mirrors the server's `ImportResponse`.
 */
export interface ImportRecordsResult {
  object: string;
  dryRun: boolean;
  writeMode: ImportWriteMode;
  total: number;
  ok: number;
  errors: number;
  created: number;
  updated: number;
  skipped: number;
  /** What became of the documents, on an import whose mapping brings them with their lines. The counts above then count lines. */
  documents?: ImportJobProgress['documents'];
  /** What became of their lines. There whenever `documents` is. */
  lines?: ImportJobProgress['lines'];
  results: ImportRowResult[];
}

/**
 * Lifecycle status of an asynchronous import job. Imported from
 * `@objectstack/spec/api` at the top of this module.
 */

/**
 * Result of {@link DataSource.createImportJob}. `jobId` is the polling key.
 * Mirrors the server's `CreateImportJobResponse`.
 */
export interface CreateImportJobResult {
  /** Server-assigned job identifier. */
  jobId: string;
  /** Object the job imports into. */
  object: string;
  /** Initial status (usually 'pending'). */
  status: ImportJobStatus;
  /** Total rows accepted for processing. */
  total: number;
  /** ISO-8601 creation timestamp. */
  createdAt?: string;
}

/**
 * Live progress of an import job, returned by
 * {@link DataSource.getImportJobProgress}. Mirrors the server's
 * `ImportJobProgress`.
 */
export interface ImportJobProgressInfo {
  jobId: string;
  object: string;
  status: ImportJobStatus;
  dryRun?: boolean;
  writeMode?: ImportWriteMode;
  /** Total rows in the job. */
  total: number;
  /** Rows processed so far. */
  processed: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  /** What became of the documents and of their lines ({@link ImportRecordsResult.documents}), once the import ran to its end or was cancelled. */
  documents?: ImportJobProgress['documents'];
  lines?: ImportJobProgress['lines'];
  /** 0–100 completion. */
  percentComplete: number;
  /** Whether this job can still be logically rolled back (see {@link DataSource.undoImportJob}). */
  undoable?: boolean;
  /** ISO-8601 timestamp of when the job was undone / rolled back. */
  revertedAt?: string;
  /** The last undo of this job: how far it got, and once it ended, the rows it did not revert. */
  undo?: ImportJobProgress['undo'];
  /** Failure detail when `status === 'failed'`. */
  error?: string;
  /** Error code beside `error`, for a client that words the reason itself. Set when the job was interrupted: `IMPORT_JOB_INTERRUPTED`. */
  code?: ImportJobProgress['code'];
  /** ISO-8601 start timestamp. */
  startedAt?: string;
  /** ISO-8601 completion timestamp. */
  completedAt?: string;
  /** ISO-8601 creation timestamp. */
  createdAt?: string;
}

/**
 * Import-job progress plus the capped per-row report, returned by
 * {@link DataSource.getImportJobResults}. Mirrors the server's
 * `ImportJobResults`.
 */
export interface ImportJobResultsInfo extends ImportJobProgressInfo {
  /** Per-row outcomes (server-capped; failures first). */
  results: ImportRowResult[];
  /** True when `results` omits rows because the cap was exceeded. */
  resultsTruncated: boolean;
}

/**
 * One row in the import-job history list, returned by
 * {@link DataSource.listImportJobs}. Mirrors the server's `ImportJobSummary`.
 */
export interface ImportJobSummaryInfo {
  jobId: string;
  object: string;
  status: ImportJobStatus;
  total: number;
  processed: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  createdAt?: string;
  completedAt?: string;
  /** Whether this job can still be logically rolled back. */
  undoable?: boolean;
  /** ISO-8601 timestamp of when the job was undone / rolled back. */
  revertedAt?: string;
  /** The last undo of this job: how far it got. */
  undo?: ImportJobSummary['undo'];
}

/**
 * Outcome of {@link DataSource.undoImportJob} — a logical rollback. Bound to
 * the server's `UndoImportJobResponse` by reference (objectui#13015): the
 * hand-written copy it replaces lacked `failures`, so the wizard never read
 * the rows a partial undo left unreverted. `success` is false when any row is
 * listed in `failures`; the job then stays undoable for exactly those rows.
 * It is false with `running: true` while a long undo goes on in the background:
 * the outcome is then in the job's progress, under `undo` and `revertedAt`.
 */
export type ImportJobUndoResult = UndoImportJobResponse;

/**
 * Filters + pagination for {@link DataSource.listImportJobs}.
 */
export interface ListImportJobsOptions {
  /** Only jobs importing into this object. */
  object?: string;
  /** Only jobs in this status. */
  status?: ImportJobStatus;
  /** Page size (server clamps; default 50). */
  limit?: number;
  /** Offset for pagination. */
  offset?: number;
}

/**
 * Request payload for `DataSource.exportDownload` (synchronous streamed export).
 *
 * Mirrors the active list view: pass the same `filter` / `search` / `sort` the
 * list is showing so the exported file matches what the user sees.
 *
 * `search` was missing until objectstack#4230, and the omission was not
 * visible: exporting a searched list quietly produced the UNSEARCHED superset —
 * more rows than the screen showed, in a file that looks authoritative. A
 * caller that mirrors only `filter` still has that bug.
 */
export interface ExportDownloadRequest {
  /** Output file format. Defaults to 'csv'. */
  format?: 'csv' | 'json' | 'xlsx';
  /** Subset of fields to include (defaults to all readable columns). */
  fields?: string[];
  /** Server-side filter (engine-specific shape, often the active view filter). */
  filter?: unknown;
  /**
   * Full-text term, same semantics as the list read's `$search`. Composes with
   * `filter` server-side rather than replacing it. Requires a server with
   * objectstack#4230; older servers ignore it (and export the wider set).
   */
  search?: string;
  /** Optional override for which fields `search` scans (ADR-0061). */
  searchFields?: string[];
  /** Sort instructions; multiple keys allowed, order preserved. */
  sort?: Array<{ field: string; direction?: 'asc' | 'desc' }>;
  /** Hard cap on records exported (server enforces its own ceiling too). */
  limit?: number;
  /** Whether to write a header row (csv / xlsx). Default true. */
  includeHeaders?: boolean;
}

/** Which list answer: the object, the exact request, and who is reading. */
export interface HeldListAsk {
  /** The object the request reads. */
  resource: string;
  /** Everything that decides the answer: filter, sort, search, page, columns. */
  request: Readonly<Record<string, unknown>>;
  /**
   * The reader's permissions, compared by identity: a list passes the value
   * `usePermissions()` answers, one object per user, organization and grants.
   */
  scope: object;
}

/** When an answer was asked for, and the writes that had landed by then. */
export interface HeldListMark {
  /** Milliseconds since the epoch. */
  at: number;
  writes: number;
}

/** One held list answer. */
export interface HeldListAnswer {
  /** The rows, in order: every window the list had loaded. */
  rows: readonly unknown[];
  /** The match total the server reported, `null` when it reported none. */
  total: number | null;
  /** How many rows the request asked for. */
  asked: number;
  /** Did the answer fill what was asked, so that more rows may follow? */
  full: boolean;
  mark: HeldListMark;
}

/**
 * The list answers a data source holds, in memory only, for a few minutes
 * (objectstack#43826). The holder keeps them behind no write made through it:
 * a changed record shows its new values, a deleted one is gone, and an answer
 * a write cannot be settled on is dropped.
 */
export interface HeldListReads {
  /** Take before asking the server; goes with the answer to {@link hold}. */
  mark(): HeldListMark;
  /** Hold an answer. One asked before a write that has landed since is not held. */
  hold(ask: HeldListAsk, answer: HeldListAnswer): void;
  /** The held answer of this very ask, or `undefined`. */
  take(ask: HeldListAsk): HeldListAnswer | undefined;
  /**
   * Hear of the writes that went past this data source (a server action, a
   * flow): pass the subscribe function of the host's change bus. Asked again,
   * it does nothing. Nothing is held before the first call.
   */
  follow(subscribe: (hear: (change: { objectName: string; recordId?: string }) => void) => unknown): void;
  /** Drop the held answer of this very ask: the server has refused the request. */
  drop(ask: HeldListAsk): void;
  /** Drop every held answer. */
  clear(): void;
}

/**
 * Describes a mutation that occurred on a DataSource.
 * Emitted by `DataSource.onMutation` subscribers after create/update/delete.
 */
export interface DataSourceMutationEvent<T = any> {
  /** The type of mutation that occurred */
  type: 'create' | 'update' | 'delete';
  /** The resource (object) name that was mutated */
  resource: string;
  /** The affected record (present for create/update) */
  record?: T;
  /**
   * The ID of the affected record (present for update/delete). A string, per
   * the one record-id rule stated on {@link DataSource} (objectui#9511,
   * objectui#10078): an adapter whose backend keys are numeric converts at its
   * own boundary before it emits, so no subscriber has to.
   */
  id?: string;
}

/**
 * One record a bulk write did not apply (objectui#13442).
 */
export interface BulkWriteRowError {
  /**
   * The id of the failed record: one of the ids the caller passed in. A
   * `string`, per the record-id rule on {@link DataSource}.
   */
  id: string;
  /**
   * Why it failed: the server's whole message, which may lead with a machine
   * code. This is the text to keep in a record of the run, such as an error CSV.
   */
  error: string;
  /**
   * The words the server marked for the end user (`ApiErrorSchema.userMessage`),
   * verbatim and already in the reader's language. Set only when the refusal
   * carried them; a surface shows this in place of `error`.
   */
  userMessage?: string;
}

/**
 * Per-record outcome of {@link DataSource.bulkUpdate} /
 * {@link DataSource.bulkDelete} (objectui#13442).
 *
 * `succeeded` is the count the server reported. `errors` names each failed
 * record it could attribute. An adapter that cannot attribute a failure leaves
 * it out of `errors`, so `ids.length - succeeded` can be larger than
 * `errors.length`; a caller reports that remainder as unattributed failures.
 */
export interface BulkWriteResult {
  /** Number of rows the server reported as written. */
  succeeded: number;
  /** One entry per failed record, with its id and the server's reason. */
  errors: BulkWriteRowError[];
  /**
   * The version each updated record ended at, by record id: what a later
   * `update(..., { ifMatch })` sends so that it is refused when the record has
   * changed since. `bulkUpdate` only. A record whose version the server did not
   * answer has no entry, and an adapter that knows none leaves the member out.
   */
  versions?: Record<string, string>;
}

/** One record of {@link DataSource.updateRecords}. */
export interface RecordUpdate<T = any> {
  /** The record's id, a `string` per the record-id rule on {@link DataSource}. */
  id: string;
  /** The fields to write. */
  data: Partial<T>;
  /** The version the change was made on; the record is refused when it has moved on. */
  ifMatch?: string;
}

/** What became of one record of {@link DataSource.updateRecords}. */
export type RecordUpdateOutcome<T = any> =
  | {
      id: string;
      ok: true;
      /** The record as the server answered it, absent when it answered none. */
      record?: T;
      /**
       * Fields the server did not take as sent though the record was written: one
       * locked by a rule keeps its value, one computed from an expression gets
       * the computed value. `record` holds what each one has now.
       */
      dropped?: string[];
    }
  | {
      id: string;
      ok: false;
      /**
       * The server's code for the refusal, when it gave one. `CONCURRENT_UPDATE`
       * is a record that moved on from its `ifMatch`: an adapter answers this
       * code whatever its backend calls it.
       */
      code?: string;
      /**
       * Why: the server's whole message, as {@link BulkWriteRowError}'s `error`.
       * Never empty: the adapter says it in its own words where none came.
       */
      error: string;
      /** The words the server marked for the end user, as {@link BulkWriteRowError}'s `userMessage`. */
      userMessage?: string;
      /**
       * `'no'` when the server answered that it did not write the record.
       * `'unknown'` when nothing says: the request got no answer (the connection
       * dropped) or failed with a server error, or the answer leaves the record out.
       */
      written: 'no' | 'unknown';
    };

/**
 * Parameters for server-side aggregation.
 * Describes how to group and aggregate data on the backend.
 */
export interface AggregateParams {
  /** Field to aggregate (e.g., 'amount') */
  field: string;
  /** Aggregation function (e.g., 'sum', 'count', 'avg', 'min', 'max') */
  function: string;
  /** Field to group by (e.g., 'stage') */
  groupBy: string;
  /** Optional filter to apply before aggregation */
  filter?: any;
}

/**
 * The answer of `DataSource.queryGroupHeaders`: one header row per group, as
 * an array, so a caller that only lists the groups reads it as one.
 *
 * `hasMore: true` says the answer is PARTIAL — the source answered some of
 * the groups and more exist (the platform's `POST /data/:object/query` cuts a
 * grouped read with no `limit` to the deployment's default page size and
 * answers `hasMore`). A group absent from a partial answer was dropped, not
 * empty. Absent or `false`: the answer is every group the query has.
 *
 * ⚠ `hasMore` is a property ON the array: a copy (`[...rows]`, `.slice()`,
 * `.map()`, a structured clone) drops it silently, and the copy then reads
 * as a whole answer. Read the flag off the answer as returned, or carry it
 * across the copy.
 */
export type ListViewGroupHeaderAnswer = ListViewGroupHeaderRow[] & {
  /** `true` when more groups exist than the answer carries. */
  hasMore?: boolean;
};

/**
 * Result of a server-side aggregation.
 * Each entry represents one group with the aggregated value.
 */
export interface AggregateResult {
  [key: string]: any;
}

/**
 * Data scope context for managing data state.
 * Provides reactive data management within the UI.
 */
export interface DataScope {
  /**
   * Data source instance
   */
  dataSource?: DataSource;

  /**
   * Current data
   */
  data?: any;

  /**
   * Loading state
   */
  loading?: boolean;

  /**
   * Error state
   */
  error?: Error | string | null;

  /**
   * Refresh data
   */
  refresh?: () => Promise<void>;

  /**
   * Set data
   */
  setData?: (data: any) => void;
}

/**
 * Data context for component trees.
 * Allows components to access and share data.
 */
export interface DataContext {
  /**
   * Named data scopes
   */
  scopes: Record<string, DataScope>;

  /**
   * Register a data scope
   */
  registerScope: (name: string, scope: DataScope) => void;

  /**
   * Get a data scope by name
   */
  getScope: (name: string) => DataScope | undefined;

  /**
   * Remove a data scope
   */
  removeScope: (name: string) => void;
}

/**
 * Data binding configuration.
 * Defines how a component's data is sourced and updated.
 */
export interface DataBinding {
  /**
   * Data source name
   */
  source?: string;

  /**
   * Resource name
   */
  resource?: string;

  /**
   * Query parameters
   */
  params?: QueryParams;

  /**
   * Transform function for data
   */
  transform?: (data: any) => any;

  /**
   * Auto-refresh interval (ms)
   */
  refreshInterval?: number;

  /**
   * Cache data
   */
  cache?: boolean;

  /**
   * Cache TTL (ms)
   */
  cacheTTL?: number;
}

/**
 * Validation error — imported from `@objectstack/spec/kernel` at the top of this
 * module.
 */

/**
 * API error response
 */
export interface APIError {
  /**
   * Error message
   */
  message: string;

  /**
   * HTTP status code
   */
  status?: number;

  /**
   * Error code
   */
  code?: string;

  /**
   * Validation errors
   */
  errors?: ValidationError[];

  /**
   * Additional error data
   */
  data?: any;
}
