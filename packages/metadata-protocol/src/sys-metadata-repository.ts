// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0008 PR-10b — `SysMetadataRepository`.
 *
 * Wraps the existing `sys_metadata` table behind the canonical
 * `MetadataRepository` interface. Implements the *single-row update*
 * semantics that ADR-0005 already ships — append-only event-log
 * persistence is M1 work.
 *
 * What this layer DOES (M0 + M1):
 *   - get / put / delete / list against `sys_metadata`
 *   - scope = the environment (ADR-0131 D6: no organization column since
 *     C7b; project/branch concepts removed — see ADR-0008 §0 amendment)
 *   - hash stamping with `hashSpec` (PR-10a guarantees stability)
 *   - watch() implemented via an in-memory event broadcaster fed by
 *     every successful put/delete on THIS instance; a NUMERIC `since`
 *     additionally replays `sys_metadata_history` before going live
 *     (invariant 6). With no `since` the subscriber is owed live events
 *     only — see `watch()` for why that is not an oversight.
 *   - whitelist enforcement: refuses to persist types whose registry
 *     entry has `allowEnvironmentOverlay: false` (Prime Directive #8)
 *   - **M1**: every successful put/delete appends a durable row to
 *     `sys_metadata_history` inside the same engine.transaction() as the
 *     parent `sys_metadata` write. No-op puts (identical content — see
 *     `storedBodyUnchanged`) skip the history write. Failed optimistic-lock
 *     checks abort before any write reaches the database.
 *   - **M1**: history() yields events from the durable log, ordered by
 *     per-(org,type,name) `version` ASC.
 *
 * What this layer does NOT do (and will not, by design):
 *   - cross-replica push notifications (LISTEN/NOTIFY, pub/sub, etc.).
 *     The watch() contract is scoped to the local repository instance.
 *     Multi-replica deployments are not a supported topology for the
 *     metadata overlay — see ADR-0008 §11.
 *   - hashSpec backfill for legacy rows missing `checksum`. Such a row is
 *     not rewritten at rest: it is served as the hash of its stored body, and
 *     `put` / `delete` accept that served version as its head
 *     ({@link SysMetadataRepository.servedVersion}, #21978). The next write
 *     stamps the row's `checksum` as usual.
 *
 * Schema mapping (ADR-0008 PR-10d.2):
 *   Repository concept      sys_metadata column
 *   ─────────────────────── ───────────────────
 *   body                  → metadata           (JSON string)
 *   hash (sha256)         → checksum           (text(64))
 *   monotonic version int → version            (number)
 *   actor                 → updated_by         (lookup, optional; every write)
 *   first write's actor   → created_by         (lookup, optional; insert only)
 *
 * Composition: PR-10c will compose
 *   `LayeredRepository([FileSystemRepository, SysMetadataRepository])`
 * and the manager bridge will route reads through that. Until then this
 * file is intentionally NOT wired into any production path — it has its
 * own test surface so we can build confidence before flipping the
 * switch.
 */

import { isPairAdjustmentType, storedPairRowDocument, unreadableStoredBodyReason } from './unreadable-pair-row-body.js';
import { hashSpec, itemDiscriminator, orderedMapKeys, ConflictError, readLegacyOrganizationRows } from '@objectstack/metadata-core';
// #4867 — the SAME discriminator `DatabaseLoader` uses (#4825), imported, not
// re-implemented. A second hand-rolled "which driver errors are benign?" here
// would be two vocabularies for one question, which is the dual-source debt
// #4825 deliberately retired. See `@objectstack/metadata/errors` for why that
// leaf subpath exists.
import { isMissingTableError } from '@objectstack/metadata/errors';
import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
// [ruling 6677709817 (c)] The snapshot body both history writers store: the
// written body without what the type's redactor marks not carried forward.
import { historySnapshotBody } from '@objectstack/metadata/history-snapshot';
import { ENVIRONMENT_HISTORY_MARK, historyRowAttribution, refusePlatformRecordRestore } from '@objectstack/metadata';
import { EXTENSION_WRITER_RECORDED_TYPES } from './protocol-extension-rollback-refusal.js';
import { POSITION_EXTENSION_TYPE } from './protocol-position-extension-item.js';
import { PERMISSION_EXTENSION_TYPE } from './protocol-permission-extension-item.js';
import { declaresOverride } from './protocol-own-package-item.js';
import { readEnvWithDeprecation } from '@objectstack/types';
import type {
  MetadataRepository,
  MetaRef,
  MetadataItem,
  MetadataItemHeader,
  MetadataEvent,
  MetadataWriteIntent,
  PutOptions,
  PutResult,
  DeleteOptions,
  DeleteResult,
  ListFilter,
  WatchFilter,
  HistoryOptions,
} from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { pluralToSingular, singularToPlural } from '@objectstack/spec/shared';
import { I18nLabelSchema, type I18nLabel } from '@objectstack/spec/ui';
import type { IObjectQLEngine } from '@objectstack/core';
// [#7682] The read-only-package predicate, imported rather than re-spelled —
// the same function `saveMetaItem`'s ADR-0070 D1 gate and the `/packages`
// lifecycle gate read, so a third read-only signal added there reaches this
// door too (that shared-rule argument is the module's whole reason to exist).
import { isWritablePackage } from './package-writability.js';
import { pickItemRow, pickItemRows, type StoredItemRow } from './stored-item-rows.js';
import { isOriginGatedType, managedItemSealedSentence, packagedBaseRegimePrescription } from './packaged-base-regime.js';
// [#22877] The bundled type's member — the column, and the one derivation of
// its value from a selector or a body — owned by the migration that keys the
// overlay index on it, so the key and the write head cannot disagree.
import { OVERLAY_MEMBER_COLUMN, overlayMemberOfBody, overlayMemberValue } from './migrations/overlay-index.js';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES } from '@objectstack/spec/api';
import type { MetadataAuthoringClient, MetadataAuthoringSurface } from '@objectstack/spec/api';
// [#24395] The draft save's per-key provenance — the diff, the keep rule and
// the stored form, one module the strict draft read reads it back through.
import { draftChangedPaths, mergeDraftChanges, storedDraftChanges, type DraftChangeStamp } from './draft-changes.js';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';
import { legacyOrganizationRowsRead } from './protocol-legacy-organization-rows.js';
import { packagelessRowWithheldHolder } from './protocol-withheld-row-holder.js';
import { ENABLE_PACKAGE, FIND_DISABLED_PACKAGE, hiddenHolderOf, hiddenRowsOf, holderPhrase, holdersPhrase, shipperBesideHiddenRowsOf, type HiddenHolderOf } from './protocol-hidden-rows.js';
import { lockMetadataName, lockMetadataNames } from './sys-metadata-name-lock.js';
import { lockEventLogAndReadNewestSeq, releaseEventLogBootstrapLock } from './sys-metadata-event-seq-lock.js';

/**
 * Canonicalise a driver-materialised timestamp into the ISO-8601 string the
 * declared output type of this adapter promises.
 *
 * [#13997] `sys_metadata`'s `created_at` / `updated_at` are BUILTIN audit
 * columns; `sys_metadata_history`'s `recorded_at` is a declared
 * `Field.datetime`. On the live dialects BOTH used to arrive out of the record
 * read door as a JS `Date`: `SqlDriver#formatOutput` repaired the audit columns
 * (`repairNaiveUtcAuditTimestamp`) and folded the declared datetime columns
 * (`normalizeSqliteDatetimeOutput`) ONLY inside its `if (this.isSqlite)` arm.
 * #13973 ([ADR-0053 D-F1]) lifted both passes out of that gate — they run on
 * EVERY dialect now, so the read door presents the canonical ISO-Z text.
 * Pinned in
 * `packages/drivers/driver-sql/src/sql-driver-13567-audit-stamp-materialisation.test.ts`
 * §B, which was inverted on purpose to record the new contract.
 *
 * ⚠️ `withPostgresCalendarDayAsText` still leaves `timestamptz` / `timestamp`
 * deliberately untouched ([ADR-0053 D-F2]) — those are instants and a `Date`
 * remains the right materialisation for them at the CLIENT layer. What changed
 * is that the driver no longer lets that `Date` out of its read door. (⛔ The
 * clause this comment used to quote alongside it — that `Field.datetime`
 * "depends on" the `Date` materialisation — was checked against the tree by
 * #13973 and did not hold; it is gone from the driver and must not be quoted
 * back.)
 *
 * `MetadataItem.authoredAt` is declared `z.string()` ('ISO-8601 timestamp',
 * `packages/metadata-core/src/types.ts`) and `MetadataItem` is a `z.infer`, so
 * the field is `string` to every consumer. The producer owes the canonical
 * spelling, and this is the adapter boundary that asserts the declared type —
 * hence here, and not at the driver's read door (which would reverse that
 * deliberate driver decision and belongs to the whole census, not this fix).
 *
 * ⛔ NOT a tolerant fallback: it does not teach a consumer to accept an
 * off-spec shape. It converts the one per-dialect materialisation the driver
 * genuinely produces into the single declared spelling, at the producer. The
 * `Date` arm is the SAME spelling `auditMetaItem` already applies to
 * `sys_metadata_audit.occurred_at` in `protocol.ts` — one shape, not a third.
 *
 * Absent column -> `undefined`, so each caller's existing `?? <default>` chain
 * keeps exactly its current meaning.
 *
 * ## [#14078] The `Date` arm is TOTAL — an Invalid `Date` yields `undefined`
 *
 * Ruled **B** by the maintainer (2026-09-02): every copy of this spelling
 * guards on `Number.isNaN(value.getTime())`, all five arms in ONE change,
 * because a guard on some arms and not others re-opens the drift the single
 * spelling closed.
 *
 * Reachability is MEASURED, not assumed (commit `3ecb7dc1a`): mysql2
 * 3.23.1 returns a module constant literally named `INVALID_DATE` for a zero
 * `DATETIME`, and postgres-date 1.0.7 builds `new Date(NaN)` for every year in
 * 275760..294276 — years Postgres itself stores. Unguarded,
 * `value.toISOString()` raises `RangeError: Invalid time value`, so a read
 * endpoint answers **500** on a row the operator cannot identify from the
 * error; the spelling this replaced (`String(value)`) served the visible text
 * `"Invalid Date"` instead.
 *
 * The terminal value is chosen **per call site**, and this one's is
 * `undefined`: every caller already carries such a chain — `getByHash` and
 * `rowToItem` end in `?? new Date(...).toISOString()`, `rowToEvent` (#16422)
 * in `?? new Date(0).toISOString()`, `listDrafts` (commit c383352cb) in `?? null` —
 * the branch an absent column takes at each of them today.
 * The ruling assigns `undefined` exactly where "the field is optional and the
 * caller already carries a `?? default` chain". ⛔ NOT the visible text
 * `"Invalid Date"` — the fields fed from here are read by machines
 * (`MetadataItem.authoredAt`, whose one in-repo forwarding lands in a
 * `z.string().datetime()` field), so that text would move the failure to a zod
 * refusal at the consumer instead of removing it. ⛔ And NOT a blanket `''`: a silent blank is the shape that
 * hides the producer's bug.
 *
 * ## [#16422] This file now has ONE spelling
 *
 * #14037's per-site `isoFromValidDate` stood beside this one until #16422 and
 * is gone: it rewrote a single shape (valid `Date` -> ISO) and handed every
 * other input back untouched, so `rowToEvent` fed a `Date`, a `number` and an
 * opaque column straight into `MetadataEvent.ts`, declared `z.string()`.
 * Measured across seven inputs, `MetadataEventSchema` refused four of them.
 * The two helpers were never interchangeable — #14078 aligned them on the
 * Invalid-`Date` shape ALONE — so the collapse was a per-call-site decision
 * with a terminal value each, not the mechanical swap the retired docblocks
 * implied. `listCommits` in `protocol.ts` keeps its own copy on purpose: it
 * promises its callers the RAW value back, a contract this domain rewrite
 * would reverse.
 */
export function canonicalIsoInstant(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  // [#14078] Total `Date` arm: an Invalid `Date` is the ONE `Date` shape
  // `toISOString()` refuses, and it is reachable from two live drivers. It
  // leaves as `undefined` so the caller's `?? <default>` chain — the same one
  // an absent column takes — keeps exactly its current meaning.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (typeof value === 'string') return value;
  return String(value);
}

/**
 * A `sys_metadata` row's stored body, parsed — the body {@link
 * SysMetadataRepository.rowToItem} serves and {@link
 * SysMetadataRepository.servedVersion} hashes, so the two read one value.
 *
 * @throws The `JSON.parse` error, unchanged, for stored bytes that do not parse.
 */
function storedRowBody(row: any): Record<string, unknown> {
  return typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {});
}

/**
 * The body a row of `type` is SERVED with, which {@link
 * SysMetadataRepository.rowToItem} hands out and {@link
 * SysMetadataRepository.servedVersion} versions: its stored body, and for a
 * pair adjustment row whose body cannot be read (ADR-0168 D4.7) the
 * unreadable body ({@link storedPairRowDocument}). The boot serves such a row
 * closed and the administrator repairs or deletes it, so a read, a delete and
 * the write that replaces it pin it as any row, whether or not it is stamped.
 *
 * @throws The `JSON.parse` error for a row of any other type whose stored
 *         bytes do not parse.
 */
function servedRowBody(type: string, row: any): Record<string, unknown> {
  return isPairAdjustmentType(type) ? storedPairRowDocument(type, row) as Record<string, unknown> : storedRowBody(row);
}

/**
 * [#22200] A draft row's own top-level `label`, for the `_drafts` header
 * ({@link SysMetadataRepository.listDrafts}) — the ONE member that header
 * reads off the stored body. The header stays a disclosure boundary (#6599):
 * the label leaves, the body never does.
 *
 * Carried AS AUTHORED. Every registered metadata type that declares a display
 * label spells it top-level `label`, as a plain string or an `I18nLabel` inline
 * locale map; the route takes no locale to resolve a map with, so the reader
 * resolves it. No ADR-0087 conversion rewrites a top-level `label`, so the
 * stored spelling is already the canonical one.
 *
 * `null` — the declared "no label" — in three cases, and ⛔ never the item
 * name, which would make "has a label" and "has none" one answer:
 *   - the body declares none;
 *   - it declares one `I18nLabelSchema` refuses (a row stored before its
 *     type's schema was enforced on save, or a row of a type with no
 *     registered schema). The declared field cannot carry it, and serving it
 *     would hand the reader a shape its own type rules out;
 *   - its stored bytes do not parse. {@link SysMetadataRepository.lockHead}
 *     answers the same bytes the same way, for the same reason: a header
 *     listing must not turn into a parse failure. The draft stays listed — and
 *     so discardable — while every read of its body still fails loudly.
 */
function draftBodyLabel(row: any): I18nLabel | null {
  let body: Record<string, unknown> | null;
  try {
    body = storedRowBody(row);
  } catch {
    return null;
  }
  const parsed = I18nLabelSchema.safeParse(body?.label);
  return parsed.success ? parsed.data : null;
}

/**
 * [#22877] The `sys_metadata_history` rows of ONE bundle member of `type`, in
 * their order — every row for an undiscriminated type, which has no members.
 *
 * Read off each row's BODY through the member derivation the write head uses
 * ({@link overlayMemberOfBody}), the identity's one declaration: the history
 * table carries no member column, and needs none, because its rows already
 * carry the body that names it. A delete tombstone has no body; it belongs to
 * the member of the row it removed, whose stamp is its `previous_checksum` and
 * whose write is in this same log. A tombstone whose parent is not in the log
 * (a row stored before it was stamped), and a body that does not parse, read
 * as the canonical member.
 *
 * `member` is a selector value (`'zh-CN'`); omitted means the canonical member,
 * as on every read of this repository.
 */
export function historyRowsOfMember<T extends Record<string, unknown>>(
  type: string,
  rows: readonly T[],
  member?: string | null,
): T[] {
  const wanted = overlayMemberValue(type, member);
  if (wanted === undefined) return [...rows];
  const bodyMember = (row: T): string | null => {
    try {
      return overlayMemberOfBody(type, storedRowBody(row)) ?? null;
    } catch {
      return null;
    }
  };
  const memberByChecksum = new Map<string, string | null>();
  for (const row of rows) {
    if (row.metadata !== null && row.metadata !== undefined && typeof row.checksum === 'string') {
      memberByChecksum.set(row.checksum, bodyMember(row));
    }
  }
  return rows.filter((row) => {
    const own = row.metadata === null || row.metadata === undefined
      ? (typeof row.previous_checksum === 'string' ? memberByChecksum.get(row.previous_checksum) ?? null : null)
      : bodyMember(row);
    return own === wanted;
  });
}

/**
 * [#22877] A stored `sys_metadata` row's bundle member as a header spread:
 * `{ member }` for a non-canonical member of a type whose identity is a pair,
 * `{}` for the canonical member and for every type with no members — so a
 * header of those rows keeps exactly the keys it always had.
 */
function storedRowMemberHeader(row: Record<string, unknown>): { member?: string } {
  const stored = row[OVERLAY_MEMBER_COLUMN];
  const value = overlayMemberValue(String(row.type), typeof stored === 'string' ? stored : null);
  return typeof value === 'string' ? { member: value } : {};
}

/**
 * Overlay-row lifecycle state.
 *
 *  - `'active'`  → the published, live overlay. `getMetaItem` (the
 *    default read path) and runtime loaders observe this row.
 *  - `'draft'`   → an unpublished pending change. Lives alongside the
 *    active row (one of each per `(org,type,name)`). Promoted to
 *    `active` via {@link SysMetadataRepository.promoteDraft}.
 *
 * Other lifecycle values defined on `sys_metadata.state` (`'archived'`,
 * `'deprecated'`) are not yet plumbed through the overlay write path;
 * they remain reserved for future flows (item retirement, freeze).
 */
export type OverlayState = 'active' | 'draft';

/**
 * Extended history operation tag. The base `'create' | 'update' |
 * 'delete'` operations are emitted by the canonical put/delete paths.
 * `'publish'` is recorded when a draft is promoted, `'revert'` when a
 * historical version is restored. Both are surfaced as MetadataEvent
 * `.op` values via `history()`.
 */
export type ExtendedOperation = 'create' | 'update' | 'publish' | 'revert' | 'delete';

/**
 * #4981 — the machine-readable half of "the publish landed, its cleanup did
 * not". Set on {@link SysMetadataRepository.promoteDraft}'s result ONLY when
 * the post-promotion drain failed for a reason that leaves a **stale** draft
 * row behind; absent means the overlay is in its intended state.
 *
 * Absent covers both good outcomes, which is why absence is safe to read as
 * "clean":
 *   - the draft row was dropped, or
 *   - the drain lost a race it is *supposed* to lose (a concurrent publisher
 *     already drained it, or a newer draft was saved while this publish was in
 *     flight — see {@link SysMetadataRepository.draftDrainVerdict}).
 *
 * Present means: the active row is correct and durable, and a `state='draft'`
 * row for the same `(org, type, name)` is still in `sys_metadata` holding the
 * body that was just published. Nothing retries it. Callers that surface
 * "has unpublished changes" (Studio / Setup) are about to be wrong, and the
 * next publish of this artifact promotes that same body again.
 */
export interface DraftDrainFailure {
  /** The artifact whose draft row could not be dropped. */
  ref: MetaRef;
  /** Checksum of the draft body the drain targeted — the row's `checksum`. */
  draftHash: string;
  /** The original failure, unchanged, so callers can classify it themselves. */
  cause: unknown;
}

/**
 * [#21934] {@link SysMetadataRepository.promoteDraft}'s refusal when the draft
 * row it reads is not the draft its caller judged
 * (`opts.expectedDraftHash`): `expectedParent` is the judged draft's hash
 * (`null` when the caller judged that no draft exists), `actualHead` the hash
 * of the draft row now stored. Raised before anything is written. A
 * {@link ConflictError}, so every caller that already answers a conflict
 * answers this one; the protocol tells the two apart to word its refusal.
 */
export class DraftConflictError extends ConflictError {}

/**
 * Sub-set of the ObjectQL engine shape we depend on. Kept narrow so
 * tests can stub it with a plain mock. Mirrors the real engine's
 * `options.context` pattern so transactions can thread through.
 */
export interface SysMetadataEngine {
  find(
    table: string,
    options: { where: Record<string, unknown>; fields?: string[]; limit?: number; orderBy?: any; context?: any },
  ): Promise<any[]>;
  findOne(
    table: string,
    options: { where: Record<string, unknown>; context?: any },
  ): Promise<any | null>;
  insert(
    table: string,
    data: Record<string, unknown>,
    options?: { context?: any },
  ): Promise<{ id: string }>;
  update(
    table: string,
    data: Record<string, unknown>,
    options: { where: Record<string, unknown>; context?: any },
  ): Promise<{ id: string }>;
  delete(
    table: string,
    options: { where: Record<string, unknown>; context?: any },
  ): Promise<{ deleted: number }>;
  /**
   * Optional. Falls through to direct callback invocation if the
   * underlying driver cannot open a transaction (matches the real
   * `ObjectQL.transaction` semantics). Repository code must not rely on
   * rollback for correctness where the engine cannot roll back
   * (`engineCanRollBack` answers no: a default driver with no
   * `beginTransaction`, or one declaring `supports.transactionsUnsupported`
   * as remote Turso does). The in-memory driver rolls back, by restoring a
   * snapshot of its whole store to its state at begin: no isolation, and a
   * rollback also discards what other callers wrote since that begin, so it
   * is not safe with concurrent writers.
   *
   * Typed off the `objectql` slot contract (ADR-0119 D1) rather than restated
   * by hand, so this stub surface cannot drift from `ObjectQL.transaction`.
   */
  transaction?: IObjectQLEngine['transaction'];
  /**
   * [#42826, ADR-0150 D3] Optional. The registry reads the draft write
   * address asks ({@link draftsWithheldBesideEnvironmentItem}). An engine
   * without them withholds no package's draft.
   */
  readonly registry?: DraftWithholdingRegistry;
}

/** What {@link SysMetadataRepository.put} takes beside the shared contract's options; each addition is LOCAL. */
interface OverlayPutOptions extends PutOptions {
  /** [ADR-0150 D3] The request named no package, `packageId` being the address resolved for it: a refusal names no disabled package. */
  namesNoPackage?: boolean;
  state?: OverlayState;
  opType?: ExtendedOperation;
  /**
   * [#24395] The authoring surface a `draft` put records as `by` on every
   * key path it changes (`sys_metadata.draft_changes`, served as the
   * strict draft read's `draftChanges`). A LOCAL extension, as `state` is.
   * Omitted → the put records nothing and leaves the row's entries as
   * they are, which is what a write that is not authoring (the
   * `migrate-stored` rewrite) states. Ignored on an `active` put.
   */
  draftChangesBy?: MetadataAuthoringSurface;
  /**
   * [#27176] The OAuth client a `draft` put by `draftChangesBy: 'mcp'`
   * records beside `by` on every key path it changes. The caller has
   * already checked it is stated only with `mcp`; ignored wherever
   * `draftChangesBy` is.
   */
  draftChangesClient?: MetadataAuthoringClient;
  /**
   * [#44844, #39998] A question of the caller's own, asked inside the put's
   * transaction under the name's lock, of the rows the put judges and before
   * it judges them: an error answered is thrown as it is and rolls the
   * transaction back, with nothing written. It reads through the `headAt`
   * handed to it and ⛔ writes nothing.
   */
  refusalAt?: (heads: Pick<SysMetadataRepository, 'headAt'>) => Promise<Error | undefined>;
}

export interface SysMetadataRepositoryOptions {
  engine: SysMetadataEngine;
  /** Org label embedded in returned MetaRefs. Defaults to `"system"`. */
  orgLabel?: string;
}

/** Derived from registry — single source of truth (Prime Directive #8). */
const OVERLAY_ALLOWED_TYPES: ReadonlySet<string> = new Set(
  DEFAULT_METADATA_TYPE_REGISTRY
    .filter((e) => e.allowEnvironmentOverlay)
    .map((e) => e.type),
);

/**
 * Types that opt into runtime creation of brand-new items (two-tier
 * model — ADR-0005 extension). These items live only in `sys_metadata`;
 * there is no artifact backing them and `allowEnvironmentOverlay` need not be
 * granted on the type. Used by `assertAllowed()` when called with
 * `intent: 'runtime-only'` — a signal from the protocol layer that it
 * has already verified the absence of an artifact-shadowing collision.
 */
/**
 * Set of type names that have an *explicit* entry in the static registry.
 * Anything outside this set is a runtime-registered type (e.g. plugin-
 * provided `theme`, `api`, `connector`, …) — the listing endpoint
 * (`getMetaTypes()` in protocol.ts) synthesises a descriptor with
 * `allowRuntimeCreate: true` for those, so the write gate must agree.
 */
const STATIC_REGISTRY_TYPES: ReadonlySet<string> = new Set(
  DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type),
);

const RUNTIME_CREATE_ALLOWED_TYPES: ReadonlySet<string> = new Set(
  DEFAULT_METADATA_TYPE_REGISTRY
    .filter((e) => e.allowRuntimeCreate)
    .map((e) => e.type),
);

/**
 * [#6960] Types whose stored overlay row of an item a managed package ships
 * may be REMOVED without the type's environment-overlay permission —
 * `supportsOverlay: true`. Derived from the same registry as the two sets
 * above (Prime Directive #8), and deliberately a different question from
 * {@link OVERLAY_ALLOWED_TYPES}: `allowEnvironmentOverlay` decides whether an
 * environment may overlay a packaged item at all, `supportsOverlay` only that
 * removing such a row removes no managed definition (and changes what is
 * served for `permission` alone), so it is repair. It opens no save and
 * decides no read. Read only by
 * {@link SysMetadataRepository.assertDeleteAllowed}.
 */
const OVERLAY_CAPABLE_TYPES: ReadonlySet<string> = new Set(
  DEFAULT_METADATA_TYPE_REGISTRY
    .filter((e) => e.supportsOverlay)
    .map((e) => e.type),
);

/**
 * Phase 3a-env-writable: parse `OS_METADATA_WRITABLE` (comma-
 * separated singular type names). Memoised; tests can reset via
 * {@link resetEnvWritableMetadataTypes}.
 *
 * [#22411] The ONE reader of the setting. The repository's write gate and
 * every protocol consumer of the hatch — `getMetaTypes()`'s listing,
 * `isOverlayAllowed()` — ask this function, so the listing cannot advertise a
 * hatch the save door then refuses. There used to be a second, hand-copied
 * reader in `ObjectStackProtocolImplementation`. The 11.0 removal of
 * ObjectStack's own legacy env names (`OBJECTSTACK_METADATA_WRITABLE` →
 * `OS_METADATA_WRITABLE`, published as a breaking change) edited this copy and
 * missed that one, which went on honouring the removed spelling: the listing
 * said "writable", the save answered `403 NOT_CREATABLE`. ⛔ Do not add a
 * second reader, and do not give this one a legacy alias back — the spelling
 * is removed, and `[]` is that decision.
 */
let _envWritableMetadataTypes: Set<string> | null = null;
export function envWritableMetadataTypes(): ReadonlySet<string> {
  if (_envWritableMetadataTypes !== null) return _envWritableMetadataTypes;
  const raw = readEnvWithDeprecation('OS_METADATA_WRITABLE', []) || '';
  const set = new Set<string>();
  for (const tok of raw.split(',')) {
    const t = tok.trim();
    if (!t) continue;
    const singular = pluralToSingular(t);
    set.add(singular);
    set.add(singularToPlural(singular));
  }
  _envWritableMetadataTypes = set;
  return set;
}

/**
 * Test hook — clear the memoised env-writable cache. The one cache
 * {@link envWritableMetadataTypes} keeps, so this and
 * `ObjectStackProtocolImplementation.resetEnvWritableCache()` clear the same set.
 */
export function resetEnvWritableMetadataTypes(): void {
  _envWritableMetadataTypes = null;
}

/**
 * [#22090] The `sys_metadata` predicate for "the environment's rows of one
 * state, optionally narrowed to a `type` and a package" — the ONE statement
 * of that rule, which
 * {@link SysMetadataRepository.listDrafts} asks for `'draft'` and the
 * protocol's package revert asks for `'active'`.
 *
 * A package's membership in storage is its rows' `package_id` column, the
 * same column the read path decorates as `_packageId`. The revert has to know
 * which of a package's rows are published as well as which are drafts, and a
 * second spelling of the scope half below is exactly the drift #3115 / #7705 /
 * #7779 each had to repair on one copy at a time — so the revert asks this
 * function, never a `where` of its own.
 *
 * [ADR-0131 D6, C7b] Every row is the environment's: the organization column
 * is retired from `sys_metadata`, and a database still holding legacy
 * organization rows is refused at boot until the v18 ceremony has run.
 *
 * Deliberately NOT exported from the package entry: it is a shared predicate
 * between this module and `protocol.ts`, not a public read.
 */
export function packageScopedRowWhere(
  state: 'draft' | 'active',
  filter?: { type?: string; packageId?: string },
): Record<string, unknown> {
  const where: Record<string, unknown> = { state };
  if (filter?.type) where.type = filter.type;
  if (filter?.packageId) where.package_id = filter.packageId;
  return where;
}

/**
 * The refusal for a history version the addressed item has no row at: 404
 * `VERSION_NOT_FOUND`, naming the version and the item. One sentence for every
 * door that takes a caller-named version — the rollback
 * ({@link SysMetadataRepository.restoreVersion}) and the protocol's
 * `diffMetaItem`, where a missing side used to be compared as an empty
 * document and answered "no change" or "everything removed" (ADR-0110 D3: a
 * miss never reads as a fact about the document).
 *
 * Deliberately NOT exported from the package entry, as
 * {@link packagelessAddressAmbiguityRefusal} is not.
 */
export function versionNotFoundError(
  ref: { type: string; name: string },
  version: number,
): Error & { code: 'VERSION_NOT_FOUND'; status: 404 } {
  const err = new Error(
    `No history row at version ${version} for ${ref.type}/${ref.name}.`,
  ) as Error & { code: 'VERSION_NOT_FOUND'; status: 404 };
  err.code = 'VERSION_NOT_FOUND';
  err.status = 404;
  return err;
}

/**
 * [ADR-0150 D3/D4, #32905] The `sys_metadata_history.package_id` a snapshot of
 * a row bound to `binding` is recorded with, for a type whose history doors
 * address a package (`PACKAGE_ADDRESSED_HISTORY_META_TYPES`): the row's
 * package, or the environment's mark for the package-less row — the column
 * `DatabaseLoader` writes for the types stored per `(package, name)` in the
 * same table, so one rule ({@link historyRowAttribution}) says whose version a
 * row is whichever writer recorded it. The types of that list outside
 * `PACKAGE_SLOTTED_METADATA_TYPES` record it since they joined: [#42948 ruling
 * 7951138762] `dashboard`, `report`, `app`, `page`, `hook`, `book` and
 * `analytics_cube`, [#43568] `doc`, and [#43742] `view`, `form`, `datasource`,
 * `seed`, `translation`, `position` and `external_catalog`. Their earlier
 * versions name no writer and are not back-filled.
 *
 * [#40349, ruling 7517889498 A] And for the two extension types stored one row
 * per writing package (`EXTENSION_WRITER_RECORDED_TYPES`: `object_extension`,
 * `picklist_extension`, and ADR-0168's `position_extension`): the row's package, so the rollback of a name one
 * holder is left with restores only that holder's versions. Such a row is
 * always bound to a package (a write naming none is refused), so no
 * environment mark is written; a row bound to none leaves the column out.
 * Every other type leaves the column out, as before.
 */
function historySnapshotPackageColumn(
  type: string,
  binding: string | null | undefined,
): { package_id?: string } {
  const bound = typeof binding === 'string' && binding !== '';
  // [ADR-0168 D3] A `position_extension` row is one per writing package too (its pair's): recorded the same way.
  // [ADR-0168 D3.3] …and so is a `permission_extension` row.
  if (EXTENSION_WRITER_RECORDED_TYPES.has(type) || type === POSITION_EXTENSION_TYPE || type === PERMISSION_EXTENSION_TYPE) {
    return bound ? { package_id: binding } : {};
  }
  if (!PACKAGE_ADDRESSED_HISTORY_META_TYPES.includes(type)) return {};
  return { package_id: bound ? binding : ENVIRONMENT_HISTORY_MARK };
}

/**
 * [ADR-0150 D3/D4, #32905] Whose versions a history read serves, or whose
 * version a restore may write: the row slot `packageId` names (`null`: the
 * package-less row), and whether that slot is the name's only one (`sole`).
 * A sole slot's versions include those attributed to no package (recorded
 * before the column was written) and the environment's own (M1, as
 * `DatabaseLoader.rollbackSlot` keeps it: a package took over the
 * package-less row, or saved after it was removed), so neither is ever
 * guessed onto one of several holders.
 *
 * `overrides`: the base package whose item the slot's row, its `.custom`
 * pair's, declares an override of, where that item is stored in more slots
 * than the pair's and they are one item (`historySlotOf`, ADR-0146 D8 item 2).
 * A version recorded as the base's is then a version of the item too: it is
 * listed, and its restore into the pair's row is judged by the override write
 * gate.
 */
export interface HistoryVersionOwner {
  packageId: string | null;
  sole: boolean;
  overrides?: string;
}

/**
 * [#32905] Whether history row `row` is a version of `owner`'s slot. [#33308]
 * The diff door (`diffMetaItem`) filters the rows it compares by this same
 * predicate, so the three doors of the family read one rule.
 */
export function isVersionOf(row: Record<string, unknown>, owner: HistoryVersionOwner): boolean {
  const attributed = historyRowAttribution(row);
  if (attributed === undefined) return owner.sole;
  return attributed === owner.packageId
    || (attributed === null ? owner.sole : attributed === owner.overrides);
}

/**
 * [#32905] The `404 VERSION_NOT_FOUND` for a version that is not `owner`'s
 * slot's ({@link isVersionOf} answered false for history row `row`), saying
 * whose it is. [#33308] One sentence for the rollback (`outcome`: nothing was
 * restored) and the diff door (nothing was compared). [ADR-0150 D3] `hidden`,
 * stated by a rollback or a diff that named no package: what the sentence may not name.
 */
export function versionOfAnotherSlotError(
  ref: { type: string; name: string },
  version: number,
  owner: HistoryVersionOwner,
  row: Record<string, unknown>,
  outcome: string,
  hidden?: HiddenHolderOf,
): Error & { code: 'VERSION_NOT_FOUND'; status: 404 } {
  const attributed = historyRowAttribution(row);
  const whose = (id: string | null) => (id === null ? 'the environment\'s own row' : holderPhrase(id, hidden, `package '${id}'`));
  const err = new Error(
    `No history row at version ${version} for ${ref.type}/${ref.name} of ${whose(owner.packageId)}: `
      + (attributed === undefined
        ? 'that version is attributed to no package, and more than one holds the name, so nothing says whose it is.'
        : `that version belongs to ${whose(attributed)}.`)
      + ` ${outcome}`,
  ) as Error & { code: 'VERSION_NOT_FOUND'; status: 404 };
  err.code = 'VERSION_NOT_FOUND';
  err.status = 404;
  return err;
}

/**
 * [#23165, ADR-0048] The refusal of a save, or a delete, that names no
 * package, of an item whose rows at the address are bound to two or more
 * packages: the direct save and the delete, whose address the protocol
 * resolves (`ObjectStackProtocolImplementation.packagelessAddress` in
 * `protocol.ts`), and [#23297] the draft save, whose address
 * {@link SysMetadataRepository.put} resolves (the inheritance in
 * `resolveWriteHead`). One sentence for the three, so the doors cannot answer
 * the same request in different words. [#23495] And the per-item draft
 * publish (`publish`) and the draft discard (`delete`) that name no package,
 * whose draft address the protocol resolves as the draft save's
 * (`ObjectStackProtocolImplementation.packagelessDraftAddress`). [#28337] And
 * the layered view naming no package (`layered read`: `GET /meta/:type/:name/layers`
 * and the deprecated `?layers=true`), which served one holder's overlay,
 * picked silently, for the address these writes refuse: its door asks
 * `ObjectStackProtocolImplementation.packagelessLayeredReadRefusal`, which
 * answers this refusal over the same rows the direct save reads.
 *
 * A `sys_metadata` row is keyed `(org, type, name, package_id)`, so such a
 * write has no one row to write or remove. Before this refusal the save wrote
 * a package-less row beside the packages' rows and answered `200`, for a row
 * the item read does not serve, and the delete removed whichever row the
 * package-agnostic `findOne` met first and answered "it no longer exists"
 * while another package's row stayed served; the draft save went into the
 * package of whichever active row that `findOne` met first. Choosing one of
 * the packages is that driver-order coin toss (#8907). The remedy is the
 * request's: name the package, which is the address every door of the item
 * takes (`?package=`, ADR-0048).
 *
 * `RESOURCE_CONFLICT` / 409, no code minted: the standard catalog's member for
 * a refusal that comes from environment state rather than the body (the same
 * request is accepted once it names its package), and the code this
 * package already answers when a name is held by more than one owner
 * (`importUnmanagedPackage`). The prescription first, because a 4xx message
 * crosses the REST boundary bounded at 500 characters with its tail
 * truncated; the candidates follow, sorted, so the message is the same on
 * every driver. [ADR-0150 D3] A candidate `hidden` hides is counted, never
 * named: every write passes it, the layered read does not.
 *
 * Deliberately NOT exported from the package entry: a shared refusal between
 * this module and `protocol.ts`, as {@link packageScopedRowWhere} is a shared
 * predicate.
 */
export function packagelessAddressAmbiguityRefusal(
  verb: 'save' | 'delete' | 'publish' | 'layered read',
  type: string,
  name: string,
  packageIds: readonly string[],
  hidden?: HiddenHolderOf,
): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
  const findHidden = packageIds.some((id) => hidden?.(id) !== undefined) ? ` ${FIND_DISABLED_PACKAGE}.` : '';
  const [nothing, single] = verb === 'save'
    ? ['Nothing was written.', 'no single row to write']
    : verb === 'publish'
      ? ['Nothing was published.', 'no single draft to promote']
      : verb === 'layered read'
        ? ['Nothing was served.', 'no single row to show']
        : ['Nothing was deleted.', 'no single row to remove'];
  const err = new Error(
    `Name the package this ${verb} is for, then send it again: on the REST door add ?package= with the package id, `
    + `in process pass packageId. ${nothing} ${type} '${name}' belongs to ${packageIds.length} packages `
    + `(${holdersPhrase(packageIds, hidden)}), and a ${verb} that names none has ${single}.${findHidden}`,
  ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
  err.code = 'RESOURCE_CONFLICT';
  err.status = 409;
  return err;
}

/**
 * [#23657, ADR-0048, ADR-0070 TL;DR 1] THE draft address of an item never
 * published into a package (no active row bound to one), from the bindings of
 * its draft rows: the package-unbound draft when one is stored (ADR-0048
 * prefer-local); with none, the one package's draft when exactly one package
 * holds a draft; two or more packages is `ambiguous`, refused with
 * {@link packagelessAddressAmbiguityRefusal}; no draft at all is `none`, whose
 * key is the package-unbound row a create writes.
 *
 * One rule for every draft door that names no package, so they cannot address
 * different drafts: the draft save ({@link SysMetadataRepository.put}, through
 * `resolveWriteHead`, and so `headAt` and the strict draft read's `version`),
 * and the per-item publish and the draft discard
 * (`ObjectStackProtocolImplementation.packagelessDraftAddress` in
 * `protocol.ts`). The draft save used to write the package-unbound draft here
 * whatever was stored, so over an item whose only draft is bound to `Q` it
 * minted a second draft beside `Q`'s, while the publish and the discard acted
 * on `Q`'s.
 *
 * [#42826, ADR-0150 D3] `withheld` is stated where the item published is the
 * environment's own ({@link draftsWithheldBesideEnvironmentItem}), and says
 * which packages are disabled. There, one package's draft that a
 * disable withholds is no draft address: the reads serve the environment's
 * item with no pending draft, so the address is `none`, and the draft save
 * writes the environment's own draft. FROM (`main` a9696c4d): the save
 * overwrote the disabled package's draft, the publish promoted it and the
 * discard removed it. With no such item the address stays that draft, and the
 * doors refuse it (`packagelessHolderRefusal`, `disabledDraftAddressRefusal`).
 *
 * `drafts` is every draft row of the address read in full, never sampled
 * (#8907): `candidates` the distinct package bindings, sorted, `unbound`
 * whether a package-unbound draft is among them.
 *
 * Deliberately NOT exported from the package entry, as
 * {@link packagelessAddressAmbiguityRefusal} is not.
 */
export function unboundItemDraftAddress(
  drafts: { candidates: readonly string[]; unbound: boolean },
  withheld?: (packageId: string) => boolean,
): { kind: 'ambiguous'; candidates: readonly string[] } | { kind: 'draft' | 'none'; key: string | null } {
  if (drafts.unbound) return { kind: 'draft', key: null };
  if (drafts.candidates.length > 1) return { kind: 'ambiguous', candidates: drafts.candidates };
  const only = drafts.candidates[0];
  return only !== undefined && withheld?.(only) !== true ? { kind: 'draft', key: only } : { kind: 'none', key: null };
}

/**
 * [#42826, ADR-0150 D3/D4] The `withheld` predicate of
 * {@link unboundItemDraftAddress}: which packages' drafts the reads withhold
 * beside the ENVIRONMENT'S OWN published item. `activeRows` are the item's
 * active rows, none bound to a package. `undefined`, so the address stays the
 * one package's draft, when no such row is stored, or when each is a disabled
 * holder's customization, hidden with it ({@link packagelessRowWithheldHolder},
 * the judgment the reads ask): there the doors keep their refusal, as they do
 * over a stored body that does not parse.
 */
export function draftsWithheldBesideEnvironmentItem(
  registry: DraftWithholdingRegistry | undefined,
  type: string,
  name: string,
  activeRows: ReadonlyArray<{ metadata?: unknown }>,
): ((packageId: string) => boolean) | undefined {
  const singular = pluralToSingular(type);
  // A disable never hides a `package` item from the reads.
  if (typeof registry?.isPackageDisabled !== 'function' || singular === 'package') return undefined;
  const bodyOf = (metadata: unknown): unknown => {
    if (typeof metadata !== 'string') return metadata;
    try { return JSON.parse(metadata); } catch { return undefined; }
  };
  const environmentOwn = activeRows.some(({ metadata }) => {
    const item = bodyOf(metadata);
    if (item === null || typeof item !== 'object') return false;
    // The row's own binding is none, whatever its stored body is stamped with.
    return packagelessRowWithheldHolder(registry, singular, name, { ...item, _packageId: undefined }) === undefined;
  });
  return environmentOwn ? (packageId) => registry.isPackageDisabled!(packageId) === true : undefined;
}

/** The registry read the draft write address asks; the holder judgment reads the rest, each optional-called. */
export interface DraftWithholdingRegistry {
  isPackageDisabled?(id: string): boolean;
  /** [#43648] Asked by {@link SysMetadataRepository.put} for one member of a bundled type. */
  getArtifactItem?(type: string, name: string, currentPackageId?: string, member?: string): unknown;
}

/**
 * [ADR-0150 D4, ruling 6902014292] THE owner-key rule of the package-less
 * write address for an `action`: whether `item`, written naming no package,
 * is the ENVIRONMENT'S OWN item rather than a customization of a package's.
 * D4 keys an action `(package, objectName, name)`, so a package's action on
 * object A is not the item a body bound to object B addresses.
 *
 * `true` when `activeRows` (the item's active rows, every binding) hold a row
 * bound to a package and no such row binds the object `item` binds
 * ({@link boundObjectOf}; object-less is its own key): no package holds this
 * item, so the write is the package-unbound row and every package's row stays
 * where it is. `false` for every other type, for an item no package's row
 * holds, and as soon as one package's row binds `item`'s object: that write is
 * still the package's customization (ADR-0150 D4, R15). A stored body that
 * does not parse is read as binding `item`'s object, so it never drops a
 * holder from the key.
 *
 * One rule for every door that writes an action naming no package: the
 * publish-mode save (`protocol-save.ts`), the draft save
 * ({@link SysMetadataRepository.put}, through `resolveWriteHead`), and the
 * draft address the save's draft gates, the per-item publish, the draft
 * discard and the draft read take (`packagelessDraftAddress`,
 * `protocol-lock-version-gates.ts`).
 *
 * Deliberately NOT exported from the package entry.
 */
export function actionHeldOnlyOnOtherObjects(
  type: string,
  item: unknown,
  activeRows: ReadonlyArray<{ package_id?: unknown; metadata?: unknown }>,
): boolean {
  if (pluralToSingular(type) !== 'action') return false;
  const held = activeRows.filter(isPackageBoundRow);
  return held.length > 0 && actionRowsBindingObjectOf(item, held).length === 0;
}

/**
 * [#33904, ADR-0150 D4, ruling 6942962369] Whether `activeRows` (an action's
 * active rows, every binding) hold the ENVIRONMENT'S OWN item of the name: a
 * package-unbound row bound to an object no package's row binds
 * ({@link actionHeldOnlyOnOtherObjects}), which is no customization of a
 * package's item but an item of its own at D4's key `(package, objectName,
 * name)`. A door that names neither a package nor an object (the by-name
 * read, `?package=_env`, the delete) addresses that item first: the
 * environment's own item answers first, whatever packages hold the name. A
 * package-unbound row that does not parse is never read as one. `false` for
 * every other type.
 */
export function holdsEnvironmentOwnAction(
  type: string,
  activeRows: ReadonlyArray<{ package_id?: unknown; metadata?: unknown }>,
): boolean {
  if (pluralToSingular(type) !== 'action') return false;
  return activeRows.some((row) => {
    if (isPackageBoundRow(row)) return false;
    let body: unknown;
    try {
      body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
      return false;
    }
    return body !== null && typeof body === 'object' && actionHeldOnlyOnOtherObjects(type, body, activeRows);
  });
}

/**
 * [ADR-0150 D4] The rows of `rows` that bind the object `item` binds
 * ({@link boundObjectOf}; object-less is its own key): the rows of the action
 * item a body bound to that object addresses. A stored body that does not
 * parse is read as binding `item`'s object, so it never drops a row from the
 * key. The filter {@link actionHeldOnlyOnOtherObjects} reads.
 */
export function actionRowsBindingObjectOf<R extends { metadata?: unknown }>(item: unknown, rows: readonly R[]): R[] {
  const object = boundObjectOf(item);
  return rows.filter((row) => {
    let document: unknown;
    try {
      document = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
      return true;
    }
    return boundObjectOf(document) === object;
  });
}

/** A row bound to a package (a non-empty `package_id`). */
export function isPackageBoundRow(row: { package_id?: unknown }): boolean {
  return typeof row?.package_id === 'string' && row.package_id !== '';
}

/**
 * [ADR-0150 D4] The packages a stored package-unbound action row or draft is
 * the customization of: those whose rows in `activeRows` (the item's active
 * rows, every binding) bind the object `storedBody` binds
 * ({@link actionRowsBindingObjectOf}). Empty when it binds an object no
 * package's row binds: then it is the environment's own item. A stored body
 * that does not parse (`undefined`) counts every package's row, so it never
 * drops a holder. Sorted, each package once.
 */
export function actionCustomizationHoldersOf(
  storedBody: unknown,
  activeRows: ReadonlyArray<{ package_id?: unknown; metadata?: unknown }>,
): string[] {
  const held = activeRows.filter(isPackageBoundRow);
  const at = storedBody === undefined ? held : actionRowsBindingObjectOf(storedBody, held);
  return [...new Set(at.map((row) => String(row.package_id)))].sort();
}

/**
 * One live `watch()` subscription, as a record rather than a bare listener.
 *
 * Both halves live together because SHUTDOWN NEEDS THE SECOND ONE. A registry
 * of event sinks can only express shutdown as "send an event", and an event is
 * precisely what a filtered or numeric-`since` subscriber is entitled to drop
 * (commit 7d81c889f).
 */
interface WatchSubscription {
  /** Receives every broadcast event; applies this subscriber's own filters. */
  dispatch(evt: MetadataEvent): void;
  /**
   * Ends the iterator: settles any parked `next()` with `{ done: true }` and
   * unregisters. The SAME routine `iterator.return()` runs, so a consumer that
   * breaks its loop and a consumer whose repository shut down under it observe
   * the same thing.
   */
  terminate(): void;
}

export class SysMetadataRepository implements MetadataRepository {
  private readonly engine: SysMetadataEngine;
  private readonly orgLabel: string;

  /**
   * Local seq counter for in-memory watch() event broadcasts. Mirrors
   * the durable `event_seq` we write into `sys_metadata_history` on
   * each successful put/delete — assigned AFTER the transaction commits
   * so we never broadcast events that got rolled back.
   */
  private seqCounter = 0;
  /**
   * Every live `watch()` subscription. See {@link WatchSubscription} for why
   * the terminator is held here next to the event sink.
   */
  private readonly watchers = new Set<WatchSubscription>();
  private closed = false;

  /** Table name for the durable event log. */
  private readonly historyTable = 'sys_metadata_history';

  /**
   * #4867 — once-only reporting for the history-counter read seam.
   *
   * The history table is readable or it is not; repeating the same paragraph
   * once per aborted write turns a real degradation into noise people learn to
   * skim, which is what made the #4420 `warn` unreadable in the first place.
   * Reset (with an `info`) on the next successful read, so an outage and its
   * recovery each say themselves exactly once. Suppressing the *message* never
   * suppresses the *failure*: every occurrence still throws.
   */
  private historyCounterFailureReported = false;

  constructor(opts: SysMetadataRepositoryOptions) {
    this.engine = opts.engine;
    this.orgLabel = opts.orgLabel ?? 'system';
  }

  /**
   * Run `cb` inside `engine.transaction(...)` if the engine supports it,
   * otherwise fall through to a direct call. Matches the real
   * `ObjectQL.transaction` semantics — a test fake with no `transaction`,
   * and an engine whose driver cannot roll back (no `beginTransaction`, or
   * `supports.transactionsUnsupported` as remote Turso declares), get no
   * rollback: the degrade ADR-0119 D1 declares. A SQL driver is not by
   * itself a guarantee of rollback (ADR-0067, 2026-11-12 amendment); the
   * in-memory driver does roll back, by restoring a snapshot of its whole
   * store to its state at begin: no isolation, and a rollback also discards
   * what other callers wrote since that begin.
   */
  private async withTxn<T>(cb: (ctx: any) => Promise<T>): Promise<T> {
    if (typeof this.engine.transaction === 'function') {
      // ADR-0067 D2: after a transaction that does not commit, the reads answer only committed rows.
      return retireOverlayCacheOnRollback(this.engine, () =>
        this.engine.transaction!(async (ctx: any) => {
          try {
            return await cb(ctx);
          } finally {
            // [#42731] MySQL's first-row turn, when this write took it (a log
            // with no numbered row): let go on this connection, never in the pool.
            await releaseEventLogBootstrapLock(this.engine, this.historyTable, ctx);
          }
        }),
      );
    }
    return cb(undefined);
  }

  /**
   * Read the current overlay row. Returns null if no row exists —
   * callers (e.g. LayeredRepository) fall through to lower layers.
   *
   * `opts.state` selects which lifecycle row to read: defaults to the
   * live published row (`'active'`). Pass `'draft'` to read the pending
   * unpublished revision (if any).
   *
   * **The body is VERBATIM — no ADR-0087 conversion (#3903 boundary).** This
   * repository is the version layer, and every caller wants the bytes that
   * were written, not today's canonical rendering of them:
   *   - `saveMetaItem` / `revertCommit` / `deleteMetaItem` read only `hash`
   *     (parent-version lineage and existence probes) — converting would
   *     change the body a hash was computed over and break the pairing;
   *   - `diffMeta` compares this body against `sys_metadata_history` bodies,
   *     which are verbatim by design. Converting one side only would render
   *     the conversion itself as a user-authored change in the diff.
   * Metadata that is *served to a consumer* is converted one layer up, at the
   * `ObjectStackProtocolImplementation` read seams. The lone exception worth
   * knowing: the seed body captured for `publishPackageDrafts` flows from here
   * into `applySeedBodies`, which IS a serving path — vacuous today because no
   * conversion targets the seed/dataset surface, but the seam to wire if one
   * ever lands.
   */
  async get(
    ref: MetaRef,
    /**
     * [#22877] `member` — the bundle member to read, for a type whose
     * identity is a pair (`'zh-CN'` of an `email_template`); omitted, the
     * canonical member, which is what a bare-name read answers. Ignored for
     * every other type. A LOCAL extension, as `state` and `packageId` are.
     */
    opts?: {
      state?: OverlayState;
      packageId?: string | null;
      member?: string | null;
      /** [#44844] The item's rows, already read ({@link itemRows}): the answer is picked from them. */
      rows?: readonly StoredItemRow[];
    },
  ): Promise<MetadataItem | null> {
    this.assertOpen();
    const state = opts?.state ?? 'active';
    // ADR-0048 — when a package scope is supplied, resolve the row owned by
    // that package (used by saveMetaItem to read the correct parent-version
    // lineage before an upsert). Omitted → legacy "any package" match.
    //
    // [#21911, ADR-0096] This read, and every store call of `put`, `delete`,
    // `promoteDraft`, `restoreVersion`, `listDrafts` and the two lineage
    // counters — and [#21908] the reads of `getByHash`, `list`, `history` and
    // `watch`'s replay — carries the explicit system opt-in (`{ ...ctx, isSystem: true }`
    // inside a transaction, so the handle rides along): the repository is
    // platform plumbing under a door that already authorized the caller, and
    // it scopes its own rows by organization. None of them reaches the data
    // engine as a principal-less context.
    const where = this.whereFor(
      ref,
      state,
      opts && 'packageId' in opts ? (opts.packageId ?? null) : undefined,
      overlayMemberValue(ref.type, opts?.member),
    );
    const row = opts?.rows
      ? pickItemRow(opts.rows, where)
      : await this.findEnvironmentRow({ where, context: { isSystem: true } });
    if (!row) return null;
    return this.rowToItem(ref, row);
  }

  /**
   * [#44844] Every stored row of one item in ONE read: both lifecycles, every
   * package and every bundle member, without a legacy organization's
   * ({@link findEnvironmentRow}). The rows {@link headAt} and {@link get} pick
   * from when they are handed them (`rows`), and the ones {@link put} reads
   * inside its transaction (`ctx`), where it is always asked anew. Never cached
   * here: how long an answer is held is its caller's.
   *
   * @throws The driver's error, unchanged.
   */
  private async itemRows(ref: { type: string; name: string }, ctx?: Record<string, unknown>): Promise<StoredItemRow[]> {
    this.assertOpen();
    const context = { ...ctx, isSystem: true };
    return this.withoutLegacyOrganizationRows<StoredItemRow>(
      await this.engine.find('sys_metadata', { where: { type: ref.type, name: ref.name }, context }),
      context,
    );
  }

  /**
   * [#44844] The rows an address that states its whole key is resolved from:
   * the one row stored at it, or none. One statement, as {@link itemRows} is,
   * for a question no other row of the item bears on.
   */
  private async rowsAtKey(
    ref: Pick<MetaRef, 'type' | 'name'>,
    state: OverlayState,
    packageId: string | null | undefined,
    member: string | null | undefined,
    ctx?: Record<string, unknown>,
  ): Promise<StoredItemRow[]> {
    const row = await this.findEnvironmentRow({
      where: this.whereFor(ref, state, packageId ?? null, member),
      context: { ...ctx, isSystem: true },
    });
    return row ? [row] : [];
  }

  /**
   * [#22128] The stored HEAD of one write address: the row a {@link put} with
   * the same `state` and `packageId` upserts — and so the row its optimistic
   * lock judges a parent against — served as {@link get} serves a row (its
   * version is the one {@link lockAccepts} accepts), or `null` when that put
   * would create; and the package binding that put writes under (`packageId`
   * here: the named package, the one a package-less draft inherits, or `null`
   * for the package-unbound row).
   *
   * Ask this, never {@link get}, for anything a write at an address compares
   * against — its parent, or the stored body it carries a withheld credential
   * forward from. `get` reads a row at the key it is handed; a write's key is
   * not always the key its caller named. A `draft` put that names no package
   * inherits the package of the item's active row (#11087), so
   * `get(ref, { state: 'draft', packageId: null })` reads the package-UNBOUND
   * row while the put upserts, and locks against, the inherited one. A parent
   * taken from that read is `null` for a draft that exists, and an unpinned
   * (ADR-0008 last-writer-wins) save was refused 409 by its own lock.
   *
   * Every answer comes from ONE resolution, {@link resolveWriteHead}.
   */
  async headAt(
    ref: MetaRef,
    /**
     * [#22877] `member` — the bundle member the write addresses: a save takes
     * it from the body it writes, so a caller asking for that save's head
     * passes the body's member (see {@link get} for the rest).
     */
    opts: {
      state?: OverlayState;
      packageId?: string | null;
      member?: string | null;
      /**
       * [ADR-0150 D4] The body the write carries, as {@link put} is handed it:
       * an action draft's inherited binding is keyed by its object
       * ({@link actionHeldOnlyOnOtherObjects}), so the head is the row that
       * put writes. Omitted, the binding is inherited by name.
       */
      body?: unknown;
      /** [#44844] The item's rows, already read ({@link itemRows}): the answer is picked from them. */
      rows?: readonly StoredItemRow[];
    },
  ): Promise<{ head: MetadataItem | null; packageId: string | null }> {
    this.assertOpen();
    const state = opts.state ?? 'active';
    const member = overlayMemberValue(ref.type, opts.member);
    // A caller that states the whole key asks for that one row; a draft naming
    // no package takes its package from the item's other rows.
    const rows = opts.rows ?? (state === 'draft' && opts.packageId == null
      ? await this.itemRows(ref)
      : await this.rowsAtKey(ref, state, opts.packageId, member));
    const { row, targetPackageId } = this.resolveWriteHead(ref, rows, state, opts.packageId, member, opts.body);
    return { head: row ? this.rowToItem(ref, row) : null, packageId: targetPackageId };
  }

  /**
   * [#22128] THE write-address resolution: for a write of `state` that names
   * `packageId`, the row it upserts (`row`, `null` for a create) and the
   * binding it stamps on a create (`targetPackageId`). {@link put} runs it
   * inside its transaction for its lock and its stamp; {@link headAt} runs it
   * for a caller that needs the parent the lock will judge.
   *
   * [#44844] It reads nothing: every row it weighs is picked from `rows`, the
   * item's rows as one {@link itemRows} answered them, by the `where` it used
   * to send the store for each.
   *
   * ADR-0048 — a write is not a search: it upserts exactly one
   * `(org, type, name, package_id)` row, so its scope is always a concrete
   * package or the unbound row — never {@link get}'s "any package" match.
   * #6215 was a caller (`restoreVersion`) whose silence about the binding was
   * resolved to `null` here, so the lock looked up a row that does not exist
   * for every package-bound overlay. Callers state their scope; nothing here
   * decides it but the documented `PutOptions.packageId` default
   * (omitted/undefined = the env-local, unbound row) and the draft
   * inheritance below. A row for package B is never found for a save naming
   * package A.
   *
   * [#11087] Draft-save package inheritance. A `state='draft'` save is a
   * pending change OVER the published row, and every package-scoped consumer
   * — `listDrafts({ packageId })`, the console's pending-changes surfaces,
   * `publishPackageDrafts` — keys drafts by `package_id`. A caller that names
   * no base (the console's plain `?mode=draft` save) used to stamp NULL even
   * when the row it overlays is package-bound, producing an "orphan draft"
   * that no package view counts and no per-package publish can ever promote
   * (measured live: `_drafts` lists it, `_drafts?packageId=` does not).
   * Inherit the overlaid ACTIVE row's binding instead. An explicit
   * `packageId` is untouched (a caller that states its base keeps it,
   * ADR-0048), and with no active row — a brand-new item drafted first —
   * there is nothing to inherit from the active rows (the draft rows decide,
   * [#23657] below).
   *
   * [#23297] The binding inherited is read from EVERY active row of the
   * address, never from the first row a package-agnostic `findOne` returns
   * (a driver-order coin toss, #8907):
   *
   *  - bound to one package (a package-less row beside it is not a second
   *    package, #23165's rule for the direct save): the draft inherits it,
   *    whatever order the store returns the rows in;
   *  - [ADR-0150 D4] an action draft whose body (`body`, when the caller
   *    hands it) binds an object none of those rows binds: the environment's
   *    own draft, inheriting no package, whatever the number of bindings
   *    ({@link actionHeldOnlyOnOtherObjects}); the cases below are the rest;
   *  - bound to two or more: the draft has no single package to go into, so
   *    the resolution names no package and reports the bindings in
   *    `ambiguousPackages`. {@link put} refuses the write
   *    ({@link packagelessAddressAmbiguityRefusal}, the refusal the direct save
   *    and the delete answer); {@link headAt} answers the package-unbound
   *    draft key, so a read's version token never names a package picked by
   *    storage order;
   *  - [#23657] bound to none (an item never published into a package): the
   *    address is read from the item's draft rows
   *    ({@link unboundItemDraftAddress}, the rule the per-item publish and the
   *    draft discard naming no package take): the package-unbound draft, else
   *    the one package's draft, else, with two or more packages' drafts,
   *    `ambiguousPackages`, refused by {@link put} as above. No draft at all
   *    keeps the package-less semantics of a brand-new item drafted first, and
   *    so does a disabled package's one draft beside the environment's own
   *    published row, which is passed over
   *    ([#42826] {@link draftsWithheldBesideEnvironmentItem}).
   *  - Beside a disabled package's rows, which are left out of all of the
   *    above, an item with no active row left that one enabled package ships
   *    is bound to that package ({@link shipperBesideHiddenRowsOf}).
   *
   * [#22877] A write addresses ONE bundle member of a type whose identity is
   * a pair: `member` is that member as {@link OVERLAY_MEMBER_COLUMN} stores
   * it (`null` the canonical one), and every lookup below — the inherited
   * base included — is narrowed to it. `undefined` for every other type, whose
   * lookups carry no member predicate at all.
   */
  private resolveWriteHead(
    ref: Pick<MetaRef, 'type' | 'name'>,
    rows: readonly StoredItemRow[],
    state: OverlayState,
    packageId: string | null | undefined,
    member?: string | null,
    /**
     * [ADR-0150 D4] The body the write carries, when the caller has it
     * ({@link put}); it keys an action's inherited binding by its object
     * ({@link actionHeldOnlyOnOtherObjects}). Omitted, the binding is inherited
     * by name, as before.
     */
    body?: unknown,
  ): { row: any | null; targetPackageId: string | null; ambiguousPackages?: readonly string[] } {
    let targetPackageId: string | null = packageId ?? null;
    let ambiguousPackages: readonly string[] | undefined;
    if (state === 'draft' && packageId == null) {
      // The overlaid base is the environment's active row, as the draft list
      // reads it (ADR-0131 D6: every row is the environment's) — a lookup
      // that missed it found nothing for exactly the console-session saves
      // this inheritance exists for
      // (measured live: an org-scoped view draft stayed `package_id NULL`
      // over an env-wide active row bound to `app.k9qk`).
      const activeWhere: Record<string, unknown> = {
        type: ref.type,
        name: ref.name,
        state: 'active',
      };
      if (member !== undefined) activeWhere[OVERLAY_MEMBER_COLUMN] = member;
      // [#23297] Every active row, never the first one: see this method's
      // header.
      // [#43184] …of the rows that count for a write naming no package: the
      // door's own judgment ({@link hiddenRowsOf}), asked of the rows this
      // write read, so the draft lands where the door judged it.
      const stored = { active: pickItemRows(rows, activeWhere), draft: pickItemRows(rows, { ...activeWhere, state: 'draft' }) };
      const hidden = hiddenRowsOf(this.engine, {
        type: ref.type, name: ref.name, body,
        published: stored.active,
        draftPackages: stored.draft.filter(isPackageBoundRow).map((row) => String(row.package_id)),
      });
      const counts = (row: StoredItemRow): boolean => hidden?.hidesRow(row) !== true;
      const activeRows = stored.active.filter(counts);
      const bindings = new Set<string>();
      for (const activeRow of activeRows) {
        if (typeof activeRow?.package_id === 'string' && activeRow.package_id !== '') bindings.add(activeRow.package_id);
      }
      // [Epic ruling 6781691009] …and where the only published rows are ones
      // that do not count, the one enabled package that ships the item, as the
      // door's address is ({@link shipperBesideHiddenRowsOf}).
      if (hidden !== undefined && activeRows.length === 0) {
        const shipper = shipperBesideHiddenRowsOf(this.engine, {
          type: ref.type, name: ref.name, member, body, published: stored.active,
        });
        if (shipper !== null) bindings.add(shipper);
      }
      // [ADR-0150 D4, ruling 6902014292] An action draft whose body binds an
      // object no package's active row binds the name to is the environment's
      // own draft: it inherits no package, and no package's row is touched.
      if (body !== undefined && actionHeldOnlyOnOtherObjects(ref.type, body, activeRows)) {
        targetPackageId = null;
      } else if (bindings.size === 1) targetPackageId = [...bindings][0] ?? null;
      else if (bindings.size > 1) ambiguousPackages = [...bindings].sort();
      else {
        // [#23657, ADR-0070 TL;DR 1] No active row bound to a package (an
        // item never published into one): the address is read from the
        // item's DRAFT rows, by the rule the per-item publish and the draft
        // discard naming no package take ({@link unboundItemDraftAddress}).
        // A package-unbound draft keeps the address; with none, the one
        // package's draft is the address, never a package-unbound draft
        // minted beside it, unless a disable withholds that draft beside the
        // environment's own published row (#42826); two or more packages'
        // drafts is refused by {@link put}, as for two packages' active rows.
        const draftBindings = new Set<string>();
        let unbound = false;
        for (const draftRow of stored.draft.filter(counts)) {
          if (typeof draftRow?.package_id === 'string' && draftRow.package_id !== '') draftBindings.add(draftRow.package_id);
          else unbound = true;
        }
        const address = unboundItemDraftAddress(
          { candidates: [...draftBindings].sort(), unbound },
          draftsWithheldBesideEnvironmentItem(this.engine.registry, ref.type, ref.name, activeRows),
        );
        if (address.kind === 'ambiguous') ambiguousPackages = address.candidates;
        else targetPackageId = address.key;
      }
    }
    let row = pickItemRow(rows, this.whereFor(ref, state, targetPackageId, member));
    // [#11087] Orphan-draft adoption: when the package binding above was
    // INHERITED (caller named none), a pre-fix draft for the same
    // (org, type, name) sits at `package_id NULL` and the scoped lookup
    // misses it — creating a second draft row would fork the pending change.
    // That package-less row is the one the write updates; `put`'s stamp
    // (`existingPkg ?? targetPackageId`) then adopts it into the package.
    if (!row && state === 'draft' && packageId == null && targetPackageId !== null) {
      row = pickItemRow(rows, this.whereFor(ref, state, null, member));
      // [ADR-0150 D4, ruling 6902014292] …but never an action draft bound to
      // another object than the body: that is the environment's own pending
      // draft of its own item, not a pre-fix draft of the package's, and it
      // stays where it is (the one rule's object filter,
      // {@link actionRowsBindingObjectOf}).
      if (
        row
        && body !== undefined
        && pluralToSingular(ref.type) === 'action'
        && actionRowsBindingObjectOf(body, [row]).length === 0
      ) {
        row = null;
      }
    }
    return { row, targetPackageId, ...(ambiguousPackages ? { ambiguousPackages } : {}) };
  }

  /**
   * The ACTIVE row a draft bound to `targetPackageId` replaces once published
   * ({@link promoteDraft} writes the draft's binding): that package's row,
   * else the package-less one a read of that package is served (ADR-0048
   * prefer-local), else `null`, and the draft is a new item. Picked from the
   * `rows` the caller read inside its transaction, so the row answered is the
   * one the save sees.
   */
  private activeRowUnderDraft(
    ref: Pick<MetaRef, 'type' | 'name'>,
    rows: readonly StoredItemRow[],
    targetPackageId: string | null,
    member: string | null | undefined,
  ): StoredItemRow | null {
    const own = pickItemRow(rows, this.whereFor(ref, 'active', targetPackageId, member));
    if (own || targetPackageId === null) return own;
    return pickItemRow(rows, this.whereFor(ref, 'active', null, member));
  }

  /**
   * [#43648] Whether a save changes an item an app ships in code: its body
   * declares the shipped item it `overrides` (the customization package's
   * row, which the override write gate has judged), or the write is stated as
   * `override-artifact`. The intent is stated per NAME, so for a bundled type
   * the registry is asked for the member `body` writes: a language the app
   * does not ship is a new item.
   */
  private editsShippedItem(
    ref: Pick<MetaRef, 'type' | 'name'>,
    body: Record<string, unknown>,
    intent: MetadataWriteIntent | undefined,
  ): boolean {
    if (declaresOverride(body)) return true;
    if (intent !== 'override-artifact') return false;
    const type = pluralToSingular(ref.type);
    const member = itemDiscriminator(type, body);
    if (member === undefined) return true;
    return this.engine.registry?.getArtifactItem?.(type, ref.name, undefined, member) !== undefined;
  }

  /**
   * [#24395] The draft row's `draft_changes` after a draft {@link put} of
   * `body` over `existing` (the draft row it updates, `null` for its first
   * save): the serialized entries to write, or `undefined` when they do not
   * change (the save changed no key path), so the column is left as it was.
   *
   * The body the save replaced is the draft row's; for the draft's first save
   * it is `published`, the row {@link activeRowUnderDraft} answers. With
   * neither the save created the item as a draft, recorded as `[]`, the whole
   * body.
   */
  private recordDraftChanges(
    ref: Pick<MetaRef, 'type' | 'name'>,
    body: Record<string, unknown>,
    existing: any | null,
    published: any | null,
    stamp: DraftChangeStamp,
  ): string | undefined {
    const replaced = existing ?? published;
    // [ADR-0168 D4.7] An unreadable pair adjustment row holds no content, so a
    // draft written over it changes every path it states.
    const before = replaced ? servedRowBody(ref.type, replaced) : undefined;
    const paths = draftChangedPaths(before, body, ref.type);
    if (paths.length === 0) return undefined;
    const kept = existing ? storedDraftChanges(existing.draft_changes) ?? [] : [];
    return JSON.stringify(mergeDraftChanges(kept, paths, stamp));
  }

  /**
   * Resolve a historical version by content hash (ADR-0009).
   *
   * Looks up `sys_metadata_history` by `(type, name, checksum)`. Returns null if no row matches. `executionPinned` types
   * are guaranteed to find their body here because history GC skips
   * them.
   */
  async getByHash(ref: MetaRef, hash: string): Promise<MetadataItem | null> {
    this.assertOpen();
    const full = this.fullRef(ref);
    // [#21908] The explicit system opt-in, as `get` carries — see its note.
    const row = await this.engine.findOne(this.historyTable, {
      where: {
        type: full.type,
        name: full.name,
        checksum: hash,
      },
      context: { isSystem: true },
    });
    if (!row) return null;
    const rawBody = (row as any).metadata;
    if (rawBody === null || rawBody === undefined) {
      // Tombstone — body is gone, do not resurrect.
      return null;
    }
    const body =
      typeof rawBody === 'string' ? JSON.parse(rawBody) : (rawBody as Record<string, unknown>);
    return {
      ref: { ...full, version: undefined },
      body: body as Record<string, unknown>,
      hash,
      parentHash: (row as any).previous_checksum ?? null,
      // #4556 — a null `recorded_by` means the write had no actor. Rendering
      // that as the string 'unknown' invents an identity the column never
      // held, which is the same declared-≠-actual defect on the read side.
      authoredBy: ((row as any).recorded_by as string | null | undefined) ?? null,
      // [#13997] `recorded_at` is a declared `Field.datetime`, so on Postgres
      // and MySQL it materialises as a JS `Date` — see `canonicalIsoInstant`.
      authoredAt: canonicalIsoInstant((row as any).recorded_at) ?? new Date(0).toISOString(),
      message: (row as any).change_note ?? undefined,
      seq: ((row as any).event_seq as number) ?? 0,
    };
  }

  /**
   * [#39998 follow-up] Take the name's store lock inside the caller's open
   * (ambient) transaction, so the reads that follow it there see every
   * committed write of the name. Outside a transaction, or on a store that
   * needs none, nothing runs: this never opens one.
   *
   * For a caller outside this package that opens its own transaction and reads
   * the name in it before it writes. {@link put} needs no such call: it takes
   * the lock itself, before the rows it reads.
   */
  async lockName(ref: Pick<MetaRef, 'type' | 'name'>): Promise<void> {
    this.assertOpen();
    await lockMetadataName(this.engine, ref);
  }

  /**
   * [#40196] {@link lockName} for every name a multi-name write will put, all
   * taken before the first put, in the one order every such writer shares
   * (`lockMetadataNames`), so two overlapping writers queue instead of
   * deadlocking. Same transaction rules as {@link lockName}.
   */
  async lockNames(refs: Iterable<{ type: string; name: string }>): Promise<void> {
    this.assertOpen();
    await lockMetadataNames(this.engine, refs);
  }

  async put(ref: MetaRef, spec: unknown, opts: OverlayPutOptions): Promise<PutResult> {
    this.assertOpen();
    // [#7682] The base the caller NAMED is part of the authorization question,
    // not just of the row key: `assertAllowed` reports the package door when
    // that base is read-only. `opts.packageId` (not the `targetPackageId`
    // resolution of {@link write}) on purpose — `undefined` means "the caller
    // named no base", which is the ordinary env-local overlay and must keep the
    // type-door codes; `?? null` there is a ROW-KEY default, a different fact.
    this.assertAllowed(ref, 'save', opts.intent, opts.packageId, opts.namesNoPackage === true
      ? hiddenHolderOf(this.engine, ref.type, ref.name, [opts.packageId]) : undefined);
    // [#44844] A published row is written at the key its caller stated, so
    // that row is all this write judges. A draft weighs the item's other rows
    // (its package, the published row it edits), and so does a caller's own
    // question (`refusalAt`).
    const key = opts.state !== 'draft' && !opts.refusalAt
      ? { packageId: opts.packageId, member: overlayMemberOfBody(ref.type, (spec ?? {}) as Record<string, unknown>) }
      : undefined;
    return this.write(ref, () => ({ spec, opts }), key);
  }

  /**
   * [#44844] THE write of one row: one transaction in which the item's rows are
   * read once, `prepare` says from them what is written, and the lock, the
   * parent row and the history append follow. {@link put} states its write as
   * it was handed it; {@link promoteDraft} takes the draft it promotes, and the
   * published row it replaces, from the rows read here, so what it judges and
   * what the write locks are one read. A `prepare` that throws writes nothing.
   *
   * @param key - The published row the write judges, when it judges no other;
   *        omitted, every row of the item is read.
   */
  private async write(
    ref: MetaRef,
    prepare: (rows: readonly StoredItemRow[]) => { spec: unknown; opts: OverlayPutOptions },
    key?: { packageId: string | null | undefined; member: string | null | undefined },
  ): Promise<PutResult> {
    // Run all reads + writes inside one transaction so the optimistic
    // lock, the parent-row mutation, and the history append are atomic.
    const result = await this.withTxn(async (ctx) => {
      // [#39998 follow-up] The writers of one name take turns, across both
      // lifecycles, before anything below reads (`sys-metadata-name-lock.ts`).
      await lockMetadataName(this.engine, ref, ctx);
      // [#44844] Where no transaction serializes the writers (remote Turso,
      // the one face where each statement is a round trip), the two history
      // counters are asked for together with the item's rows. They judge
      // nothing: a taken number is refused by the unique index and derived
      // again ({@link appendHistoryRow}), as before. Inside a transaction they
      // are read after the judgement, one after the other, so that a write
      // refused or unchanged never takes the event log's lock (#42731).
      const counters = (ctx as { transaction?: unknown } | undefined)?.transaction == null
        ? {
          version: this.newestHistoryNumber('version', { type: ref.type, name: ref.name }, ctx),
          eventSeq: this.newestHistoryNumber('event_seq', {}, ctx),
        }
        : undefined;
      // Awaited where the number is needed; a write that ends before that
      // reads neither, and says nothing of a history it did not need.
      counters?.version.catch(() => undefined);
      counters?.eventSeq.catch(() => undefined);
      const rows = key
        ? await this.rowsAtKey(ref, 'active', key.packageId, key.member, ctx)
        : await this.itemRows(ref, ctx);
      const { spec, opts } = prepare(rows);
      const state: OverlayState = opts.state ?? 'active';
      const body = (spec ?? {}) as Record<string, unknown>;
      // [#21790] Hashed AS ITS TYPE: a map the spec declares ordered (an
      // object's `fields`) keeps its key order, so a pure reorder is a change.
      const hash = hashSpec(body, ref.type);
      // [#22877] The bundle member this write addresses, from the BODY it
      // writes (`itemDiscriminator`, the identity's one declaration) — never a
      // caller's say-so, so a row's member and its body cannot disagree. Two
      // locales of one email template are two rows; `undefined` for every type
      // whose identity is `name` alone, whose rows never carry the column.
      const member = overlayMemberOfBody(ref.type, body);
      const refusal = await opts.refusalAt?.({ headAt: (at, asked) => this.headAt(at, { ...asked, rows }) });
      if (refusal) throw refusal;
      // [#22128] The row this write upserts and the binding it stamps on a
      // create, from THE write-address resolution ({@link resolveWriteHead}):
      // the one {@link headAt} answers too, so the head a caller was served
      // for this address is the head this lock judges.
      const { row: existing, targetPackageId, ambiguousPackages } = this.resolveWriteHead(
        ref, rows, state, opts.packageId, member, body,
      );
      // [#23297] A draft that names no package, of an item whose active rows
      // are bound to two or more packages, has no single row to write: refused
      // before anything is written, as the direct save is (#23165).
      if (ambiguousPackages) {
        throw packagelessAddressAmbiguityRefusal(
          'save', ref.type, ref.name, ambiguousPackages, hiddenHolderOf(this.engine, ref.type, ref.name, ambiguousPackages),
        );
      }
      // The row's stored stamp, as written: the parent link this write records
      // (`previous_checksum`, the event's `parentHash`) and the no-op check's
      // input. `null` for a row stored without one.
      const existingHash: string | null = existing?.checksum ?? null;
      // [#21978] The lock judges the parent against the version the row is
      // SERVED as — see {@link lockAccepts}.
      if (!this.lockAccepts(ref, existing, opts.parentVersion)) {
        throw new ConflictError(this.fullRef(ref), opts.parentVersion, this.lockHead(ref, existing));
      }

      // No-op short-circuit: identical body → no write, no history row,
      // no event. We re-yield the existing item so callers see the
      // canonical hash but the seqCounter is unchanged.
      //
      // [#21790] The version handed back is the row's STORED stamp, not this
      // write's hash. The two are one value except on a row stamped before
      // its type's canonical form changed (see `storedBodyUnchanged`), where
      // the stored stamp is the version every reader was given and the one
      // the next write's optimistic lock compares against — answering with
      // the re-derived hash instead would turn the caller's next save into a
      // conflict with a row nobody touched.
      if (existing && this.storedBodyUnchanged(ref, existing, existingHash, hash)) {
        const item = this.rowToItem(ref, existing);
        return { skipped: true as const, version: item.hash, seq: item.seq, item };
      }

      const now = new Date().toISOString();
      // The published row this draft's first save edits, `null` for any other
      // write. Read once, for the operation and the draft's provenance.
      const published = state === 'draft' && !existing
        ? this.activeRowUnderDraft(ref, rows, targetPackageId, member)
        : null;
      // [#43648] `create` is for an item that did not exist. The write may be
      // an edit with no row of its own yet: the first draft after a publish,
      // or the first save over an item an app ships.
      const baseOp: 'create' | 'update' =
        existing || published || this.editsShippedItem(ref, body, opts.intent) ? 'update' : 'create';
      const op: ExtendedOperation = opts.opType ?? baseOp;

      // Per-(org,type,name) lineage counter. Use MAX from history so
      // delete+recreate continues incrementing instead of restarting
      // at 1 (which the prior `sys_metadata.version` semantics did).
      const version = await this.nextItemVersion(ref, ctx, counters?.version);
      // Per-org monotonic event log cursor.
      const eventSeq = await this.nextEventSeq(ctx, counters?.eventSeq);
      // [#27539, ADR-0073 D3] The context every write below runs under. The
      // write is AUTHORIZED as the system (the door already authorized the
      // save), so the actor rides as `attributedUserId` — the attribution
      // channel the audit writer reads into `sys_audit_log.user_id` — and
      // never as `userId`, which every caller-gating hook would read as the
      // caller. No actor → no key: the write stays unattributed, as before.
      const writeContext = {
        ...ctx,
        isSystem: true,
        ...(opts.actor ? { attributedUserId: opts.actor } : {}),
      };

      const parentRowData: Record<string, unknown> = {
        type: ref.type,
        name: ref.name,
        metadata: JSON.stringify(body),
        checksum: hash,
        state,
        version,
        updated_at: now,
        // [#23033] The header's `actor → updated_by`, on every write. Written
        // HERE because nothing below stamps it: the row goes in under
        // `isSystem` with no user on the context, and the engine's audit hooks
        // stamp the `*_by` pair only from `session.userId`. No actor → NULL,
        // never a placeholder user — the `recorded_by` rule (#4556), since
        // both are `lookup('sys_user')`. History's `recorded_by` below stays
        // as it was: the same actor, on the event row.
        updated_by: opts.actor ?? null,
      };
      // [#22877] Only for a type whose identity is a pair: every other type's
      // row payload stays byte-identical to what it was before the column.
      if (member !== undefined) parentRowData[OVERLAY_MEMBER_COLUMN] = member;
      // Software-package binding (Studio package authoring workspace).
      // Create: stamp with the requested package (or null). Update: preserve
      // an existing non-null binding so an edit made with a different package
      // selected never silently re-binds the row; only fill a null binding.
      if (existing) {
        const existingPkg = (existing as { package_id?: string | null }).package_id ?? null;
        parentRowData.package_id = existingPkg ?? targetPackageId;
      } else {
        parentRowData.package_id = targetPackageId;
      }
      // [#24395] The draft's per-key provenance, recorded in this transaction
      // against the body this write replaces: the draft row's, else (the
      // draft's first save) the published row's, else nothing (`[]`, the whole
      // body). Only a column that changes is written.
      if (state === 'draft' && opts.draftChangesBy !== undefined) {
        const draftChanges = this.recordDraftChanges(ref, body, existing, published, {
          by: opts.draftChangesBy,
          actor: opts.actor ?? null,
          at: now,
          ...(opts.draftChangesClient ? { client: opts.draftChangesClient } : {}),
        });
        if (draftChanges !== undefined) parentRowData.draft_changes = draftChanges;
      }
      let createdRowId: string | undefined;
      if (existing) {
        const existingId = (existing as { id?: string }).id;
        if (existingId === undefined) {
          throw new Error(
            `SysMetadataRepository.put: existing row for ${ref.type}/${ref.name} has no id column`,
          );
        }
        await this.engine.update('sys_metadata', parentRowData, {
          where: { id: existingId },
          context: writeContext,
        });
      } else {
        parentRowData.created_at = now;
        // [#23033] Who created the row: the first write's actor, set on the
        // insert only — an update never names `created_by`, so it keeps it.
        parentRowData.created_by = opts.actor ?? null;
        // [#38984] The new row's id, which undoing this write on a connection
        // with no transaction addresses (see the history append below).
        createdRowId = (await this.engine.insert('sys_metadata', parentRowData, { context: writeContext }))?.id;
      }

      // Durable history append — same transaction, so the parent write
      // and the audit row commit together or roll back together.
      //
      // [#38984] Where `withTxn` gave no transaction (remote Turso), there is
      // no rollback: the append re-derives a taken `event_seq` and, when it
      // cannot land, undoes the parent write above while that row still holds
      // this write ({@link appendHistoryRow}). The seq it returns is the one
      // stored, which the item, the result and the broadcast carry.
      //
      // [ruling 6677709817 (c)] The snapshot withholds every position the
      // type's redactor marks withheld AND not carried forward (a connector's
      // undeclared `auth` keys), whatever produced this body — a save, a
      // publish, a revert to an older snapshot — so no new history row keeps
      // what the save drains from the live row. Every other body is stored as
      // written; `checksum` keeps naming the live row's stamp.
      const storedSeq = await this.appendHistoryRow(
        ctx,
        ref,
        'save',
        eventSeq,
        {
          id: this.uuid(),
          type: ref.type,
          name: ref.name,
          version,
          operation_type: op,
          metadata: JSON.stringify(historySnapshotBody(ref.type, body)),
          checksum: hash,
          previous_checksum: existingHash,
          change_note: opts.message,
          source: opts.source ?? 'sys-metadata-repo',
          // [ADR-0150 D3/D4, #32905] Whose row this snapshot is of.
          ...historySnapshotPackageColumn(ref.type, parentRowData.package_id as string | null | undefined),
          // #4556 — `recorded_by` is a lookup('sys_user'). A write with no
          // actor stores NULL, never a sentinel string: an id that resolves
          // to no row is a foreign key that lies.
          recorded_by: opts.actor ?? null,
          recorded_at: now,
        },
        writeContext,
        // Undo, only while the row still holds this write: a row another
        // writer replaced (or removed) since is theirs, and this write is
        // already not stored there.
        async () => {
          const rowId = existing ? (existing as { id?: string }).id : createdRowId;
          if (rowId === undefined) throw new Error(`the ${ref.type}/${ref.name} row this save wrote has no id to address`);
          const current = await this.engine.findOne('sys_metadata', {
            where: { id: rowId },
            context: { ...ctx, isSystem: true },
          });
          if (!current || (current as { checksum?: unknown }).checksum !== hash) return false;
          if (existing) {
            const restored: Record<string, unknown> = {};
            for (const key of Object.keys(parentRowData)) {
              restored[key] = (existing as Record<string, unknown>)[key] ?? null;
            }
            await this.engine.update('sys_metadata', restored, { where: { id: rowId }, context: writeContext });
          } else {
            await this.engine.delete('sys_metadata', { where: { id: rowId }, context: writeContext });
          }
          return true;
        },
      );

      const item: MetadataItem = {
        ref: this.fullRef(ref),
        body,
        hash,
        parentHash: existingHash,
        authoredBy: opts.actor,
        authoredAt: now,
        message: opts.message,
        seq: storedSeq,
      };

      return {
        skipped: false as const,
        version: hash,
        seq: storedSeq,
        item,
        op,
        existingHash,
        now,
        source: opts.source ?? 'sys-metadata-repo',
        message: opts.message,
        actor: opts.actor,
        state,
      };
    });

    if (result.skipped) {
      return { version: result.version, seq: result.seq, item: result.item };
    }

    // Broadcast AFTER commit. seqCounter tracks the durable event_seq
    // so watch() consumers and history() consumers see the same cursor.
    this.seqCounter = result.seq;
    // Drafts are explicitly NOT broadcast — the watch() stream models
    // the live overlay surface. A draft is a private staging buffer
    // until `promoteDraft()` records a `publish` event. Subscribers
    // (cache layers, HMR clients) should not react to drafts.
    if (result.state === 'active') {
      this.broadcast({
        seq: result.seq,
        op: result.op,
        ref: this.fullRef(ref),
        hash: result.version,
        parentHash: result.existingHash,
        actor: result.actor,
        message: result.message,
        ts: result.now,
        source: result.source,
      });
    }

    return { version: result.version, seq: result.seq, item: result.item };
  }

  async delete(
    ref: MetaRef,
    /**
     * [#8907] `packageId` is a LOCAL extension, exactly as `state` is: the
     * shared {@link DeleteOptions} contract is unchanged, so no other
     * implementation of `MetadataRepository` is affected. Stated → the row is
     * resolved under the ADR-0048 key `(org, type, name, package_id)`; omitted
     * → today's "match any package" resolution, unchanged for every existing
     * caller. The only caller stating it today is the post-promotion draft
     * drain ({@link dropPromotedDraftRow}). Whether the USER-FACING delete verb
     * should state it too is the open question this card deliberately did not
     * answer — see {@link whereFor} and #6215.
     */
    opts: DeleteOptions & {
      state?: OverlayState;
      packageId?: string | null;
      /** [#22877] The bundle member to delete; omitted, the canonical one (see {@link get}). */
      member?: string | null;
    },
  ): Promise<DeleteResult> {
    this.assertOpen();
    // [#6960] The DELETE verb's own gate — see {@link assertDeleteAllowed}.
    // `put` keeps calling `assertAllowed` directly; the ruling moved removal
    // only.
    this.assertDeleteAllowed(ref, opts.intent);

    const state: OverlayState = opts.state ?? 'active';
    const result = await this.withTxn(async (ctx) => {
      const existing = await this.findEnvironmentRow({
        where: this.whereFor(
          ref,
          state,
          'packageId' in opts ? (opts.packageId ?? null) : undefined,
          overlayMemberValue(ref.type, opts.member),
        ),
        context: { ...ctx, isSystem: true },
      });
      if (!existing) {
        throw new ConflictError(this.fullRef(ref), opts.parentVersion, null);
      }
      // The stored stamp, as written: the tombstone's `previous_checksum`.
      const existingHash: string | null = existing.checksum ?? null;
      // [#21978] The same lock as `put`'s — see {@link lockAccepts}.
      if (!this.lockAccepts(ref, existing, opts.parentVersion)) {
        throw new ConflictError(this.fullRef(ref), opts.parentVersion, this.lockHead(ref, existing));
      }

      const existingId = (existing as { id?: string }).id;
      if (existingId === undefined) {
        throw new Error(
          `SysMetadataRepository.delete: existing row for ${ref.type}/${ref.name} has no id column`,
        );
      }

      const now = new Date().toISOString();
      // Draft deletions are a private buffer flush — they don't get a
      // history event (no audit value, and no parent for replay). Only
      // active-row deletes write a tombstone.
      let version = 0;
      let eventSeq = 0;
      let storedSeq = 0;
      if (state === 'active') {
        version = await this.nextItemVersion(ref, ctx);
        eventSeq = await this.nextEventSeq(ctx);
      }

      // [#27539, ADR-0073 D3] As `put`'s: authorized as the system, the
      // actor credited through `attributedUserId`; no actor → no key.
      const writeContext = {
        ...ctx,
        isSystem: true,
        ...(opts.actor ? { attributedUserId: opts.actor } : {}),
      };
      await this.engine.delete('sys_metadata', {
        where: { id: existingId },
        context: writeContext,
      });

      if (state === 'active') {
        // Tombstone row — metadata/checksum are intentionally null.
        // Identity is preserved via (type, name, version);
        // the parent row's id is not retained.
        //
        // [#38984] The same append as `put`'s ({@link appendHistoryRow}): with
        // no transaction, a taken `event_seq` is re-derived, and a tombstone
        // that cannot land puts the removed row back.
        storedSeq = await this.appendHistoryRow(
          ctx,
          ref,
          'delete',
          eventSeq,
          {
            id: this.uuid(),
            type: ref.type,
            name: ref.name,
            version,
            operation_type: 'delete',
            metadata: null,
            checksum: null,
            previous_checksum: existingHash,
            change_note: opts.message,
            source: opts.source ?? 'sys-metadata-repo',
            // [ADR-0150 D3/D4, #32905] Whose row the tombstone is of.
            ...historySnapshotPackageColumn(ref.type, (existing as { package_id?: string | null }).package_id),
            // #4556 — NULL, not a sentinel, when the delete had no actor.
            recorded_by: opts.actor ?? null,
            recorded_at: now,
          },
          writeContext,
          async () => {
            await this.engine.insert('sys_metadata', { ...(existing as Record<string, unknown>) }, { context: writeContext });
            return true;
          },
        );
      }

      return {
        eventSeq: storedSeq,
        existingHash,
        now,
        source: opts.source ?? 'sys-metadata-repo',
        message: opts.message,
        actor: opts.actor,
      };
    });

    if (state === 'active') {
      this.seqCounter = result.eventSeq;
      this.broadcast({
        seq: result.eventSeq,
        op: 'delete',
        ref: this.fullRef(ref),
        hash: null,
        parentHash: result.existingHash,
        actor: result.actor,
        message: result.message,
        ts: result.now,
        source: result.source,
      });
    }

    return { seq: result.eventSeq };
  }

  /**
   * Promote the pending draft row for `ref` into the live (`active`)
   * overlay. Atomic: reads the draft inside the transaction that writes, runs
   * the canonical {@link write} to upsert the active row (which appends a
   * history event with `operation_type='publish'`), then deletes the
   * draft row.
   *
   * Errors if no draft exists (callers should 404). The active row's
   * `parentVersion` is computed from the current active hash so this
   * also surfaces optimistic-lock conflicts when something else has
   * published in between (e.g. another admin reverted to an older
   * version since the draft was authored).
   *
   * #4981 — the promotion is a `put` (durable, transactional) followed by a
   * drain `delete` of the draft row. The drain runs AFTER the put committed,
   * so its failure is reported, never thrown: see {@link draftDrainVerdict}
   * for why, and {@link DraftDrainFailure} for the signal it returns.
   */
  async promoteDraft(
    ref: MetaRef,
    opts: {
      actor: string | null;
      source?: string;
      message?: string;
      intent?: MetadataWriteIntent;
      /**
       * [#8907] ADR-0048 — the package whose draft is being promoted, when the
       * caller knows it. Supplied → the draft is resolved (and drained) under
       * `(org, type, name, package_id)`, the same key the caller listed it by.
       * Omitted → the historical "match any package" resolution, which is only
       * sound when the caller genuinely has no package in hand.
       *
       * `null` is NOT the same as omitted: it pins the lookup to the unbound
       * (`package_id IS NULL`) row, which is what a package-less draft is.
       *
       * Why a caller must state it: `publishPackageDrafts` lists a package's
       * drafts with `listDrafts({ packageId })` and then promoted each one
       * through a lookup that dropped the package dimension. With two packages
       * holding drafts for the same `(type, name)` the two spellings disagree —
       * publishing A promoted B's unreviewed draft, drained B's row, recorded
       * it under A's ADR-0067 commit, and left A's own edit pending while
       * answering `success: true`. Which row won was driver-order dependent.
       */
      packageId?: string | null;
      /**
       * [#23495, #11087] The package a package-UNBOUND draft is promoted
       * into: the package its draft save naming no package would adopt it
       * into (the orphan-draft adoption in {@link resolveWriteHead}, which
       * stamps an unbound draft with the package of the item's active rows
       * on its next write). Stated by the per-item publish that names no
       * package, for an item whose active rows are bound to one package and
       * whose only draft at that address is the unbound one: the read naming
       * no package serves that draft, and the active row it becomes is that
       * package's row, the one the read serves next. Promoted unbound, it
       * landed in a package-less active row beside the package's, which no
       * read naming no package serves.
       *
       * Only an unbound draft row is adopted: a draft row bound to a package
       * is promoted under its own binding whatever this says, and the drain
       * removes the draft row by its own key either way. Omitted → the draft
       * row's own binding, as before.
       */
      adoptInto?: string;
      /**
       * [ADR-0150 D3] Whether the request being served named no package, so
       * `packageId` and `adoptInto` are the address the caller resolved for
       * it: a refusal then names no disabled package.
       */
      namesNoPackage?: boolean;
      /**
       * [#20312] The body the ACTIVE row stores, derived from the draft body
       * this promotion read — applied to the row actually promoted, inside the
       * same call, so the derivation and the write read one row rather than
       * two. The protocol passes the derivations its save door applies to an
       * active body (ADR-0080 §5: an html page's `requires` re-stamped from its
       * source), so a publish stores what an active save of the same body
       * would. Return the argument unchanged when there is nothing to derive.
       *
       * It is handed the draft body without the positions a save drains
       * (`historySnapshotBody`). Omitted → that body is promoted byte for
       * byte. The draft row is still drained by its OWN hash: the derivation
       * changes what lands in `active`, never which draft is consumed.
       */
      deriveActiveBody?: (draftBody: unknown) => unknown;
      /**
       * [#21934] The hash of the draft the caller judged before this
       * promotion, or `null` when it judged that no draft exists. Stated → the
       * draft row this promotion reads must be that draft: a row with another
       * hash (a draft saved after the caller's read), or any draft row where
       * the caller judged none, is refused with a {@link DraftConflictError}
       * before anything is written, so the promotion writes only the body its
       * caller judged. A missing draft row still answers `NO_DRAFT`.
       *
       * Omitted → no expectation: the draft row read here is promoted, as
       * before.
       */
      expectedDraftHash?: string | null;
      /**
       * [#36601] The stored hash of the ACTIVE row the caller means to
       * replace, or `null` when it asserts that no active row exists at the
       * address this promotion writes. Stated → it is the `put`'s
       * `parentVersion`, so the store's own lock refuses the promotion with a
       * {@link ConflictError} when the active row is another one — the check
       * and the write are one call, not a read and a later write. Omitted →
       * the active row read here is the parent (unpinned), as before.
       */
      expectedActiveHash?: string | null;
      /**
       * [#22877] The bundle member whose draft is promoted; omitted, the
       * canonical one (see {@link get}). The draft, the active parent and the
       * drain are all read under it, and the put writes the member its body
       * declares — the same one, since the draft row was keyed by its body.
       */
      member?: string | null;
    },
  ): Promise<{
    version: string;
    seq: number;
    item: MetadataItem;
    packageId: string | null;
    /** #4981 — set only when the draft row survived the promotion. */
    draftDrainFailed?: DraftDrainFailure;
  }> {
    this.assertOpen();
    // Read the RAW draft row (not just the body) so the promotion can carry
    // the draft's package binding onto the active row. ADR-0048 keys overlay
    // rows by `(org, type, name, package_id)`; promoteDraft historically
    // called put() WITHOUT a packageId, so the freshly-created active row
    // landed unbound (`package_id = NULL`). That silently broke every
    // package-scoped reader — most visibly the ADR-0045 publish visibility
    // flip (`getMetaItems({ type:'app', packageId })` → unhide), which then
    // never matched the just-published app and left AI-built apps `hidden`
    // (invisible in the app switcher / home) forever.
    // [#8907] Resolve under the SAME key the caller listed the draft by. When
    // `opts.packageId` is stated the package dimension is part of the lookup,
    // so a second package's same-name draft can no longer be the row this
    // promotion picks up. Omitted → unchanged "match any package" behaviour for
    // callers that have no package in hand (`publishMetaItem`).
    const draftWhere = this.whereFor(
      ref,
      'draft',
      'packageId' in opts ? (opts.packageId ?? null) : undefined,
      overlayMemberValue(ref.type, opts.member),
    );
    // [#44844] The draft and the published row it replaces are taken from the
    // rows the write itself reads, inside its transaction: the draft judged
    // here is the one promoted, and the parent stated is the row locked.
    let promoted: { draftHash: string; draftPackageId: string | null; activePackageId: string | null } | undefined;
    const result = await this.write(ref, (rows) => {
      const draftRow = pickItemRow(rows, draftWhere);
      if (!draftRow) {
        const err: any = new Error(
          `No pending draft exists for ${ref.type}/${ref.name} — nothing to publish.`,
        );
        err.code = 'NO_DRAFT';
        err.status = 404;
        throw err;
      }
      const draftPackageId = (draftRow as { package_id?: string | null }).package_id ?? null;
      // [#23495] The binding the ACTIVE row is written under: the draft row's
      // own, else the package an unbound draft is adopted into (`adoptInto`).
      const activePackageId: string | null = draftPackageId ?? opts.adoptInto ?? null;
      const draft = this.rowToItem(ref, draftRow);
      // [#21934] The draft the caller judged, and no other: a caller that read
      // the draft to judge it states that draft's hash, and the row read here
      // must still be it.
      if (opts.expectedDraftHash !== undefined && draft.hash !== opts.expectedDraftHash) {
        throw new DraftConflictError(this.fullRef(ref), opts.expectedDraftHash, draft.hash);
      }
      // [ADR-0168 D4.7] A pair adjustment draft that cannot be read has no
      // content to publish: storing its stand-in would replace what the published
      // row still says (the names an unreadable set keeps closed among it).
      const unreadable = unreadableStoredBodyReason(draft.body);
      if (unreadable !== undefined) {
        const err: any = new Error(
          `The pending draft of ${ref.type}/${ref.name} cannot be published: ${unreadable}. `
          + 'Nothing was published. Discard the draft and make the change again.',
        );
        err.code = 'INVALID_METADATA';
        err.status = 422;
        throw err;
      }
      // The active row of the SAME package scope we will write, so the
      // optimistic-lock `parentVersion` matches the exact row the write upserts.
      // (Package-less drafts → packageId null → identical to the prior behaviour.)
      // [#23495] The scope written is `activePackageId`: the draft's own binding,
      // or the package an unbound draft is adopted into.
      const activeRow = pickItemRow(
        rows, this.whereFor(ref, 'active', activePackageId, overlayMemberValue(ref.type, opts.member)),
      );
      // The active row a publish writes carries no position a save drains (the
      // type's redactor marks it withheld AND not carried forward): the same
      // removal a history snapshot gets (`historySnapshotBody`), by reference
      // when there is none.
      const promotable = historySnapshotBody(ref.type, draft.body);
      const activeBody = opts.deriveActiveBody ? opts.deriveActiveBody(promotable) : promotable;
      const intent = opts.intent ?? 'override-artifact';
      // As {@link put} asks it of the write it is handed.
      this.assertAllowed(ref, 'save', intent, activePackageId, opts.namesNoPackage === true
        ? hiddenHolderOf(this.engine, ref.type, ref.name, [activePackageId, draftPackageId]) : undefined);
      promoted = { draftHash: draft.hash, draftPackageId, activePackageId };
      return {
        spec: activeBody,
        opts: {
          // [#36601] The caller's pin on the active row, when it states one.
          parentVersion: opts.expectedActiveHash !== undefined
            ? opts.expectedActiveHash
            : activeRow ? this.rowToItem(ref, activeRow).hash : null,
          actor: opts.actor,
          source: opts.source ?? 'sys-metadata-repo.publish',
          message: opts.message ?? `publish draft (hash ${draft.hash})`,
          intent,
          state: 'active',
          opType: 'publish',
          packageId: activePackageId,
        },
      };
    });
    const { draftHash, draftPackageId, activePackageId } = promoted!;
    // Drop the draft row — it has been promoted.
    //
    // [#8907] Drained under the binding of the row we actually PROMOTED
    // (`draftPackageId`, read off that row above), not package-agnostically.
    // The drain is the other half of this defect: an unscoped drain re-runs the
    // same ambiguous lookup, so it could delete a DIFFERENT package's draft —
    // and when the two bodies differ it instead hits the optimistic-lock
    // mismatch, which {@link draftDrainVerdict} classifies as the benign
    // "a newer draft was saved" race and silences, leaving the row we just
    // published still pending forever. Draining what we promoted makes the
    // read and the write name one row by construction.
    let draftDrainFailed: DraftDrainFailure | undefined;
    try {
      await this.dropPromotedDraftRow(ref, draftHash, opts, draftPackageId);
    } catch (error) {
      draftDrainFailed = this.draftDrainVerdict(error, ref, draftHash);
    }
    // Surface the promoted draft's package binding so publish-time
    // materializers (ADR-0086 P2 — package-door permission sets) can stamp
    // the data-plane row with the owning `package_id`. [#23495] The binding
    // the active row was written under, which is the adopting package for an
    // adopted unbound draft.
    return {
      ...result,
      packageId: activePackageId,
      ...(draftDrainFailed ? { draftDrainFailed } : {}),
    };
  }

  /**
   * Restore the body recorded in history at `targetVersion` (per-org
   * lineage counter) as the new active row. Writes a history event
   * with `operation_type='revert'` so the audit trail captures the
   * intent. Does NOT touch any draft row.
   *
   * The restore stays on the row it found: the active row's ADR-0048
   * `package_id` is read here and threaded into {@link put}, so a row bound to
   * a Studio package is UPDATED in place rather than missed by a lookup
   * narrowed to `package_id IS NULL` (#6215).
   *
   * Throws `VERSION_NOT_FOUND` (404) if the target version row is
   * missing or is a delete tombstone (no body to restore).
   */
  async restoreVersion(
    ref: MetaRef,
    targetVersion: number,
    opts: {
      actor: string | null;
      source?: string;
      message?: string;
      intent?: MetadataWriteIntent;
      /**
       * [#20790] The body the ACTIVE row stores, derived from the history body
       * this restore read — the shape {@link promoteDraft}'s `deriveActiveBody`
       * has, applied the same way: to the row actually restored, inside the
       * same call, before the put hashes it. The protocol passes the type's
       * write-only credential channel strip (R2), so restoring a version
       * written before a credential moved out of the body never puts the
       * credential back at rest, nor appends a history copy of it. Return the
       * argument unchanged when there is nothing to derive.
       *
       * [#25278] It may refuse the body by throwing, and may be async: the
       * protocol asks the save door's refusal family here, some of whose
       * judges read the store. Awaited before the active row is read and
       * before the put, so a refused version writes nothing.
       *
       * It is handed the history body without the positions a save drains
       * (`historySnapshotBody`). Omitted → that body is restored byte for
       * byte.
       */
      deriveRestoredBody?: (historyBody: unknown) => unknown | Promise<unknown>;
      /**
       * [#22877] The bundle member whose lineage `targetVersion` is taken
       * from; omitted, the canonical one (see {@link get}). The lineage
       * counter stays per `(org, type, name)` — the history table's declared
       * unique key — so a version names exactly one snapshot, and a snapshot
       * of ANOTHER member of the bundle is not this member's version.
       */
      member?: string | null;
      /**
       * [#29414] The package whose active row is restored. Stated → the
       * active row (its parent hash and its binding) is resolved under the
       * ADR-0048 key `(org, type, name, package_id)`, so another package's
       * row of the same name is never the one restored, and the restore is
       * written under it, creating that package's row again when it is gone.
       * Omitted → the "match any package" resolution and, with no active row,
       * the unbound row, as before. A LOCAL extension, as on {@link delete}.
       */
      packageId?: string | null;
      /**
       * [ADR-0150 D3/D4, #32905] The row slot whose version `targetVersion`
       * must be: a version attributed to another package (or to the
       * environment, for a package's slot the name shares) answers 404
       * `VERSION_NOT_FOUND`, as another member's does; an unattributed one,
       * or the environment's, is restored only into the name's sole slot
       * ({@link HistoryVersionOwner.sole}) — ⛔ never
       * another holder's version written into this slot's row. Omitted → any
       * version of the name, as before.
       */
      versionOf?: HistoryVersionOwner;
      /**
       * [#40349] The sentence the `404` of a version not `versionOf`'s closes
       * with, after "Nothing was restored.": the type's remedy. Omitted →
       * none, as before.
       */
      versionOfRemedy?: string;
      /** [ADR-0150 D3] {@link promoteDraft}'s option of the same name: the rollback named no package. */
      namesNoPackage?: boolean;
      /**
       * [#37130] Refuse the restore when the active row it would write is the
       * platform's own record (`refusePlatformRecordRestore`,
       * `@objectstack/metadata`: `409 RESOURCE_CONFLICT`, the metadata
       * service's `rollback` prescription), read where the write reads it,
       * before anything is written. [#37604] So is a version the platform
       * registered, restored into a package's row. The protocol's two restore doors
       * (`rollbackMetaItem`, the restore limb of `revertCommit`) state it.
       * Omitted → no such check: an undo write puts back what the same
       * operation found, byte for byte.
       */
      refusePlatformRecord?: boolean;
      /**
       * [ADR-0067 D3] The stored hash of the ACTIVE row the caller means to
       * replace, or `null` when it asserts that no active row exists at the
       * address this restore writes: {@link promoteDraft}'s option of the
       * same name. Stated → it is the `put`'s `parentVersion`, so the store's
       * own lock refuses the restore with a {@link ConflictError} when the
       * active row is another one. Omitted → the active row read here is the
       * parent (unpinned), as before.
       */
      expectedActiveHash?: string | null;
    },
  ): Promise<{ version: string; seq: number; item: MetadataItem }> {
    this.assertOpen();
    const full = this.fullRef(ref);
    const row = await this.engine.findOne(this.historyTable, {
      where: {
        type: full.type,
        name: full.name,
        version: targetVersion,
      },
      context: { isSystem: true },
    });
    if (!row) throw versionNotFoundError(ref, targetVersion);
    if (opts.versionOf !== undefined && !isVersionOf(row as Record<string, unknown>, opts.versionOf)) {
      throw versionOfAnotherSlotError(
        ref, targetVersion, opts.versionOf, row as Record<string, unknown>,
        opts.versionOfRemedy !== undefined ? `Nothing was restored. ${opts.versionOfRemedy}` : 'Nothing was restored.',
        opts.namesNoPackage === true ? hiddenHolderOf(
          this.engine, ref.type, ref.name, [opts.versionOf.packageId, historyRowAttribution(row as Record<string, unknown>)],
        ) : undefined,
      );
    }
    const raw = (row as any).metadata;
    if (raw === null || raw === undefined) {
      const err: any = new Error(
        `Version ${targetVersion} for ${ref.type}/${ref.name} is a delete tombstone — nothing to restore.`,
      );
      err.code = 'VERSION_NOT_RESTORABLE';
      err.status = 409;
      throw err;
    }
    const historyBody = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>);
    // [#22877] The snapshot must be one of the addressed member's: restoring
    // another member's body here would be written to THAT member's row (a
    // put keys by its body), under a parent read from this one's.
    const member = overlayMemberValue(ref.type, opts.member);
    if (member !== undefined && (overlayMemberOfBody(ref.type, historyBody) ?? null) !== member) {
      const err: any = new Error(
        `No history row at version ${targetVersion} for ${ref.type}/${ref.name} ` +
          `(${member === null ? 'its canonical member' : `member '${member}'`}) — that version belongs ` +
          `to another member of the bundle.`,
      );
      err.code = 'VERSION_NOT_FOUND';
      err.status = 404;
      throw err;
    }
    // The live row a revert writes carries no position a save drains: the
    // same removal a history snapshot gets (`historySnapshotBody`), applied
    // before `deriveRestoredBody` so the body it judges is the body written,
    // by reference when there is none.
    const restorable = historySnapshotBody(ref.type, historyBody);
    const body = opts.deriveRestoredBody ? await opts.deriveRestoredBody(restorable) : restorable;
    // ADR-0048 / #6215 — read the RAW active row, not just its body, and carry
    // its `package_id` into the write. `put` upserts exactly ONE row and scopes
    // its optimistic-lock lookup by package; an unstated `packageId` resolves to
    // the unbound row (`package_id IS NULL`). This restore used to state
    // nothing while reading the parent hash package-agnostically, so for a row
    // bound to a Studio package (`app.myapp`, …) the two disagreed by
    // construction: the lock read `null`, the parent hash was the real one, and
    // `put` threw ConflictError. Both user-facing callers — `rollbackMetaItem`
    // and `revertCommit` — answered 409 "advanced during rollback" for every
    // package-bound overlay while nothing had advanced. Its second face was the
    // write: had the lock ever passed, `existing` was `null` and the restore
    // INSERTED a duplicate unbound row instead of updating the bound one.
    //
    // One read supplies both facts, exactly as {@link promoteDraft} does, so
    // the row the lock is taken on is by construction the row that is written.
    // A missing active row (deleted, or never published) yields `null` — the
    // unbound row, which is the only defined answer here: a history row
    // records its slot's package (`package_id`, #32905) only for a type
    // stored per `(package, name)`, and only since that change, so this read
    // does not recover a vanished binding from it. [#29414] …under the
    // package the caller names, when it names one (the rollback door names
    // the addressed slot's for those types).
    const activeRow = await this.findEnvironmentRow({
      where: this.whereFor(ref, 'active', 'packageId' in opts ? (opts.packageId ?? null) : undefined, member),
      context: { isSystem: true },
    });
    // [#37130] The row this restore writes, judged before the write. [#37604]
    // …and the version it writes: one the platform registered is never
    // written into a package's row.
    if (opts.refusePlatformRecord === true) {
      refusePlatformRecordRestore(ref.type, ref.name, activeRow as Record<string, unknown> | null, {
        historyRow: row as Record<string, unknown>,
        version: targetVersion,
        intoPackageId: 'packageId' in opts ? (opts.packageId ?? null) : ((activeRow as { package_id?: string | null } | null)?.package_id ?? null),
      });
    }
    const activePackageId =
      (activeRow as { package_id?: string | null } | null)?.package_id ?? null;
    const currentActive = activeRow ? this.rowToItem(ref, activeRow) : null;
    return this.put(ref, body, {
      parentVersion: opts.expectedActiveHash !== undefined ? opts.expectedActiveHash : currentActive?.hash ?? null,
      actor: opts.actor,
      source: opts.source ?? 'sys-metadata-repo.revert',
      message: opts.message ?? `revert to version ${targetVersion}`,
      intent: opts.intent ?? 'override-artifact',
      state: 'active',
      opType: 'revert',
      ...(opts.namesNoPackage === true ? { namesNoPackage: true } : {}),
      // [#29414] The stated package's row, found or not.
      packageId: 'packageId' in opts ? (opts.packageId ?? null) : activePackageId,
    });
  }

  async *list(filter: ListFilter): AsyncIterable<MetadataItemHeader> {
    this.assertOpen();
    const where: Record<string, unknown> = {
      state: 'active',
    };
    if (filter.type) where.type = filter.type;
    // [#21908] The explicit system opt-in, as `get` carries — see its note.
    const query = { where, limit: filter.limit, context: { isSystem: true } };
    let rows: any[] = (await this.engine.find('sys_metadata', query)) ?? [];
    if (filter.limit === undefined) {
      rows = await this.withoutLegacyOrganizationRows(rows);
    } else if (rows.length > 0) {
      // [#23609] The legacy rows are left out BEFORE `limit` cuts the page:
      // filtered after, a page they sat in came back short. Only when the page
      // holds one is it re-read with them excluded in the query itself.
      const legacy = await this.legacyOrganizationRowIds(query.context);
      if (rows.some((row) => legacy.has(String(row?.id)))) {
        rows = (await this.engine.find('sys_metadata', {
          ...query,
          where: { $and: [where, { id: { $nin: [...legacy] } }] },
        })) ?? [];
      }
    }
    for (const row of rows) {
      if (filter.nameContains && !String(row.name).includes(filter.nameContains)) continue;
      const item = this.rowToItem(
        { ...this.fullRef({ type: row.type, name: row.name } as MetaRef) },
        row,
      );
      // Strip body for the header projection.
      const { body, ...header } = item;
      yield header;
    }
  }

  /**
   * List pending DRAFT rows (ADR-0033) for this org, optionally narrowed by
   * `type` and/or `packageId`. Unlike {@link list} (which is hard-scoped to
   * `state='active'`), this reads `state='draft'` so the console can surface
   * what an AI authored but a human hasn't published yet. Returns a light
   * header projection (no body) suitable for a "pending changes" list.
   */
  async listDrafts(filter?: {
    type?: string;
    packageId?: string;
  }): Promise<
    Array<{
      type: string;
      name: string;
      /**
       * [#22200] The draft body's own top-level `label`, as authored — `null`
       * when it declares none (see {@link draftBodyLabel}). For a draft-only
       * item this header is the only place a client can find a label at all.
       */
      label: I18nLabel | null;
      packageId: string | null;
      updatedAt: string | null;
      updatedBy: string | null;
      /**
       * [#22877] The bundle member the draft row belongs to, for a type whose
       * identity is a pair (`'zh-CN'` of an `email_template`) — its stored
       * `bundle_member`. Absent for the canonical member and for every type
       * with no members. The package-batch doors read it so each draft is
       * promoted or discarded as the member it is. [#23073] The protocol's
       * draft list serves it on every draft of a bundled type, the canonical
       * member spelled out.
       */
      member?: string;
    }>
  > {
    this.assertOpen();
    // [ADR-0131 D6] The environment's drafts, whichever repository asks.
    const where = packageScopedRowWhere('draft', filter);
    const rows = await this.withoutLegacyOrganizationRows(
      await this.engine.find('sys_metadata', { where, context: { isSystem: true } }),
    );
    return (rows as any[]).map((row) => ({
      type: row.type,
      name: row.name,
      ...storedRowMemberHeader(row),
      // [#22200] Off the row this read already holds — no second query.
      label: draftBodyLabel(row),
      packageId: row.package_id ?? null,
      // [commit c383352cb] `updated_at` / `created_at` are the BUILTIN audit columns,
      // and on Postgres and MySQL they used to arrive here as a JS `Date`:
      // the audit repair and the declared-datetime fold both sat inside
      // `SqlDriver#formatOutput`'s `if (this.isSqlite)` arm. #13973
      // ([ADR-0053 D-F1]) lifted both out of that gate, so the read door now
      // presents canonical ISO-Z text on every dialect;
      // `withPostgresCalendarDayAsText` is untouched by that ruling and still
      // leaves `timestamptz` / `timestamp` alone at the CLIENT parser
      // ([ADR-0053 D-F2]). `rows` is cast `as any[]` above, so tsc never saw
      // the `Date` land in a field this signature declares `string | null`,
      // and the shape is still reachable: an INVALID `Date` leaves the driver
      // unchanged ([ADR-0053 D-F3]) and non-SQL drivers materialise their own.
      // Canonicalised at the producer — the same adapter boundary `rowToItem`
      // uses, and ⛔ never a tolerant `??` in the console, which is the #13973
      // prohibition that still stands. (Its second one — ⛔ no unilateral
      // reshape at the driver's read door — was DISCHARGED by the B1 ruling,
      // which made that reshape the central fix rather than a local one.)
      //
      // The terminal is chosen PER CALL SITE (#14078) and this one is
      // `null`, not `rowToItem`'s `?? new Date(...).toISOString()`: this
      // projection declares `updatedAt: string | null` and the chain being
      // replaced already ended in `?? null`, so `null` is what "absent"
      // already means to every consumer of this list. An Invalid `Date`
      // takes that same branch (the total `Date` arm), so a row the driver
      // could not materialise reads as absent rather than as the visible
      // text `"Invalid Date"`.
      updatedAt: canonicalIsoInstant(row.updated_at ?? row.created_at) ?? null,
      updatedBy: row.updated_by ?? row.created_by ?? null,
    }));
  }

  /**
   * Yield every history event for `(org, type?, name?)` from the
   * durable log, ordered by per-(type,name) `version` ascending. When
   * `filter.type`/`filter.name` are unset the consumer gets the full
   * org-scoped event stream — still ordered by version within each
   * (type,name) bucket, then by `recorded_at` across buckets (we sort
   * client-side because the test engine doesn't honor `orderBy`).
   */
  async *history(
    ref: MetaRef,
    /**
     * [#22877] `member` — the bundle member whose lineage to yield; omitted,
     * the canonical one (see {@link get}). Ignored for every other type.
     */
    opts?: HistoryOptions & {
      member?: string | null;
      /**
       * [ADR-0150 D3/D4, #32905] One row slot's versions only
       * ({@link HistoryVersionOwner}); omitted, every version of the name.
       */
      versionsOf?: HistoryVersionOwner;
    },
  ): AsyncIterable<MetadataEvent> {
    this.assertOpen();
    const full = this.fullRef(ref);
    const where: Record<string, unknown> = {
      type: full.type,
      name: full.name,
    };
    // [#21908] The explicit system opt-in, as `get` carries — see its note.
    // [#22877] One member's rows only — {@link historyRowsOfMember}.
    let rows = historyRowsOfMember(
      full.type,
      await this.engine.find(this.historyTable, { where, context: { isSystem: true } }),
      opts?.member,
    );
    // [#32905] …and one slot's, before the cursor and the limit page them.
    const versionsOf = opts?.versionsOf;
    if (versionsOf !== undefined) rows = rows.filter((row: Record<string, unknown>) => isVersionOf(row, versionsOf));
    rows.sort((a: any, b: any) => {
      const va = typeof a.event_seq === 'number' ? a.event_seq : 0;
      const vb = typeof b.event_seq === 'number' ? b.event_seq : 0;
      return va - vb;
    });
    let yielded = 0;
    for (const row of rows) {
      if (opts?.sinceSeq !== undefined && (row.event_seq ?? 0) <= opts.sinceSeq) continue;
      if (opts?.limit !== undefined && yielded >= opts.limit) break;
      yielded++;
      yield this.rowToEvent(row, full);
    }
  }

  /**
   * One `sys_metadata_history` row → one `MetadataEvent`.
   *
   * Extracted from {@link history} so {@link watch}'s replay reads the log
   * through the SAME mapping rather than a second hand-written copy. Two
   * copies of this would be two answers to "what is `actor` when
   * `recorded_by` is null" — and the #4556 answer below (absent, not a user
   * called 'unknown') is the kind that drifts silently when duplicated.
   *
   * `ref` is passed in because the two callers derive it differently:
   * `history()` already resolved one `(type, name)` and stamps it on every
   * row, while the org-wide replay carries a different `(type, name)` per row.
   */
  private rowToEvent(row: any, ref: MetaRef): MetadataEvent {
    return {
      seq: (row.event_seq as number) ?? 0,
      op: (row.operation_type as MetadataEvent['op']) ?? 'update',
      ref,
      hash: (row.checksum as string | null) ?? null,
      parentHash: (row.previous_checksum as string | null) ?? null,
      version: typeof row.version === 'number' ? row.version : undefined,
      // #4556 — surface the absence, do not paper it over with a label.
      // An audit timeline that must show "who changed this" needs to know
      // the answer is "the platform", not a user literally named 'unknown'.
      actor: (row.recorded_by as string | null | undefined) ?? null,
      message: (row.change_note as string | undefined) ?? undefined,
      // [#16422] The shared spelling, not the per-site `isoFromValidDate` this
      // card retired. Two things change at this site and both were measured:
      // the `as string` cast is gone (`canonicalIsoInstant` RETURNS
      // `string | undefined`, so the declared type is now a measurement), and
      // an Invalid `Date` folds to `undefined` and takes the epoch below —
      // the branch an absent column already took, and the same answer
      // `history()` gives for `authoredAt` off this very column. Before the
      // collapse that shape reached `MetadataEvent.ts` — declared `z.string()`
      // — as a `Date` object, and `MetadataEventSchema` refused the event.
      ts: canonicalIsoInstant(row.recorded_at) ?? new Date(0).toISOString(),
      source: (row.source as string | undefined) ?? 'sys-metadata-repo',
    };
  }

  /**
   * The durable half of invariant 6 — every logged event with
   * `seq > since` that matches `filter`, in `seq` order.
   *
   * Reads `sys_metadata_history` org-wide, which is the same query
   * {@link nextEventSeq} already issues; the per-row `(type, name)` is what
   * makes the resulting refs differ from `history()`'s single-ref stream.
   *
   * ⚠️ Called ONLY when `since` is a number. A `watch(filter)` with no `since`
   * is owed live events only (invariant 6's second half), and replaying for it
   * would flood every `MetadataManager.setRepository()` and
   * `MetadataCache.start()` — both subscribe with no `since` — with the org's
   * whole history at attach time, as "this just changed".
   */
  private async replayFromHistory(
    filter: WatchFilter,
    since: number,
  ): Promise<MetadataEvent[]> {
    // [#21908] The explicit system opt-in, as `get` carries — see its note.
    const rows = await this.engine.find(this.historyTable, {
      where: {},
      context: { isSystem: true },
    });
    const out: MetadataEvent[] = [];
    for (const row of rows as Array<Record<string, unknown>>) {
      const type = row.type as MetadataEvent['ref']['type'] | undefined;
      const name = row.name as string | undefined;
      if (!type || !name) continue;
      const evt = this.rowToEvent(row, this.fullRef({ type, name }));
      if (evt.seq <= since) continue;
      if (!this.matchesFilter(evt, filter)) continue;
      out.push(evt);
    }
    out.sort((a, b) => a.seq - b.seq);
    return out;
  }

  /**
   * Live event stream. Fires for every successful put/delete on THIS
   * instance — cross-replica fan-out is M1. Manual AsyncIterator (not
   * an async generator) so we can deterministically tear down via
   * `iter.return()`, matching the pattern used by InMemoryRepository.
   *
   * ## `since` — invariant 6, both halves
   *
   * **Numeric `since`** (commit f334d662e): every logged event with `seq > since` is
   * replayed out of `sys_metadata_history` before any live event is yielded.
   * `since` used to be nothing but a DROP filter on live events, so an event
   * that had already committed was unreachable through `watch()` however low
   * `since` was set — the repository held a durable `event_seq` log and
   * never read it here. It does now, through the same
   * `find(sys_metadata_history)` query `nextEventSeq()` issues and the same
   * row→event mapping `history()` uses.
   *
   * **No `since`**: live events only. Deliberate, and now written into the
   * contract (`repository.ts` invariant 6) rather than left to be inherited
   * from `InMemoryRepository`, which replays its whole matching log. Both
   * production subscribers here — `MetadataManager.startRepositoryWatch()`
   * (`repo.watch({})`) and `MetadataCache.start()`
   * (`repo.watch(this.watchFilter)`) — attach with no `since`, so replaying
   * for them would push the org's entire history through HMR and cache
   * invalidation as "this just changed" on every `setRepository()`. A
   * consumer that wants the already-committed prefix asks for it by number.
   *
   * ## Ordering and the replay→live handoff
   *
   * The live listener is registered SYNCHRONOUSLY, before the durable read is
   * issued, so an event committing during the read is buffered rather than
   * dropped. It then appears in both the replay batch and the live queue, and
   * `delivered` (a set of `seq`) collapses the pair — invariant 5's "no gaps,
   * no duplicates" across the seam. Replay is always drained first, so seq
   * order holds across it. `seqCounter` mirrors the durable `event_seq`
   * (see `put()`), which is what lets one set of numbers dedup both sides.
   *
   * ## How the stream ENDS
   *
   * Two ways, and they are the same way: the consumer calls `return()` (what
   * `break`ing out of a `for await` does), or the repository shuts down under
   * it and {@link close} runs the identical routine. Either settles a parked
   * `next()` with `{ done: true }` and no value. A consumer therefore never
   * has to recognise a shutdown *event* — there is not one to recognise, which
   * is the repair in commit 7d81c889f; see `close()` for what modelling it as an event cost.
   * Anything still queued or unreplayed at that point is dropped, on both
   * paths alike.
   */
  watch(filter: WatchFilter, since?: number): AsyncIterable<MetadataEvent> {
    const self = this;
    return {
      [Symbol.asyncIterator]: () => {
        const queue: MetadataEvent[] = [];
        let pendingResolve: ((r: IteratorResult<MetadataEvent>) => void) | null = null;
        let stopped = false;
        /** `seq`s already handed to the consumer — the replay/live dedup. */
        const delivered = new Set<number>();
        let replay: MetadataEvent[] = [];
        let replayIdx = 0;
        /**
         * A read failure is REPORTED, never swallowed into "live only": a
         * consumer that asked to resume from `since` and silently got a live
         * tail would believe it had the events it does not have. Held rather
         * than left as a rejected promise so an iterator nobody pulls on
         * cannot raise an unhandled rejection.
         */
        let replayError: unknown = null;

        const dispatch = (evt: MetadataEvent) => {
          if (stopped) return;
          if (!self.matchesFilter(evt, filter)) return;
          if (since !== undefined && evt.seq <= since) return;
          if (delivered.has(evt.seq)) return;
          if (pendingResolve) {
            const r = pendingResolve;
            pendingResolve = null;
            delivered.add(evt.seq);
            r({ value: evt, done: false });
          } else {
            queue.push(evt);
          }
        };
        /**
         * End this iterator. Runs on the consumer's own `return()` AND on
         * `repo.close()` — ONE routine, so shutdown is never a shape the
         * consumer has to recognise. Idempotent: a second call finds nothing
         * registered and no promise parked.
         */
        const terminate = (): void => {
          stopped = true;
          self.watchers.delete(subscription);
          if (pendingResolve) {
            const r = pendingResolve;
            pendingResolve = null;
            r({ value: undefined as any, done: true });
          }
        };
        const subscription: WatchSubscription = { dispatch, terminate };
        // Registered BEFORE the durable read starts — see the handoff note.
        self.watchers.add(subscription);

        const replayReady: Promise<void> =
          since === undefined
            ? Promise.resolve()
            : self.replayFromHistory(filter, since).then(
                (evts) => {
                  replay = evts;
                },
                (err) => {
                  replayError = err;
                },
              );

        const drain = (): IteratorResult<MetadataEvent> | null => {
          while (replayIdx < replay.length) {
            const evt = replay[replayIdx++]!;
            if (delivered.has(evt.seq)) continue;
            delivered.add(evt.seq);
            return { value: evt, done: false };
          }
          while (queue.length > 0) {
            const evt = queue.shift()!;
            if (delivered.has(evt.seq)) continue;
            delivered.add(evt.seq);
            return { value: evt, done: false };
          }
          return null;
        };

        return {
          async next(): Promise<IteratorResult<MetadataEvent>> {
            if (stopped) return { value: undefined as any, done: true };
            await replayReady;
            if (replayError !== null) {
              const err = replayError;
              replayError = null;
              throw err;
            }
            if (stopped) return { value: undefined as any, done: true };
            const ready = drain();
            if (ready) return ready;
            return new Promise((resolve) => {
              pendingResolve = resolve;
            });
          },
          return(): Promise<IteratorResult<MetadataEvent>> {
            terminate();
            return Promise.resolve({ value: undefined as any, done: true });
          },
        };
      },
    };
  }

  /**
   * Shut down every live `watch()` iterator.
   *
   * **Shutdown is not a metadata event** — commit 7d81c889f, and the reason this method
   * no longer broadcasts anything. It used to push a synthetic
   * `{ seq: -1, ref: { org: '', type: 'view', name: '_close' } }` through the
   * same `dispatch` closure real events pass, then clear the registry. Both of
   * that closure's guards reject it:
   *
   *   - `matchesFilter` — the synthetic ref's org is the EMPTY STRING and its
   *     type is always `view`, so any subscription naming an `org`, a `type`
   *     other than `view`, or a `name` drops it. `MetadataCache.start()` with
   *     any non-empty `watchFilter` is exactly that shape;
   *   - the `since` drop — `-1 <= since` holds against every real seq, so
   *     every numeric-`since` subscription drops it too.
   *
   * Dropped, and then unsubscribed by the clear: nothing could settle the
   * parked promise, and the consumer's `for await` never returned.
   *
   * The subscriptions that DID pass both guards were no better off in the way
   * that counts. They received the synthetic event as a REAL one — a `view`
   * named `_close`, deleted, at seq -1 — which `MetadataManager.applyRepoEvent`
   * duly turned into a cache invalidation and re-emitted to Studio's HMR
   * stream; and then they hung on the next pull anyway, because delivering an
   * event has never ended an iterator.
   *
   * So termination is expressed as termination: each subscription's
   * {@link WatchSubscription.terminate}, which is the same routine the
   * consumer's own `iterator.return()` runs. Idempotent, and a no-op when
   * nothing is watching.
   */
  close(): void {
    this.closed = true;
    // Snapshot and clear BEFORE terminating: `terminate()` unregisters itself,
    // and mutating a set under its own iteration is how the second watcher
    // gets skipped.
    const snapshot = Array.from(this.watchers);
    this.watchers.clear();
    for (const w of snapshot) {
      try {
        w.terminate();
      } catch { /* one wedged consumer must not strand the rest */ }
    }
  }

  // ── helpers ─────────────────────────────────────────────────────────

  /**
   * [ADR-0131 D6/D7] The environment's row at `where`. The family declares no
   * organization column, so the engine can neither filter on it nor return
   * it; on a database the organization-ownership ceremony has not migrated, a
   * legacy organization's row still sits under the same address, and a write
   * that resolved to it would rewrite that organization's row in place
   * (measured: the ceremony's template promotion did, through
   * `saveMetaItem`). The single-row read stays the common path; only when the
   * row it returns is a legacy organization's ({@link readLegacyOrganizationRows},
   * off the physical column) is the address re-read for the environment's own
   * row — `null` when there is none, so the write creates it. A read of the
   * column that cannot answer throws, and the write fails with it.
   *
   * The `sys_metadata_history` reads are not filtered; they read every
   * lineage of the address. `restoreVersion` (by type, name and version) and
   * `history()` are reached only through `os serve`'s doors, which refuse a
   * database the ceremony has not migrated (the v18 boot refusal). The
   * version and event counters are reached by every write, the ceremony's
   * included: there a legacy lineage can only raise the next number, never
   * select a row.
   */
  private async findEnvironmentRow(query: { where: Record<string, unknown>; context?: Record<string, unknown> }): Promise<any | null> {
    const row = await this.engine.findOne('sys_metadata', query);
    if (!row) return row ?? null;
    const legacy = await this.legacyOrganizationRowIds(query.context);
    if (!legacy.has(String((row as { id?: unknown }).id))) return row;
    const rows = await this.engine.find('sys_metadata', query);
    return ((rows ?? []) as any[]).find((r) => !legacy.has(String(r?.id))) ?? null;
  }

  /** [ADR-0131 D6/D7] `rows` without a legacy organization's — see {@link findEnvironmentRow}. */
  private async withoutLegacyOrganizationRows<R>(rows: R[] | null | undefined, context?: Record<string, unknown>): Promise<R[]> {
    if (!rows || rows.length === 0) return rows ?? [];
    const legacy = await this.legacyOrganizationRowIds(context);
    return legacy.size === 0 ? rows : rows.filter((row) => !legacy.has(String((row as { id?: unknown }).id)));
  }

  /** Inside a write, the statements join its transaction: `context.transaction`, else the engine's ambient one ({@link legacyOrganizationRowsRead}). */
  private async legacyOrganizationRowIds(context?: Record<string, unknown>): Promise<ReadonlySet<string>> {
    const { driver, options } = legacyOrganizationRowsRead(this.engine, 'sys_metadata', context);
    return new Set((await readLegacyOrganizationRows(driver, 'sys_metadata', options)).keys());
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('SysMetadataRepository is closed');
  }

  /**
   * Defense-in-depth authorization gate.
   *
   * `intent` defaults to `'override-artifact'` (the historical strict
   * behavior). The protocol layer passes `'runtime-only'` after it has
   * verified — via the schema registry — that no artifact item exists
   * at `(type, name)`. In that case we accept types with
   * `allowRuntimeCreate: true`, even when `allowEnvironmentOverlay` is false.
   *
   * The env-var escape hatch (`OS_METADATA_WRITABLE`) applies to the
   * `runtime-only` intent ONLY. [ADR-0131 D6] Managed content is sealed: an
   * `override-artifact` write is a write onto an item a managed package
   * ships, and no door — this one included — admits it on the hatch. It used
   * to apply to both intents, "so operators can opt into artifact overrides
   * at runtime for emergency fixes"; that use is the one D6 withdraws.
   *
   * ## [#7682] The package door — which fact the refusal reports
   *
   * `packageId` is the base the CALLER named (`?package=` → `PutOptions.packageId`),
   * and until #7682 nothing on this path read it. Every refusal came out as
   * `NOT_OVERRIDABLE` / `NOT_CREATABLE` — a verdict about the metadata TYPE's
   * registry flags — so `PUT /api/v1/meta/object/showcase_task` answered
   * identically whether `?package=` pointed at a read-only package or a
   * writable one, and the two codes the ledger registers for the
   * package-writability condition (`ITEM_LOCKED`, `WRITABLE_PACKAGE_REQUIRED`,
   * both under `@objectstack/metadata-protocol`) were never emitted here at
   * all. Declared ≠ enforced.
   *
   * What this reads, and what it deliberately does NOT:
   *
   *  - **It changes exactly ONE allow decision: the env hatch (#8146).** Every
   *    REGISTRY limb still returns before this point, so a write allowed by
   *    the type registry still succeeds — including the ADR-0005 case that
   *    makes the naive "refuse writes into a read-only package" gate wrong: an
   *    org overlay of a code-shipped item *always* names the read-only package
   *    it customizes, and refusing that would close the whole overlay model.
   *    What moved BELOW the door is `OS_METADATA_WRITABLE`, and only it.
   *  - **Why that one moved — the #8146 ruling.** Maintainer ruling of
   *    2026-08-12 (option B): Studio's "Read-only" badge is telling the truth
   *    and the server should refuse, because the hatch is a **type**-level
   *    unlock by its own shipped documentation
   *    (`content/docs/deployment/environment-variables.mdx` — it treats named
   *    types "as `allowOrgOverride: true` … overridden per-org") and the
   *    package CHANGELOG's "deliberately does not unlock the org dimension".
   *    A type-level unlock says nothing about the PACKAGE dimension, so a
   *    hatch write that NAMES a read-only base is refused here.
   *  - **How far that reaches — NARROW, then BROAD by decision.** The door
   *    reads the base the caller NAMED, so under #8146 a package-LESS hatch
   *    write still landed an overlay of the artifact (env-wide, or per-org
   *    under an org kernel). That comment reserved the BROADER reading — the
   *    hatch never unlocks a write against an item a read-only package
   *    provides, named or not — for "a maintainer decision plus a docs/ADR
   *    change". [ADR-0131 D6] That decision is recorded: managed content is
   *    sealed, and the hatch opens the `runtime-only` intent only (see the
   *    hatch limb below). The docs entry (`environment-variables.mdx`) says
   *    so, and `sys-metadata-repository.package-writability.test.ts` pins the
   *    package-less hatch write refused where it used to land.
   *  - **Beyond the hatch it still refuses nothing new.** For every other
   *    intent this remains the code-selection for writes ALREADY refused; the
   *    difference is which true fact the refusal reports. Widening it into a
   *    general allow→deny gate would extend ADR-0070 D1 (measured on
   *    `saveMetaItem` creates) to `promoteDraft` / `restoreVersion` /
   *    `revertCommit`, which route through {@link put} and carry the row's OWN
   *    binding — i.e. it would break republishing and repair of legacy
   *    package-bound rows, surfaces nobody measured.
   *  - **Which code, by intent.** The two ledgered codes are not
   *    interchangeable, and each is the one whose prescription is TRUE for its
   *    case:
   *      • `runtime-only` — no artifact backs this name, so the caller is
   *        authoring a NEW item into a read-only base. That is exactly
   *        ADR-0070 D1's condition, and `saveMetaItem` already emits
   *        `WRITABLE_PACKAGE_REQUIRED` / 422 for it; this is the same
   *        condition stated the same way at the ONE persistence route, for the
   *        callers that do not pass through that gate. One vocabulary, two
   *        enforcement points — the shape `package-writability.ts` exists for.
   *      • `override-artifact` — an artifact backs this name and it is
   *        provided by a package the deployment ships. "Pick a writable base"
   *        is FALSE here (the artifact would still be code-shipped), so the
   *        honest code is `ITEM_LOCKED`: the write is refused because its
   *        target is read-only, which is precisely what Studio's "Read-only"
   *        badge tells the user. ADR-0010 reserves `_lockSource: 'package'`
   *        for this layer; the error carries it so a consumer can tell a
   *        package-provenance lock from an item's own `_lock` (which is
   *        enforced separately, by `assertLockAllowsWrite` in the protocol,
   *        and still sets `lock`/`lockReason` — this one does not claim a
   *        `_lock` value the item never declared).
   *  - **An unnamed base is not "read-only".** `isWritablePackage(null)` is
   *    `false` by design (the authoring path treats "no base resolved" as a
   *    refusal), but a package-LESS write is the ordinary env-local overlay,
   *    not a write into a read-only package. So the door only opens when the
   *    caller actually named one; otherwise the type-door codes stand
   *    unchanged, which is what every existing caller and test sees.
   *  - **The DELETE half is untouched.** `DeleteOptions` carries no
   *    `packageId` and {@link assertDeleteAllowed} passes none, so removal
   *    keeps today's codes verbatim — #6960's ruling moved the delete side on
   *    purpose and warns against symmetrising either way.
   */
  private assertAllowed(
    ref: { type: string; name: string },
    operation: 'save' | 'delete',
    intent: MetadataWriteIntent = 'override-artifact',
    packageId?: string | null,
    hidden?: HiddenHolderOf,
  ): void {
    const { type } = ref;
    const singular = pluralToSingular(type);
    const allowedByRegistry = OVERLAY_ALLOWED_TYPES.has(singular) || OVERLAY_ALLOWED_TYPES.has(type);
    if (allowedByRegistry) return;

    // Two-tier extension: runtime-only writes target a brand-new
    // (artifact-free) item, so they only need `allowRuntimeCreate`.
    // Two cases qualify:
    //   1. Type is statically registered with `allowRuntimeCreate: true`.
    //   2. Type has NO static registry entry — it was added at runtime
    //      by a plugin (e.g. `theme`, `api`, `connector`). The listing
    //      endpoint synthesises `allowRuntimeCreate: true` for these,
    //      so the write gate must accept them too. Otherwise the UI
    //      would advertise a writable type that 403s on save.
    if (intent === 'runtime-only') {
      if (RUNTIME_CREATE_ALLOWED_TYPES.has(singular) || RUNTIME_CREATE_ALLOWED_TYPES.has(type)) {
        return;
      }
      if (!STATIC_REGISTRY_TYPES.has(singular) && !STATIC_REGISTRY_TYPES.has(type)) {
        return;
      }
    }

    // Phase 3a-env-writable: env-var escape hatch. [#8146] READ here but
    // APPLIED below the package door — the door needs to know whether the
    // hatch is what would otherwise have allowed this write, because that
    // changes which remediation is true.
    const env = envWritableMetadataTypes();
    const hatchOpen = env.has(singular) || env.has(type);

    // [#7682 / #8146] The package door. Above the hatch limb, below every
    // registry limb — see the TSDoc for why that is the whole ruling.
    const namedBase = typeof packageId === 'string' && packageId.length > 0;
    if (namedBase && !isWritablePackage(this.engine, packageId)) {
      throw intent === 'runtime-only'
        ? SysMetadataRepository.readOnlyBaseCreateError(type, packageId as string, hatchOpen)
        : SysMetadataRepository.readOnlyBaseOverrideError(type, packageId as string, hidden);
    }

    // [#8146] The hatch unlocks the TYPE — for a write that named no base, or
    // named a writable one. It never reaches the package dimension. [ADR-0131
    // D6] Nor does it reach an item a managed package ships: it opens the
    // `runtime-only` intent alone, a write of an item no managed package
    // ships. The `override-artifact` intent falls through to the seal below
    // with the hatch open or shut.
    if (hatchOpen && intent === 'runtime-only') return;

    // [#20910, ADR-0126 §2, ADR-0131 D6] An item a managed package ships, of a
    // type with no overlay channel, is SEALED, and is refused with the ONE
    // sentence the protocol's package doors throw (`managedItemSealedSentence`)
    // — a Regime C type's row-built sentence naming its sanctioned path, and
    // the managed seal itself for every other type. Reached with the hatch
    // open or shut: the hatch decides nothing about such an item, so no
    // sentence here prescribes it.
    if (intent !== 'runtime-only') {
      const err: any = new Error(managedItemSealedSentence(singular, ref.name, operation));
      err.code = 'NOT_OVERRIDABLE';
      err.status = 403;
      throw err;
    }

    // `runtime-only` with no create channel: the hatch is the one door that
    // opens it (a write of an item no managed package ships), so it is named.
    const allowed = [
      ...OVERLAY_ALLOWED_TYPES,
      ...envWritableMetadataTypes(),
    ];
    // ⛔ No `[NOT_CREATABLE]` opener: that token IS the `code` this throw
    // declares below, so a bracketed restatement duplicates onto the prose
    // axis a fact the envelope already carries.
    const err: any = new Error(
      `'${type}' has neither allowEnvironmentOverlay nor allowRuntimeCreate in the registry. ` +
      `Overlay-allowed: ${Array.from(new Set(allowed)).join(', ') || '(none)'}. ` +
      `Set OS_METADATA_WRITABLE to enable additional types at runtime.`,
    );
    err.code = 'NOT_CREATABLE';
    err.status = 403;
    throw err;
  }

  /**
   * [#7682] `runtime-only` into a read-only base — the ADR-0070 D1 condition,
   * refused at the persistence route.
   *
   * Deliberately the SAME code, status and prescription as the
   * `saveMetaItem` emitter (`protocol.ts`, "D1 (ADR-0070)"): one condition,
   * one vocabulary, stated at both enforcement points rather than re-spelled
   * differently at each. The message stays user-actionable because here the
   * prescription is true — a writable base really is what this write needs.
   *
   * @internal [#8361] `saveMetaItem`'s ADR-0070 D1 gate now CALLS this emitter
   * instead of spelling a second sentence for the same condition — the CREATE
   * side of what #8184 did on the override side, and the reason this is
   * `static` rather than `private static`. ⛔ Do not re-privatise without
   * deleting that call site.
   *
   * Why the duplicate had to go rather than gain a copy of the clause below:
   * D1 refuses on a strictly WIDER predicate than this door (no `namedBase`
   * limb, no registry limbs above it), so every `saveMetaItem` write that
   * would have reached here had already been thrown by D1 — and D1's own
   * sentence carried no hatch clause. #8146's clause was therefore live only
   * for the direct `put` callers (`promoteDraft` / `restoreVersion` /
   * `revertCommit`), which carry the row's OWN package binding and never pass
   * through D1. Teaching D1 a SECOND copy of the clause would have put two
   * independently-authored sentences behind one condition, which is exactly
   * how the `NOT_OVERRIDABLE`-everywhere problem started.
   *
   * `name` is optional and positional-LAST on purpose. Omitted, the sentence
   * is byte-identical to the one the `put` callers have always seen (this seam
   * has no item name to offer them). Supplied by D1, it preserves the
   * `type/name` D1's own sentence has always shown, so delegation costs the
   * authoring surface no information. Widening the one emitter beats forking
   * it.
   */
  static readOnlyBaseCreateError(
    type: string,
    packageId: string,
    hatchOpen = false,
    name?: string,
  ): Error {
    const err: any = new Error(
      `Cannot create ${name ? `${type}/${name}` : type} in package '${packageId}': `
      + `that package is read-only (provided by code or an installed app), so it is not a writable base. `
      + `Switch to a writable package in the package selector, or create a new one, and retry.`
      // [#8146] Said only when the hatch IS set, because otherwise it is noise.
      // Without it the operator who just set the variable reads a refusal that
      // looks like the variable was ignored, and sets it again.
      + (hatchOpen
        ? ` (OS_METADATA_WRITABLE is set for '${pluralToSingular(type)}': it unlocks the metadata `
          + `TYPE, not package writability, so it does not make a read-only package a writable base.)`
        : ''),
    );
    err.code = 'WRITABLE_PACKAGE_REQUIRED';
    err.status = 422;
    err.packageId = packageId;
    err.docs = 'docs/adr/0070-package-first-authoring.md';
    return err;
  }

  /**
   * [#7682] `override-artifact` against an item a read-only package provides.
   *
   * `ITEM_LOCKED` rather than `WRITABLE_PACKAGE_REQUIRED`: switching packages
   * cannot help — the artifact is code-shipped wherever the caller points —
   * so the refusal states the lock and prescribes what DOES move it.
   * [ADR-0131 D6] The prescription no longer depends on the
   * `OS_METADATA_WRITABLE` hatch. #8146 chose it by whether the hatch was open
   * (shut: "set the hatch and write package-less"; open: "retry package-less
   * to land the overlay the hatch grants"), and both remedies are false now:
   * the item is managed content, sealed whichever way the write is spelled.
   * So the sentence names the seal, says the hatch does not open it (the
   * operator who set it is told why it did nothing, rather than setting it
   * again), and names the remedy that remains. Same code and status as ever.
   * `lockSource: 'package'` is ADR-0010's own reserved value for a lock the
   * PACKAGE layer asserts, which is what makes this distinguishable from the
   * item-level `_lock` refusal (`assertLockAllowsWrite`) that carries a `lock`
   * value read off the item. This one claims no `_lock`, because the item
   * declares none.
   *
   * @internal [#8184] Reachable from `protocol.ts` — deliberately, and it is
   * the whole point of that card. `saveMetaItem` carries a SECOND refusal for
   * this condition behind `environmentId !== undefined`, which shadowed this
   * door on every scoped kernel and answered the undiscriminated
   * `NOT_OVERRIDABLE` there. The two sites now share this ONE emitter rather
   * than each spelling the sentence: two independently-authored refusals for
   * one condition is how the `NOT_OVERRIDABLE`-everywhere problem started, and
   * a copy in `protocol.ts` would drift from this one the first time either
   * moves. ⛔ Do not re-privatise without deleting that call site.
   *
   * [ADR-0150 D3] `hidden`, stated for a request that named no package: a
   * disabled package is then named neither in the sentence nor as `packageId`.
   * Every prescription of the type opens with the enable, as an item of a
   * disabled package takes no change that a read shows.
   */
  static readOnlyBaseOverrideError(type: string, packageId: string, hidden?: HiddenHolderOf): Error {
    const singular = pluralToSingular(type);
    const hides = hidden?.(packageId) !== undefined;
    const where = hides ? holderPhrase(packageId, hidden) : `package '${packageId}'`;
    // [#20910, ADR-0126 §2] A type with a Regime C row is told its row's
    // sanctioned path — never the hatch: a locked Regime C base is customized
    // by its clone or switched off. The opener is shortened to the lock, so the
    // prescription and its ADR-0126 citation arrive whole inside the REST
    // door's 500-character bound (pinned with a long package id). The code,
    // the status, `lockSource`, `packageId` and `docs` are the same for every
    // type.
    const regimePrescription = packagedBaseRegimePrescription(singular);
    const err: any = new Error(regimePrescription !== undefined
      ? `Cannot overlay '${type}' in ${where}: ` + (hides
        ? `its packaged base is locked against in-place edits. Enable that package first (${ENABLE_PACKAGE}), then do this. `
        : 'that package is read-only, and its packaged base is locked against in-place edits. ') + regimePrescription
      : `Cannot overlay '${type}' in ${where}: that package is read-only (a managed package) `
      + `and the type has no environment overlay channel (allowEnvironmentOverlay=false), so this item is sealed `
      + `against runtime edits, and OS_METADATA_WRITABLE does not open a managed item. `
      + `Edit the source artifact and redeploy. See docs/adr/0010-metadata-protection-model.md.`);
    err.code = 'ITEM_LOCKED';
    err.status = 403;
    err.lockSource = 'package';
    if (!hides) err.packageId = packageId;
    err.docs = 'docs/adr/0010-metadata-protection-model.md';
    return err;
  }

  /**
   * [#6960] The DELETE half of {@link assertAllowed}, and the only place the
   * two verbs diverge.
   *
   * ## Why the divergence exists
   *
   * `assertAllowed` refuses an `override-artifact` write on any type without
   * `allowEnvironmentOverlay`, and it is TOPOLOGY-INDEPENDENT — a control-plane
   * kernel (`environmentId === undefined`) skips the protocol's own two-tier
   * block entirely and lands here instead. That made it the second of the two
   * refusal points #6960 measured: on an environment carrying an overlay row
   * authored BEFORE commit ee58392e1 rolled `allowOrgOverride` back to
   * `false`, the row kept merging overlay-wins at read time while the ordinary
   * "Reset to package default" answered 403 — the removal reachable only
   * through `OS_METADATA_WRITABLE`. Maintainer ruling, 2026-08-10: the delete
   * side moves. Removing an overlay restores the code-declared state; it is
   * the narrowing direction and cannot widen anything.
   *
   * ## The boundary, which is the whole safety argument
   *
   * Keyed on `supportsOverlay` ({@link OVERLAY_CAPABLE_TYPES}), NOT on
   * `allowEnvironmentOverlay`:
   *
   *  - `supportsOverlay: true` — the removal carve-out: a row under this
   *    name is a customization sitting on top of a code-declared default
   *    (served for `permission`, withheld from the read by ADR-0131 D6's seal
   *    for every other such type), and subtracting it restores that default.
   *    This is the tier commit ee58392e1 rolled back (`permission` /
   *    `position` / `page` / `app` / `dataset` / `book`).
   *  - `supportsOverlay: false` — `object` above all, whose overlay registers
   *    as its own contributor LAYER (ADR-0029 D9) rather than merging, and
   *    whose reset refusal is D9.6's declared, maintainer-approved cost. It
   *    does not reach this carve-out, and `protocol-object-overlay-layer.test.ts`
   *    pins that on both topologies — including the control-plane case, which
   *    is refused HERE and nowhere else.
   *
   * ## Two things this deliberately does NOT do
   *
   *  - It does not touch `put`. Create and update on such an item stay refused
   *    exactly as today; the asymmetry is the ruling, not an oversight, and
   *    "restoring symmetry" here re-opens the write door commit ee58392e1 closed.
   *  - It does not widen `runtime-only`. That intent means "no artifact under
   *    this name", which the `allowRuntimeCreate` tier already governs — so
   *    the carve-out is scoped to the `override-artifact` intent, which is
   *    precisely the artifact-backed case the ruling names.
   *
   * ## [#21899] The origin-gated type, the same lift for a different reason
   *
   * An ORIGIN-GATED type (`isOriginGatedType`, `./packaged-base-regime.ts` —
   * `datasource`: ADR-0126 §3, code-defined read-only, runtime-created free)
   * does not declare `supportsOverlay`, so the carve-out above never reached
   * it. It is lifted here on its own ground: the runtime never persists a
   * code-defined item of the type, so a stored row under its name is never a
   * layer of it — only residue a runtime write left — and removing it restores
   * the code definition, the narrowing direction #6960's ruling names. This
   * gate is reached only with a row (`delete` refuses a missing one with a
   * conflict); the protocol's delete door answers the row-less removal with
   * its own refusal before asking here (`originGatedRemovalRefusal`).
   * `object`, with the same registry flags, is not origin-gated and keeps the
   * refusal.
   */
  private assertDeleteAllowed(
    ref: { type: string; name: string },
    intent: MetadataWriteIntent = 'override-artifact',
  ): void {
    const { type } = ref;
    if (intent !== 'runtime-only') {
      const singular = pluralToSingular(type);
      if (OVERLAY_CAPABLE_TYPES.has(singular) || OVERLAY_CAPABLE_TYPES.has(type)) return;
      if (isOriginGatedType(singular)) return;
    }
    this.assertAllowed(ref, 'delete', intent);
  }

  private whereFor(
    ref: Pick<MetaRef, 'type' | 'name'>,
    state: OverlayState = 'active',
    packageId?: string | null,
    /**
     * [#22877] The bundle member, as {@link OVERLAY_MEMBER_COLUMN} stores it
     * (`null` = the canonical member, IS NULL) — from {@link overlayMemberValue}
     * or {@link overlayMemberOfBody}. `undefined` adds no predicate: the answer
     * both give for a type whose identity is `name` alone, so its `where` is
     * byte-identical to what it was before the column existed.
     */
    member?: string | null,
  ): Record<string, unknown> {
    const where: Record<string, unknown> = {
      type: ref.type,
      name: ref.name,
      state,
    };
    // ADR-0048 — when the caller scopes by package, the overlay row is keyed by
    // `(org, type, name, package_id)` so two installed packages shipping the
    // same name each get their OWN customization row (a package-less / global
    // overlay uses `package_id IS NULL`). When `packageId` is omitted, the
    // package dimension is left out so the query keeps its historical "match
    // any package" behaviour. The writes never rely on it: they resolve the
    // binding from the row that read returned and state it (#6215).
    //
    // ⚠️ [#8907] "Match any package" is a fallback for a caller that genuinely
    // has no package in hand — NOT a property the RESOLVING reads may lean on.
    // This comment used to claim the opposite ("which is what the RESOLVING
    // reads want — delete/promote/restore each locate the one row whatever it
    // is bound to"), and "the one row" is an assumption the ADR-0048 key model
    // does not grant: with two packages holding rows for the same
    // `(org, type, name)` the query cannot distinguish them, so `findOne`
    // returns a driver-order coin toss. Measured on `promoteDraft`: publishing
    // package A promoted package B's pending draft, drained B's row, recorded
    // it under A's commit, and left A's own edit pending while answering
    // `success: true`. A caller that KNOWS the binding must state it — see
    // {@link promoteDraft}'s `packageId`. The `delete` and `restoreVersion`
    // resolving reads take the same option (#6215); [#29414] the commit revert
    // states it on both.
    if (packageId !== undefined) where.package_id = packageId; // string → eq; null → IS NULL
    if (member !== undefined) where[OVERLAY_MEMBER_COLUMN] = member; // string → eq; null → IS NULL
    return where;
  }

  private fullRef(ref: Pick<MetaRef, 'type' | 'name'>): MetaRef {
    return {
      org: this.orgLabel,
      type: ref.type,
      name: ref.name,
    };
  }

  /**
   * [#21978] The version a stored row is SERVED as — the one value this
   * repository hands out for it and accepts back as its head.
   *
   * The stored `checksum` when the row carries one. A row stored without one
   * is served as the hash of its stored body, computed exactly as `put` stamps
   * a write (`hashSpec(body, type)`, hashed as its type). Every read serves it
   * through {@link rowToItem}: `get`, `list`, and the parents `promoteDraft`,
   * `restoreVersion` and the post-promotion drain pass to `put` / `delete`.
   * Those two take it back through {@link lockAccepts}.
   *
   * A pair adjustment row served as unreadable (ADR-0168 D4.7) has no body to
   * hash: without a stamp its version is the hash of what is stored, as
   * stored, so other bytes are another version.
   *
   * ⛔ Not a backfill: nothing is written here. The next write stamps the row.
   *
   * @param body - The body the row is served with ({@link servedRowBody}).
   */
  private servedVersion(ref: Pick<MetaRef, 'type'>, row: any, body: Record<string, unknown>): string {
    return row.checksum ?? hashSpec(unreadableStoredBodyReason(body) === undefined ? body : row.metadata ?? null, ref.type);
  }

  /**
   * [#21978] The head `put` / `delete` report in a {@link ConflictError} for
   * `row`: its {@link servedVersion}, so a conflict names the version a read
   * hands out. `null` when there is no row, or when a row with no `checksum`
   * has stored bytes that do not parse and is served by no read (every type
   * but the pair adjustments, {@link servedRowBody}): a lock refusal must not
   * turn into a parse failure.
   */
  private lockHead(ref: Pick<MetaRef, 'type'>, row: any): string | null {
    if (!row) return null;
    if (row.checksum != null) return row.checksum as string;
    let body: Record<string, unknown>;
    try {
      body = servedRowBody(ref.type, row);
    } catch {
      return null;
    }
    return this.servedVersion(ref, row, body);
  }

  /**
   * [#21978] Does `parent` name the head of `row` (`null` = no row)? The
   * optimistic lock of `put` and `delete`.
   *
   * A row's head is the version it is SERVED as ({@link servedVersion}). The
   * lock used to compare against the raw `checksum` column instead, so a row
   * stored without one — the datasource admin door wrote such rows before it
   * stamped them — was served one version and judged against `null`: every
   * write and delete through the metadata door answered `409
   * METADATA_CONFLICT`, an unpinned (last-write-wins) one included, since the
   * door takes the parent from the same read.
   *
   * Accepted, and nothing else:
   *   - the row's stored stamp — the old compare, unchanged. For a row with a
   *     `checksum` this is its served version, so such a row is judged exactly
   *     as before; for a row with none it is `null`, which some writers pass
   *     for such a row today (`migrateStoredMetadata` hands the raw column on),
   *     and that match stays;
   *   - for a row with no `checksum`, its served version.
   */
  private lockAccepts(ref: Pick<MetaRef, 'type'>, row: any, parent: string | null): boolean {
    const stamped: string | null = row?.checksum ?? null;
    if (parent === stamped) return true;
    return stamped === null && parent !== null && parent === this.lockHead(ref, row);
  }

  private rowToItem(ref: Pick<MetaRef, 'type' | 'name'>, row: any): MetadataItem {
    // [ADR-0168 D4.7] An unreadable pair adjustment row is served as the
    // unreadable body; a row of any other type that does not parse throws.
    const body = servedRowBody(ref.type, row);
    // [#21978] The one served version — the head `put` / `delete` accept.
    const hash: string = this.servedVersion(ref, row, body);
    return {
      ref: this.fullRef(ref),
      body,
      hash,
      parentHash: null,
      // #4556 — `updated_by` / `created_by` are lookup('sys_user') too;
      // absent means absent, not a user called 'unknown'.
      authoredBy: (row.updated_by as string | null | undefined) ?? (row.created_by as string | null | undefined) ?? null,
      // [#13997] The builtin audit columns materialise as a JS `Date` on the
      // live dialects; `authoredAt` is declared `z.string()`.
      authoredAt: canonicalIsoInstant(row.updated_at ?? row.created_at) ?? new Date().toISOString(),
      message: undefined,
      seq: this.seqCounter,
    };
  }

  /**
   * [#21790] Does `row` already store the body this write hashes to `hash`?
   * The question `put`'s no-op short-circuit asks — about CONTENT.
   *
   * For a type with no declared ordered map the stored stamp answers it, as it
   * always has: those types' canonical form never changed, so a stamp equals
   * the hash of the bytes beside it.
   *
   * A type WITH one (`orderedMapKeys`) is answered by re-hashing the stored
   * body under the current rule, because its stored stamp may predate that
   * rule — every row written before the canonical form started keeping the
   * map's order carries the order-blind stamp. Trusting that stamp misfires
   * BOTH ways:
   *   - an identical re-save looks changed (current hash ≠ old stamp) and
   *     writes a history row recording no change — so the stamp is not the
   *     arbiter of "unchanged";
   *   - a reorder INTO sorted key order looks unchanged, because the old
   *     stamp IS the sorted form's hash — the very drop #21790 fixed,
   *     surviving on exactly the rows stored before the fix.
   * Re-hashing the stored bytes is exact in both directions. The stamp itself
   * is left as written: it is the row's version token (see `put`).
   *
   * Stored bytes that do not parse are not the incoming body, so the answer is
   * "changed" and the write goes ahead — which is also what lets a save repair
   * such a row, exactly as it could before this comparison read the bytes.
   */
  private storedBodyUnchanged(
    ref: Pick<MetaRef, 'type'>,
    row: any,
    storedHash: string | null,
    hash: string,
  ): boolean {
    // [ADR-0168 D4.7] A pair adjustment row whose body cannot be read keeps the
    // stamp of the body it held, so a Setup write of that same body matched
    // the stamp and left the unreadable body in place: its bytes are read.
    if (storedHash === hash && isPairAdjustmentType(ref.type) && unreadableStoredBodyReason(storedPairRowDocument(ref.type, row)) !== undefined) {
      return false;
    }
    if (orderedMapKeys(ref.type).length === 0) return storedHash === hash;
    let storedBody: unknown;
    try {
      storedBody =
        typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {});
    } catch {
      return false;
    }
    return hashSpec(storedBody, ref.type) === hash;
  }

  private broadcast(evt: MetadataEvent): void {
    for (const w of Array.from(this.watchers)) {
      try { w.dispatch(evt); } catch { /* listener errors don't break the repo */ }
    }
  }

  private matchesFilter(evt: MetadataEvent, filter: WatchFilter): boolean {
    if (filter.type && evt.ref.type !== filter.type) return false;
    if (filter.name && evt.ref.name !== filter.name) return false;
    if (filter.org && evt.ref.org !== filter.org) return false;
    return true;
  }

  /**
   * The environment's monotonic event sequence. Reads `MAX(event_seq) + 1`
   * from `sys_metadata_history`, as the newest row only
   * ({@link newestHistoryNumber}). Its callers are the put/delete bodies run
   * through {@link withTxn}, and a transaction does NOT always surround them:
   * on a connection that gives none (remote Turso declares
   * `supports.transactionsUnsupported`, ADR-0119 D1) two concurrent writers
   * read the same MAX and derive the same number. The unique `(event_seq)`
   * index refuses the second insert, and {@link appendHistoryRow} answers that
   * refusal by calling this again (#38984). Inside a real transaction on
   * PostgreSQL or MySQL the race cannot start: the number is read under the
   * event log's lock, held to commit (#42731,
   * `sys-metadata-event-seq-lock.ts`). Anywhere else inside a transaction
   * (SQLite serializes its writers) a refusal still rolls the transaction
   * back whole.
   *
   * #4867 (same shape as #4825 on the legacy `DatabaseLoader` path; rule from
   * #4632) — discriminate by error TYPE. This used to `catch { return 1 }`
   * under a comment that named only the benign reason and then answered every
   * reason with it. Exactly one reason licenses `1`: the history table has not
   * been provisioned, so there is no row to collide with. Every other reason —
   * dropped connection, timeout, insufficient privileges — means the rows are
   * still there and merely were not seen, and numbering from 1 against a table
   * with N rows **collides with existing rows** while the insert SUCCEEDS and
   * the log stays empty.
   *
   * Being inside a transaction does not save this. A transaction serialises
   * *concurrent* writers; it has no opinion about a number derived from a read
   * that failed, and a successfully committed transaction commits a wrong
   * `event_seq` just as durably as a non-transactional insert does. What the
   * transaction *does* give us is the clean remedy: throw, and the whole write
   * rolls back rather than committing an invented number.
   *
   * @param asked - [#44844] The newest number, when {@link write} asked for it
   *        already; the verdict on a failed read is given here either way.
   * @throws The underlying driver error, unchanged, for every non-benign read
   *         failure — aborting the enclosing put/delete. Deliberate: a sequence
   *         number this method cannot derive from data it actually read is not
   *         a number it may invent.
   */
  private async nextEventSeq(ctx: any, asked?: Promise<number>): Promise<number> {
    try {
      // [#42731] Inside a transaction on PostgreSQL or MySQL the number is
      // taken under the event log's lock, held to commit, and read from what
      // committed before it (`sys-metadata-event-seq-lock.ts`): two
      // transactions can no longer derive the same next number, so a save of
      // one item never refuses a save of another. `undefined` where no lock is
      // taken: the read below, as before.
      const newest = await lockEventLogAndReadNewestSeq(this.engine, this.historyTable, ctx);
      if (newest !== undefined) {
        this.noteHistoryReadable();
        return newest + 1;
      }
      const max = await (asked ?? this.newestHistoryNumber('event_seq', {}, ctx));
      this.noteHistoryReadable();
      return max + 1;
    } catch (error) {
      return this.historyCounterVerdict(
        error,
        'event_seq',
        'the history cursor that history ordering and rollback targeting both stand on',
      );
    }
  }

  /**
   * [#38984] Insert one history row of a put or delete whose parent
   * `sys_metadata` write has already run, and answer the `event_seq` stored.
   *
   * ## Inside a transaction: one attempt, as before
   *
   * When {@link withTxn} gave a transaction (the context carries
   * `transaction`: a driver that rolls back, or an outer unit this write
   * joined), a refused insert is rethrown unchanged and the transaction rolls
   * the parent write back with it. A retry there would be wrong: Postgres
   * aborts the whole transaction on the refusal, so a second statement in it
   * only fails again. The in-memory and file-SQLite engines take this branch.
   *
   * ## With no transaction: re-derive a taken `event_seq`, or undo
   *
   * `MAX(event_seq) + 1` races between concurrent writers when nothing
   * serialises them (see {@link nextEventSeq}). The engine's refusal of the
   * second insert is the `DUPLICATE_RECORD` envelope (ADR-0112) naming this
   * table as `object` and `event_seq` as `field`; on exactly that refusal the
   * seq is read again after a short random wait and the row inserted again,
   * at most `attempts` times in all. Each round lands at least one of the
   * contending writers, so the cap bounds the wait, not the outcome of
   * ordinary contention.
   *
   * Only `event_seq` is re-derived. A refusal on the lineage key
   * `(type, name, version)` means a concurrent write of the SAME item already
   * recorded this version. Numbering this write past it would make the
   * history log's newest version name one body while the live row, written by
   * whichever of the two updated it last, may hold the other; and undoing
   * this write would erase that other write's change too. So it is neither
   * retried nor undone: the answer says the row was written and the log does
   * not list it.
   *
   * The cap spent, or the seq not re-readable mid-race, runs `undo`, which
   * reverses the parent write while that row still holds it and answers
   * whether it did. Either way the caller is told, by a
   * `409 CONCURRENT_UPDATE` whose sentence says what is stored: nothing
   * (undone, or already replaced by another writer), or the row without its
   * history row (the lineage case, or an `undo` that failed). It never says
   * "no record was written" of a row that was.
   *
   * A failure that is not this race (no `DUPLICATE_RECORD` on this table: a
   * dropped connection, a missing table) is rethrown unchanged with no undo,
   * as before: it is a fault, not a conflict, and its own text makes no claim
   * about the parent row.
   */
  private async appendHistoryRow(
    ctx: any,
    ref: Pick<MetaRef, 'type' | 'name'>,
    verb: 'save' | 'delete',
    firstSeq: number,
    row: Record<string, unknown>,
    writeContext: Record<string, unknown>,
    undo: () => Promise<boolean>,
  ): Promise<number> {
    const attempts = 8;
    const transactional = (ctx as { transaction?: unknown } | undefined)?.transaction != null;
    let seq = firstSeq;
    for (let attempt = 1; ; attempt++) {
      let refusal: unknown;
      try {
        await this.engine.insert(this.historyTable, { ...row, event_seq: seq }, { context: writeContext });
        return seq;
      } catch (error) {
        if (transactional) throw error;
        refusal = error;
      }
      const refused = refusal as { code?: unknown; object?: unknown; field?: unknown } | null | undefined;
      const onHistoryKey = refused?.code === 'DUPLICATE_RECORD' && refused.object === this.historyTable;
      if (onHistoryKey && refused.field === 'event_seq' && attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(250, 4 * 2 ** attempt)));
        try {
          seq = await this.nextEventSeq(ctx);
        } catch (readError) {
          throw await this.unrecordedHistoryRefusal(ref, verb, readError, 'the event sequence could not be read again', undo);
        }
        continue;
      }
      // Not this race: rethrown unchanged, as before this method existed.
      if (!onHistoryKey) throw refusal;
      if (refused.field !== 'event_seq') {
        throw await this.unrecordedHistoryRefusal(ref, verb, refusal, 'lineage', undo);
      }
      throw await this.unrecordedHistoryRefusal(
        ref,
        verb,
        refusal,
        `the event sequence was still taken by concurrent writes after ${attempt} attempts`,
        undo,
      );
    }
  }

  /**
   * [#38984] The answer {@link appendHistoryRow} throws when a history row did
   * not land on a connection with no transaction: undoes the parent write
   * first unless `reason` is `'lineage'`, then says what is stored. `cause`
   * keeps the refusal; a failed undo rides as `undoError`. Neither error's
   * text is quoted, since a driver's message can carry its statement.
   */
  private async unrecordedHistoryRefusal(
    ref: Pick<MetaRef, 'type' | 'name'>,
    verb: 'save' | 'delete',
    cause: unknown,
    reason: string,
    undo: () => Promise<boolean>,
  ): Promise<Error> {
    const item = `${ref.type}/${ref.name}`;
    const done = verb === 'save' ? 'saved' : 'deleted';
    let message: string;
    let undoError: unknown;
    if (reason === 'lineage') {
      message =
        `${item} was ${done}, but its history row was refused: a concurrent write of the same item recorded ` +
        `the same version first. The stored row may hold either write, and the history log does not list this one. ` +
        `Read the item back before you ${verb} it again.`;
    } else {
      let undone: boolean | undefined;
      try {
        undone = await undo();
      } catch (error) {
        undoError = error;
      }
      message =
        undone === true
          ? `The ${verb} of ${item} was undone: its history row could not be recorded (${reason}), and this ` +
            `connection has no transaction to roll the write back, so the row was put back as it was. Nothing ` +
            `from this ${verb} is stored; ${verb} it again.`
          : undone === false
            ? `The ${verb} of ${item} is not stored: its history row could not be recorded (${reason}), and a ` +
              `concurrent write had already replaced the row it wrote. Read the item back before you ${verb} it again.`
            : `${item} was ${done} without its history row: it could not be recorded (${reason}), and undoing ` +
              `the write on this connection, which has no transaction, failed too. The stored row holds this ` +
              `${verb} and the history log does not list it. Read the item back before you ${verb} it again.`;
    }
    return Object.assign(new Error(message), {
      code: 'CONCURRENT_UPDATE' as const,
      status: 409 as const,
      cause,
      ...(undoError !== undefined ? { undoError } : {}),
    });
  }

  /**
   * Per-(org,type,name) lineage counter. Reads from history (not from
   * `sys_metadata.version`) so delete + recreate continues incrementing
   * instead of restarting at 1.
   *
   * #4867 — which is exactly why the old `catch { return 1 }` was the worse of
   * the two: a read failure restored, precisely, the behaviour this method
   * exists to prevent. The lineage restarts at 1, collides with the existing
   * lineage rows, and `MetadataManager.rollback(type, name, version)` /
   * `POST /api/v1/meta/:type/:name/rollback` locate their snapshot BY this
   * number — so a rollback can land on a different record's same-numbered
   * version. Same discrimination, same rethrow; see {@link nextEventSeq}.
   *
   * @throws The underlying driver error for every non-benign read failure.
   */
  private async nextItemVersion(
    ref: Pick<MetaRef, 'type' | 'name'>,
    ctx: any,
    asked?: Promise<number>,
  ): Promise<number> {
    try {
      const max = await (asked ?? this.newestHistoryNumber('version', { type: ref.type, name: ref.name }, ctx));
      this.noteHistoryReadable();
      return max + 1;
    } catch (error) {
      return this.historyCounterVerdict(
        error,
        'version',
        `the ${ref.type}/${ref.name} lineage counter that rollback resolves a snapshot by`,
      );
    }
  }

  /**
   * [#44844] The highest `event_seq`, or the highest `version` of one item,
   * the history table holds; `0` when it holds no row under `where`.
   *
   * One number of one row is asked for, newest first, which every engine
   * answers from the unique index the history object declares on exactly these
   * columns (`event_seq`; `type, name, version`). It used to be every row under
   * `where`, each with the body it recorded, to keep one number of them: the
   * whole history of the environment for `event_seq`, on every save.
   *
   * What refuses a second writer that read the same number is unchanged: the
   * two unique indexes, and {@link appendHistoryRow}'s re-read.
   *
   * A newest row whose number is not a number settles nothing: PostgreSQL
   * orders NULL first descending, so a legacy row without one would hide every
   * numbered row under it. Every row is read then, as before.
   *
   * @throws The driver's error, unchanged; its callers judge it by type.
   */
  private async newestHistoryNumber(
    counter: 'event_seq' | 'version',
    where: Record<string, unknown>,
    ctx: any,
  ): Promise<number> {
    const context = { ...ctx, isSystem: true };
    const highest = (rows: Array<Record<string, unknown>>) =>
      rows.reduce((max, row) => {
        const value = row[counter];
        return typeof value === 'number' && value > max ? value : max;
      }, 0);
    const newest: Array<Record<string, unknown>> = await this.engine.find(this.historyTable, {
      where,
      fields: [counter],
      orderBy: [{ field: counter, order: 'desc' }],
      limit: 1,
      context,
    });
    if (newest.every((row) => typeof row[counter] === 'number')) return highest(newest);
    return highest(await this.engine.find(this.historyTable, { where, fields: [counter], context }));
  }

  /**
   * The shared `catch` verdict for both history-derived counters (#4867).
   *
   * @returns `1` — and ONLY — when the table genuinely does not exist yet:
   *          no rows, therefore nothing to collide with, therefore 1 really is
   *          the next number.
   * @throws The original error for every other read failure, after reporting
   *         the consequence once at `error` level (AGENTS.md "Degradation log
   *         levels": this is a durability/consistency degradation, not a
   *         functional one — the system keeps looking healthy while the bytes
   *         it persists are wrong).
   */
  private historyCounterVerdict(
    error: unknown,
    counter: 'event_seq' | 'version',
    subject: string,
  ): 1 {
    // Benign — and only benign: a fresh DB has no row to be inconsistent with.
    // [commit 4cda78c9b] Both callers read `this.historyTable`, so a failure naming any
    // other relation is not evidence that THIS one is empty.
    if (isMissingTableError(error, this.historyTable)) return 1;
    // [#21516] The same emptiness in a composition that does not register the
    // history object at all (a lean embedding, a bare-kernel test): the
    // engine's in-process verbs now refuse an unresolved name with
    // `OBJECT_NOT_FOUND` before any driver is asked, rather than reaching a
    // table by that raw name. It is the not-provisioned case the missing-table
    // arm above already covers — there is no history object here, so no
    // lineage to collide with and 1 really is the next number. Attributed on
    // the error's own `object`, like the relation check above: a refusal
    // naming a different object is not evidence about `this.historyTable`.
    const refused = error as { code?: unknown; object?: unknown } | null | undefined;
    if (refused?.code === 'OBJECT_NOT_FOUND' && refused.object === this.historyTable) return 1;

    if (!this.historyCounterFailureReported) {
      this.historyCounterFailureReported = true;
      console.error(
        `[SysMetadataRepository] Could not read \`${this.historyTable}\` to determine the next ` +
          `\`${counter}\` (${subject}) — the metadata write is being ABORTED and the enclosing ` +
          `transaction rolled back, so nothing is committed and the caller sees the failure. ` +
          `This path used to answer \`${counter} = 1\` instead, taking a failed read for an empty table: against a table that ` +
          `already has rows that number COLLIDES with an existing row, while the insert SUCCEEDS ` +
          `and not one line is logged — leaving version ordering untrustworthy and rollback ` +
          `targets ambiguous (a rollback can then resolve to a different record's same-numbered ` +
          `version). No retry and no restart repairs that; a failed write is the loud, ` +
          `recoverable alternative. Fix the datasource/driver error below (connection, timeout, ` +
          `privileges) and retry the write.`,
        error,
      );
    }
    throw error;
  }

  /**
   * Recovery half of the #4867 report: the counters are readable again, so the
   * next outage gets to speak. Says so once, and only if something was said.
   */
  private noteHistoryReadable(): void {
    if (!this.historyCounterFailureReported) return;
    this.historyCounterFailureReported = false;
    console.info(
      `[SysMetadataRepository] \`${this.historyTable}\` is readable again — \`event_seq\` / ` +
        `\`version\` numbering recovered and metadata writes are being recorded again. Writes ` +
        `rejected during the outage were not applied and must be re-submitted.`,
    );
  }

  /**
   * The post-promotion draft drain (#4981) — the `sys_metadata` write whose
   * failure leaves a promoted draft row behind.
   *
   * Extracted as a *named* callee for one reason beyond readability: the write
   * itself is `this.delete(...)`, and `delete` is far too common a method name
   * to put in `DURABILITY_CRITICAL_CALLEES`. Naming the seam is what lets
   * `scripts/check-durability-degradation-log-level.mjs` see it and keep this
   * catch from ever going quiet again — the same move #5001 made when the
   * guarded write was hidden inside a closure the AST scan could not enter.
   */
  private async dropPromotedDraftRow(
    ref: MetaRef,
    draftHash: string,
    opts: { actor: string | null; source?: string; intent?: MetadataWriteIntent; member?: string | null },
    /**
     * [#8907] ADR-0048 binding of the row that was promoted. Threaded so the
     * drain deletes THAT row rather than re-resolving `(org, type, name)`
     * package-agnostically — see the call site for why an unscoped drain is the
     * second face of the same defect.
     */
    packageId: string | null,
  ): Promise<void> {
    await this.delete(ref, {
      parentVersion: draftHash,
      actor: opts.actor,
      source: opts.source ?? 'sys-metadata-repo.publish',
      intent: opts.intent ?? 'override-artifact',
      state: 'draft',
      packageId,
      // [#22877] …and under the member it was promoted from.
      member: opts.member,
    });
  }

  /**
   * The verdict for a failed draft drain (#4981) — same shape as the
   * #4728 / #4825 / #4867 family: **one benign cause may not amnesty every
   * cause**. Before this, a bare `catch {}` named the concurrent-publisher
   * race in its comment and swallowed connection drops, timeouts, privilege
   * errors and driver faults with it.
   *
   * **Benign — silent, and only these.** Both arms are a `ConflictError` from
   * {@link delete}, which does its own row lookup before touching the driver,
   * so "the row is gone" is not a driver-dependent signal but a ConflictError
   * carrying `actualHead === null`:
   *
   *   - `actualHead === null` — a concurrent publisher already drained the
   *     draft. Exactly the race the old comment described: no row is left.
   *   - `actualHead !== draftHash` — a *newer* draft was saved while this
   *     publish was in flight. The row that survives is not stale, it is
   *     genuine pending work, and dropping it would have destroyed an admin's
   *     edit. "Has unpublished changes" is then *correct*, so reporting a
   *     consequence here would be a false alarm — and AGENTS.md is explicit
   *     that escalating a non-degradation to `error` is the mirror-image
   *     failure of hiding one.
   *
   * **Everything else — reported at `error`, and never thrown.** The drain
   * runs after the `put` committed. Throwing would (a) report a durably
   * successful publish as a failure and (b) invite the caller to retry — and a
   * retried publish is precisely the harmful path, because it promotes the
   * stale draft a second time. So the failure is surfaced two ways instead:
   * loudly in the log, and machine-readably as {@link DraftDrainFailure} on
   * the result. This is a durability/consistency degradation by the AGENTS.md
   * test — the system keeps looking healthy while something it claims to have
   * cleaned up is still there — so it is `error`, not `warn` (#4632).
   *
   * Unlike #4867's once-per-outage reporting, this speaks on **every**
   * occurrence: each one names a different orphaned artifact, and the remedy
   * is per-row. Deduplicating would hide which drafts are stale, which is the
   * one fact the reader needs.
   *
   * @returns `undefined` for the benign races; a {@link DraftDrainFailure} —
   *          after reporting it — for every other failure.
   */
  private draftDrainVerdict(
    error: unknown,
    ref: MetaRef,
    draftHash: string,
  ): DraftDrainFailure | undefined {
    if (error instanceof ConflictError) return undefined;

    const full = this.fullRef(ref);
    console.error(
      `[SysMetadataRepository] Published ${full.type}/${full.name} but could NOT drop its ` +
        `promoted draft row. The publish itself COMMITTED — the active row holds the published ` +
        `body and the history event was recorded — so this is reported, not thrown, and ` +
        `promoteDraft() still returns success. Consequence: the \`state='draft'\` row for ` +
        `${full.type}/${full.name} (org ${full.org}, checksum ${draftHash}) is STILL in ` +
        `\`sys_metadata\`, and nothing retries or repairs it — Studio/Setup will keep showing ` +
        `this artifact as having unpublished changes when it has none, and the NEXT publish of ` +
        `it promotes that same already-published body again (harmless while the active row is ` +
        `unchanged, but it overwrites the active row if anything has published or reverted it ` +
        `since). Remedy: fix the datasource/driver error below (connection, timeout, ` +
        `privileges), then re-publish ${full.type}/${full.name} — the drain runs again and ` +
        `succeeds — or delete the row directly from \`sys_metadata\` ` +
        `(type=${full.type}, name=${full.name}, state='draft').`,
      error,
    );
    return { ref: full, draftHash, cause: error };
  }

  /** Lightweight UUID-ish id for history rows; sufficient for an audit log. */
  private uuid(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}
