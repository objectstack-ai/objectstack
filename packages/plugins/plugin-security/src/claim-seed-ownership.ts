// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * claimSeedOwnership — hand seeded business records to the first platform admin.
 *
 * ## [#23354] Only the rows the seed wrote (ADR-0138 D1)
 *
 * "Unowned" is not "seeded". A guest-written row and a public form's intake
 * keep no owner on purpose — ADR-0138 D1 item 5: "the owner stays unset" when
 * nothing in the scenario sets it — and no stored column tells such a row from
 * a seed row. This pass used to re-own every NULL-owner row of every eligible
 * object on every `app:seeded`, so it handed those rows to the platform admin
 * at the next boot. The NULL arm now re-owns only the ids the seed loader
 * reported landing on (`SeedLoadResult.landedIds`), read through the
 * `seed-settlement` contract's `seededRecordIds` ({@link ClaimOwnershipOptions}):
 * `owner_id IS NULL AND id IN (seeded ids)`. The loader records a row its key
 * matched on a replay as well as one it wrote, so a later boot's replay names
 * the rows an earlier boot seeded and the claim still reaches them. Every other
 * unowned row is left as its writer left it.
 *
 * The `usr_system` arm is unchanged: only a seed (or a legacy install) writes
 * that owner — the guest stamp and the form doors never do, and no runtime
 * writer stamps it — so the seed identity is its own selector.
 *
 * Seed writers that emit no `app:seeded` publish no rows here and are outside
 * this pass's purpose (handing the boot seed to the first admin): a package
 * install's or a publish's seed apply, the dev hot-reload seeder, and the
 * marketplace install's seed. A dataset they share with the boot bundle is
 * re-reported by the next boot's replay.
 *
 * ## Not a row that sits in a queue (ADR-0142 D3)
 *
 * An assignment rule parks a seeded row in a queue by setting `queue` and
 * leaving `owner_id` empty, and a person's release puts it back in that state.
 * Such a row waits to be claimed; it does not lack an owner. So on an object
 * that carries the platform's `queue` column ({@link carriesQueueColumn}) the
 * NULL arm also requires `queue IS NULL`. Without that term the row went to the
 * admin at the first promotion, and again at every boot after a release.
 *
 * Seed data is loaded during app-plugin `start()`, which runs BEFORE any human
 * user exists (the login admin is minted later, on `kernel:ready`). So seeded
 * rows land with `owner_id = NULL` (the author left it unset — the correct,
 * mistake-proof default) or `owner_id = usr_system` (the deterministic seed
 * identity bound to `os.user`). Either way the record is owned by nobody a
 * human can log in as, so owner-keyed UX — "My" views, owner reports, owner
 * notifications — is empty out of the box.
 *
 * This helper runs right after `bootstrapPlatformAdmin` promotes the first human
 * user to platform admin, and again whenever a seed settles (`app:seeded`) on
 * every boot — the first one and every later one — and transfers ownership of
 * those orphan rows to the platform admin. Its multi-organization twin is
 * org-scoping's `claimOrgSeedOwnership`, scoped to one organization's seeded
 * rows. It walks every user-authored object that declares the canonical
 * `owner_id` column, and re-owns the rows that no human owns yet.
 *
 * ## ⚠️ It is NOT a single pass, and cannot be
 *
 * The promotion instant is not the moment the seed is done. `AppPlugin` races
 * its inline seed against `OS_INLINE_SEED_BUDGET_MS` (default 8 s) and continues
 * an over-budget bundle IN THE BACKGROUND so it does not block kernel start — so
 * for any non-trivial app the seeder is *guaranteed* to still be writing while a
 * promotion-time pass walks the registry. Registry order and seed order are
 * unrelated, so which objects a single pass misses is arbitrary, deterministic
 * per app, and permanent: nothing re-ran the claim, and the missed rows stayed
 * `owner_id IS NULL` forever — invisible to every `readScope: 'own'` grant and
 * answering 403 on every write at `modifyAllRecords: false`.
 *
 * A claim on admin promotion that races a seeder the platform itself deferred
 * cannot be correct as a single pass. `security-plugin.ts` therefore runs this
 * helper on every `app:seeded` — the published settle signal for exactly that
 * background continuation, and the only signal a LATER boot's seed replay gives
 * (an in-budget replay settles before `kernel:ready`, and a bootstrap that finds
 * an admin already in place promotes nobody, so it never reaches this helper) —
 * and every pass reports whether its own reading was final
 * ({@link reportClaimPass}).
 *
 * Mistake-proof by construction: authors write plain seed records (no
 * `owner_id`), and the platform — not the author — performs the handoff. There
 * is nothing to remember and nothing to mistype.
 *
 * Idempotent: only seeded NULL-owned rows and `usr_system`-owned rows are
 * touched, so once a real admin owns them a re-run is a no-op. `managedBy` and `sys_*` tables are
 * skipped (their ownership, if any, is platform-controlled).
 *
 * ## [#22067] The claim dispatches no automation
 *
 * Re-owning a seed row is attribution — the step that completes the seed — not
 * a user event. The seed itself is written under `SEED_WRITE_EXECUTION_CONTEXT`
 * because a seed is end-state data, so firing "on update" automation for it is
 * wrong; the claim keeps that principle for its own write. So every `reown`
 * write runs under {@link CLAIM_WRITE_CTX}: `isSystem`, plus `skipAutomations`,
 * which the engine reads in two places:
 *
 *  - the hook dispatch skips every hook bound FROM METADATA — an app's
 *    lifecycle hooks, sandboxed bodies included;
 *  - it implies `skipTriggers`, so the record-change trigger dispatches no flow
 *    — and therefore opens no approval and sends no notification on the claim's
 *    account.
 *
 * Hooks that plugins register in code carry no metadata binding and still run
 * on every claimed row: plugin-audit's writer, capability gates and
 * plugin-sharing's rule projection. The opt-out can never bypass audit or
 * sharing (#2922). ObjectQL's own `sys_stamp_audit_*` builtins are registered
 * in code too (#22070), so they also run on every claimed row; for this write
 * they stamp `updated_at` only, because the claim has no user to stamp into
 * `updated_by`.
 *
 * Measured before this on hotcrm `56d98f7e` (17.7.0, a 354-row seed): the
 * first sign-up waited ~45 s while the claim fired 1 254 app hooks, ran 8 flows,
 * opened 2 approvals and handed 8 emails to the transport.
 *
 * It reaches every caller, because they all write through this function: the
 * promotion pass inside the first sign-up and the `app:seeded` settle pass on
 * every boot, the first one and every later one.
 *

 * ## [#14530] PAGED predicate writes, never a write per row
 *
 * This used to scan each object twice at `limit: 10_000` and then issue one
 * **single-id** `update` per matched id — up to 20 000 writes for one object.
 * Every one of those is a full engine write (middleware chain, validation, hook
 * dispatch, driver round trip), and the batch existed only in this loop, where
 * nothing downstream could see it: plugin-sharing's `rule-hooks.ts` already
 * routes a write whose row set exceeds its recompute cap (1 000) into one
 * set-based revoke plus one queued `evaluateAllRulesForObject`, but that branch
 * reads ONE write's row set, and each of these writes legitimately carried a
 * single row. Batching in the caller is what lets machinery already built for
 * this shape do its job — with no change to `plugin-sharing`.
 *
 * The unit of work is now the SET, not the row: one predicate write per unowned
 * shape (`owner_id IS NULL` — since #23354 `AND id IN (seeded ids)`, one write
 * per chunk of them — then `owner_id = usr_system`), so the write count stops
 * scaling with N. The predicates stay narrow writes rather than one `OR`/`IN`
 * for the reason the old scans were two (driver portability), and they stay
 * disjoint in this order, because the NULL pass lands `adminUserId` — never
 * `usr_system`, that target is refused at the top of this function.
 *
 * ### …and a paged fallback, because one write cannot always carry the set
 *
 * A predicate write carries no `limit`, so "one write per object" is the whole
 * story right up until the object is large — and then it is refused on exactly
 * the objects that need it most. `beforeUpdate`/`afterUpdate` hooks are
 * contracted to fire PER MATCHED ROW on a predicate write (ADR-0058, bulk-write
 * addendum D6), so the engine refuses one **whole** — nothing written — above
 * {@link MAX_BULK_PER_ROW_HOOK_ROWS}; every object carries such hooks in
 * practice, since objectql's own audit-stamp builtin is registered on `'*'`.
 * Measured: 21 000 unowned rows re-owned **nothing at all**, where the
 * pre-#14530 loop re-owned 10 000 of them. This function decides `owner_id`,
 * which is a record-access field, so "the object was not claimed" is a
 * permission outcome, not an observability detail.
 *
 * So the refusal — a declared, total, nothing-written verdict whose own message
 * names pagination as the remedy — is answered by taking one page of ids off the
 * top ({@link CLAIM_PAGE_ROWS}) and trying the whole set again. Each page
 * shrinks what is left until one write can carry it, and the pass ends on a
 * whole-set write rather than on a count of pages.
 *
 * ⚠️ The order is not cosmetic. Paging unconditionally was measured 13× SLOWER
 * on the sizes every real install has: an `id IN (…)` page is evaluated by
 * `InMemoryDriver` as a linear scan of the id list PER ROW (it hands `$in` to
 * mingo, whose `$in` hashes the whole list again for each row — not the
 * reference matcher `memory-matcher.ts` this once named, which had no
 * production caller and which commit `8fec76a2b` retired), so a paged claim is
 * quadratic there, where the natural predicate is linear. 5 000 rows: 528 ms
 * whole-set versus 5 865 ms always-paged, same engine, same driver, same row
 * set. The page is therefore what the engine's refusal buys, not the default.
 *
 * [#23354] The NULL arm now pays that shape on purpose: its `id IN (seeded
 * ids)` is the selection itself, the only way to tell the seed's rows from a
 * guest's or a form's. Measured on `InMemoryDriver` through a real `ObjectQL`
 * (one object, one write, two runs each): 5 000 unowned seeded rows, the
 * first claim 2 587 / 2 650 ms against 297 / 435 ms for the old bare
 * `owner_id IS NULL`; 1 000 rows, 62 / 69 ms against 17 / 53 ms. Every later
 * pass — every warm boot, once the rows are owned — 4 / 5 ms against 2 / 3 ms,
 * because `owner_id IS NULL` fails first and the `IN` list is never consulted.
 * So the quadratic cost is paid on the pass that claims the rows, not on every
 * boot; a SQL driver hands `id IN` to the database, which this measurement does
 * not cover. A chunk is {@link CLAIM_PAGE_ROWS} ids, half the ceiling, so a
 * NULL-arm write is never refused and never pages; the fallback below still
 * serves the `usr_system` arm, which is one predicate over every such row.
 *
 * The page size is derived from that ceiling rather than chosen: half of it
 * leaves room for a driver's own bound-parameter limits and for the ceiling
 * being the engine's answer to a different question, while staying well above
 * plugin-sharing's 1 000-row recompute cap — so a page is still large enough to
 * take the trailing-batch branch rather than N per-row recomputes.
 *
 * ## [#25668] …except where a stored expression reads `owner_id`: by row
 *
 * A stored computed field — a non-formula field declaring an `expression` —
 * is computed by the engine on every write, and a predicate write stores ONE
 * value per such field for every matched row. A predicate write that moves the
 * field to different values on different rows is refused whole, nothing
 * written, and the refusal is the engine's contract, not a defect: its message
 * says "update those rows by id". The claim's patch moves only `owner_id`, so
 * that refusal reaches it exactly when a stored expression reads `owner_id`
 * (`record.owner_id`, or one hop through it, `record.owner_id.name`) and the
 * rows compute different values — every row, every boot, because the next
 * pass sent the same write. HotCRM's `crm_forecast.display_title` is the shape.
 *
 * So an object whose stored expressions read `owner_id`
 * ({@link storedExpressionReadsOwner}) is claimed ROW BY ROW: one
 * compare-and-set write per row, `{ <the arm's owner term>, id }` with
 * `multi: true`, which the engine evaluates as a predicate over that one row
 * and computes from that row. The owner term stays in the write, so a row
 * someone owned in the meantime is not taken from them. The NULL arm's rows
 * are the seeded ids it already names; the `usr_system` arm reads its ids a
 * page at a time ({@link CLAIM_PAGE_ROWS}), the bound the paged fallback reads
 * by. Every other object keeps the predicate write above: this is the cost of
 * the row-by-row write — a full engine write per row — paid only where one
 * write cannot store the result. A row whose own write is refused stays
 * unowned and is reported with the per-predicate warning, and the object's
 * other rows are still claimed.
 *
 * ## [#26825] …handed over a bounded batch at a time, yielding between batches
 *
 * On a synchronous driver (better-sqlite3, the wasm fallback) every `await` of
 * a claim write resolves as a microtask, so ONE predicate write ran its whole
 * per-row fan-out (the hooks above, an audit row per row, a file field's
 * reference hooks) as one unbroken chain, and no request was read off a socket
 * until it ended. Measured on `os serve --dev` over file-backed sqlite, a
 * 1 500-row seed whose rows each carry a seed file: the NULL arm's one write
 * took 2 641 ms, the event loop stalled 2.7 s, and a sign-in issued meanwhile
 * answered in 2–2.9 s. The write is also one engine transaction, and SQLite's
 * pool holds one connection, so no yield can land INSIDE it: the cure is a
 * smaller write. The NULL arm's chunk is therefore written
 * {@link CLAIM_HANDOVER_ROWS} ids at a time, and the claim yields one macrotask
 * after every write ({@link yieldToEventLoop}); the by-row path yields after
 * every {@link CLAIM_HANDOVER_ROWS} rows. A request now waits behind one
 * batch, never behind a seed.
 *
 * Which rows are claimed, by whom, and with which audit rows is unchanged; so
 * is a chunk every batch of which is refused (one warning, the chunk unowned).
 * The unit of failure is the batch: when only some batches of a chunk are
 * refused, the others stay claimed and one warning names the rows left
 * unowned, which the next run claims, where one refused write used to leave
 * the whole chunk unowned. The `owner_id = usr_system` arm is still one
 * predicate write (no seed writes that owner in the shapes measured); it
 * yields after it.
 */

import { analyzeRelationshipTraversals } from '@objectstack/formula';
import type { ServiceObject } from '@objectstack/spec/data';
import {
  BULK_PER_ROW_HOOK_LIMIT_ERROR_CODE,
  MAX_BULK_PER_ROW_HOOK_ROWS,
  resolveInjectedColumnProvenance,
} from '@objectstack/spec/data';
import { SystemUserId } from '@objectstack/spec/system';
import type { SeedSettlementSnapshot } from '@objectstack/spec/contracts';
import { QUEUE_FIELD } from './ownership-queue-gate.js';

interface ClaimOwnershipOptions {
  logger?: {
    info: (message: string, meta?: Record<string, any>) => void;
    warn: (message: string, meta?: Record<string, any>) => void;
  };
  /**
   * The seed pipeline's tally at the moment this pass starts, read through the
   * published `seed-settlement` contract — `undefined` when no seed pipeline is
   * registered on this kernel.
   *
   * This is what makes the pass's own report FALSIFIABLE; see
   * {@link reportClaimPass} for why a pass that cannot say this is a detector
   * that reports success for the one failure it exists to catch.
   */
  seedSettlement?: SeedSettlementSnapshot | undefined;
  /**
   * The ids of the rows this process's boot seed landed on, per object — the
   * `seed-settlement` contract's `seededRecordIds`, bound by the caller and
   * read per object as the pass walks. `undefined` when no seed host on this
   * kernel publishes them.
   *
   * It is the NULL arm's whole selection: a NULL-owner row it does not name is
   * not this pass's to re-own (ADR-0138 D1). So without it the NULL arm
   * re-owns nothing — never the old every-unowned-row predicate — and the pass
   * report says so.
   */
  seededRecordIds?: ((objectName: string) => readonly string[]) | undefined;
}

/** The context of the claim's one READ (`readPage`): system-elevated, nothing more. */
const SYSTEM_CTX = { isSystem: true };

/**
 * The context of the claim's WRITE (`reown`): system-elevated, with
 * metadata-bound automation off — see "The claim dispatches no automation"
 * above.
 *
 * `skipAutomations` alone, never a narrower flag: it is the spec's one spelling
 * of "skip metadata hooks AND record-change flows, keep code-registered hooks"
 * (`ExecutionContext`, `@objectstack/spec/kernel`), and `skipTriggers` alone
 * would leave the app's metadata hooks firing on every claimed row.
 *
 * A plain literal, like {@link SYSTEM_CTX}: `pnpm check:tenant-audit-census`
 * reads `isSystem` off it statically, and it does not see through a
 * `satisfies` wrapper — spelled that way, this write would drop from
 * "decidably elevated" to "elevation undecidable" in the census.
 *
 * It does NOT move the per-row hook ceiling, so {@link CLAIM_PAGE_ROWS} needs no
 * change: the engine counts the matched rows against the ceiling whenever ANY
 * hook covers the object, without consulting the flag — and code-registered
 * hooks still run per row under it, so the bound still means what it did.
 */
const CLAIM_WRITE_CTX = { isSystem: true, skipAutomations: true };

/**
 * Rows a single fallback page takes off the top of an over-ceiling predicate —
 * and [#23354] the seeded ids one NULL-arm write carries, for the same two
 * reasons: it stays under the ceiling, and inside a driver's parameter limit.
 *
 * Derived from the engine's per-row hook ceiling, never a free literal: that
 * ceiling is what refuses an over-sized predicate write, so the page size has to
 * move with it. Half of it is the margin — a driver's bound-parameter limit
 * applies to the `id IN (…)` list this sends, and the ceiling answers a question
 * about hook fan-out rather than about statement width. Still far above
 * plugin-sharing's 1 000-row recompute cap, so a full page is seen as a batch by
 * the trailing-batch branch instead of being recomputed row by row.
 */
const CLAIM_PAGE_ROWS = Math.floor(MAX_BULK_PER_ROW_HOOK_ROWS / 2);

/**
 * [#26825] Seeded rows one hand-over write re-owns, and rows the by-row path
 * writes between two yields: the bound on how long a request waits behind the
 * claim on a synchronous driver.
 *
 * Measured, not derived: a claimed row cost about 1.8 ms of per-row hook work
 * on `os serve --dev` over sqlite with a file field (2 641 ms for 1 500 rows),
 * so a batch is about 90 ms. Far below {@link CLAIM_PAGE_ROWS}, so a batch is
 * never refused for the per-row hook ceiling.
 */
const CLAIM_HANDOVER_ROWS = 50;

/**
 * [#26825] Yield one macrotask so the host's event loop can read pending I/O
 * between two hand-over writes.
 *
 * A module-private copy, by ruling (#26825): the same four lines live in
 * `@objectstack/metadata-protocol` (`seed-files.ts`, the seed loader's file
 * work) and `@objectstack/core` (`import-runner.ts`, the import row loop),
 * and in this plugin's multi-organization twin `claimOrgSeedOwnership`
 * (`@objectstack/organizations`). None is exported, and exporting one would
 * widen a published surface for a `setImmediate` promise.
 */
function yieldToEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/**
 * Fallback pages one predicate may take before this function gives up on it.
 *
 * Termination does not depend on this: a page that re-owns rows makes them stop
 * matching the predicate, so what is left strictly shrinks and reaches a size
 * one write can carry, and a page that re-owns none breaks out below. The belt
 * exists for the one shape that reasoning does not cover — a driver that reports
 * an affected count for rows it did not write — where the alternative is a boot
 * that never finishes. Hitting it is reported loudly, never silently.
 */
const MAX_CLAIM_PAGES = 1_000;

/**
 * Is this the engine's per-row hook budget refusal (ADR-0058 D6)?
 *
 * The code is imported from the contract that defines it rather than spelled
 * here, so a rename breaks the build instead of quietly turning the paged
 * fallback off — which would put this pass back to claiming NOTHING on exactly
 * the objects the fallback exists for. Every other failure is somebody else's
 * and is rethrown.
 */
function isPerRowHookBudgetRefusal(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === BULK_PER_ROW_HOOK_LIMIT_ERROR_CODE;
}

/**
 * The two "unowned" arms, as driver-portable predicates rather than one `OR`/`IN`.
 *
 *  - **NULL** — `owner_id IS NULL AND id IN (one chunk of the seeded ids)`, one
 *    predicate per chunk of {@link CLAIM_PAGE_ROWS} ids. NULL alone is every
 *    unowned row — a guest's, a form's, a seed's — and ADR-0138 D1 leaves the
 *    first two unowned; the seed's own report is what names the third. The
 *    chunk keeps the `IN` list inside a driver's bound-parameter limit, and a
 *    chunk can never match more rows than the per-row hook ceiling allows, so
 *    the engine never refuses it whole. Where the object carries the platform's
 *    `queue` column the arm adds `queue IS NULL`: a row that sits in a queue is
 *    waiting to be claimed, not unowned (ADR-0142 D3).
 *  - **seed identity** — `owner_id = usr_system`, unchanged: no guest door, form
 *    door or runtime writer stamps it, so it names only seed or legacy rows.
 *
 * Order is load-bearing: the NULL pass lands `adminUserId` — which cannot be
 * `usr_system` (refused at the top of {@link claimSeedOwnership}) — so the two
 * matched sets stay disjoint and their counts sum without double-counting a row.
 */
function unownedPredicates(seededIds: readonly string[], hasQueue: boolean): Record<string, unknown>[] {
  const unowned = hasQueue ? { owner_id: null, [QUEUE_FIELD]: null } : { owner_id: null };
  const predicates: Record<string, unknown>[] = [];
  for (let at = 0; at < seededIds.length; at += CLAIM_PAGE_ROWS) {
    predicates.push({ ...unowned, id: { $in: seededIds.slice(at, at + CLAIM_PAGE_ROWS) } });
  }
  predicates.push({ owner_id: SystemUserId.SYSTEM });
  return predicates;
}

function hasOwnerField(schema: ServiceObject): boolean {
  const fields: any = (schema as any)?.fields;
  if (!fields) return false;
  if (Array.isArray(fields)) {
    return fields.some((f) => f?.name === 'owner_id');
  }
  return Object.prototype.hasOwnProperty.call(fields, 'owner_id');
}

/**
 * [ADR-0142 D3] Does the object carry the platform's `queue` column with
 * storage behind it? The engine's own test for its assignment rules. A field
 * named `queue` that the author declared is a business field and answers no.
 */
function carriesQueueColumn(schema: ServiceObject): boolean {
  return resolveInjectedColumnProvenance(schema, QUEUE_FIELD) === 'injected-provisioned';
}

/**
 * The `record.<field>` names one stored expression reads — a hop counts as a
 * read of the field it goes through — or `null` when they cannot be named
 * (another dialect, or a source that does not parse).
 *
 * Read with the platform's one member reader (`analyzeRelationshipTraversals`),
 * the reader the engine's own stored-expression planning uses, so the two
 * cannot disagree about which spellings name a field.
 */
function expressionReads(expression: unknown): ReadonlySet<string> | null {
  const expr = typeof expression === 'string' ? { source: expression } : expression as { dialect?: unknown; source?: unknown };
  if (!expr || (expr.dialect !== undefined && expr.dialect !== 'cel') || typeof expr.source !== 'string') return null;
  const analysis = analyzeRelationshipTraversals(expr.source);
  return analysis ? new Set([...analysis.bareFields, ...analysis.traversals.keys()]) : null;
}

/**
 * [#25668] Does a stored computed field of this object read `owner_id` —
 * directly, one hop through it, or through another stored field that does?
 *
 * A stored field is the spec's: a non-`formula` field declaring an
 * `expression`, computed and stored on every write. Planned off a field MAP,
 * as the engine plans it; an expression whose reads cannot be named counts as
 * a reader, because claiming such an object row by row costs time, while
 * sending it the predicate write leaves every row unowned.
 */
function storedExpressionReadsOwner(schema: ServiceObject): boolean {
  const fields: any = (schema as any)?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return false;
  const stored = Object.entries(fields as Record<string, any>).filter(
    ([, def]) => def && typeof def === 'object' && def.type !== 'formula' && def.expression,
  );
  const moved = new Set(['owner_id']);
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, def] of stored) {
      if (moved.has(name)) continue;
      const reads = expressionReads(def.expression);
      if (reads !== null && ![...reads].some((read) => moved.has(read))) continue;
      moved.add(name);
      grew = true;
    }
  }
  return moved.size > 1;
}

/**
 * The affected-row count a predicate write resolved, or `undefined` when the
 * result is not one.
 *
 * `IDataDriver.updateMany` is contracted to resolve the affected row count and
 * `ObjectQL.update` passes it through for a `multi: true` write (#4639). A
 * result that is not a non-negative integer has not met that contract, so this
 * says "unknown" rather than inventing a `0` — the engine's own reader of the
 * same value (`eventMatchedCount`, which declines to publish a bulk event on
 * exactly this input) makes the same call, for the same reason: the rows very
 * likely WERE written, and reporting none of them is a false statement, not a
 * conservative one.
 */
function affectedRowCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
  return value;
}

/**
 * A predicate as a log line carries it: an `id IN (…)` list — a chunk of up to
 * {@link CLAIM_PAGE_ROWS} seeded ids — is reported by its size, never inlined.
 */
function whereForLog(where: Record<string, unknown>): Record<string, unknown> {
  const id = where.id as { $in?: unknown } | undefined;
  if (!id || !Array.isArray(id.$in)) return where;
  return { ...where, id: { $in: `${id.$in.length} id(s)` } };
}

/**
 * Ids from a `find` result.
 *
 * `ObjectQL.find` resolves a BARE array — driven against a real engine over a
 * real `SqlDriver` through this module's own paging fallback, the only path that
 * reaches here (`engine-find-bare-array.pin.test.ts`). It is driven rather than
 * read off `IDataEngine.find`'s declared `Promise<any[]>` because a declared
 * type is not proof: this repo also has a `find()` that resolves an envelope.
 * The `{ records }` limb this carried was dead.
 */
function idsFrom(rows: any): string[] {
  const list: any[] = Array.isArray(rows) ? rows : [];
  const out: string[] = [];
  for (const r of list) if (r?.id) out.push(String(r.id));
  return out;
}

/**
 * The two engine calls this pass makes on ONE object, already bound to it.
 *
 * Bound by the caller rather than reached through an `objectName` parameter, and
 * that is load-bearing beyond taste: `pnpm check:tenant-audit-census` reads
 * every engine write call site statically, and a write whose object argument is
 * a parameter is recorded `undecidable` — the census's word for "this pass no
 * longer says which table it writes". Spelling `schema.name` AT the call site
 * keeps the census's answer about this file exactly what it was before the
 * paging fallback existed, with no ledger row degraded to buy a green gate.
 */
interface ObjectWriter {
  /**
   * Re-own every row a predicate matches, under {@link CLAIM_WRITE_CTX};
   * resolves the affected-row count.
   */
  reown: (predicate: Record<string, unknown>) => Promise<unknown>;
  /** At most one page of ids the predicate still matches. */
  readPage: (predicate: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Re-own every row matching one unowned predicate.
 *
 * One write for the whole set; a page off the top and another attempt whenever
 * the engine refuses that write for its per-row hook budget. Returns the SUM of
 * the affected-row counts every write in the pass resolved — never a length this
 * function counted for itself, and never just the last write's.
 */
async function claimPredicate(
  io: ObjectWriter,
  objectName: string,
  where: Record<string, unknown>,
  logger: ClaimOwnershipOptions['logger'],
): Promise<number> {
  const { reown, readPage } = io;
  let total = 0;
  for (let page = 0; page < MAX_CLAIM_PAGES; page += 1) {
    // The whole remaining set in ONE write — the shape this card is about, and
    // the one that runs on every install small enough for it (which is all of
    // them, in practice). No read at all on this path.
    try {
      const whole = affectedRowCount(await reown(where));
      if (whole === undefined) {
        logger?.warn?.(
          `[security] claimSeedOwnership could not read an affected-row count for ${objectName} ` +
            '— the rows were re-owned but this run cannot say how many',
          { object: objectName, where: whereForLog(where), page },
        );
        return total;
      }
      return total + whole;
    } catch (e) {
      if (!isPerRowHookBudgetRefusal(e)) throw e;
    }

    // Refused whole: more rows than one write may fan per-row hooks over.
    // Take a page off the top by id and try the whole set again — the remainder
    // shrinks by a page each time until a single write can carry it.
    const ids = idsFrom(await readPage(where));
    if (ids.length === 0) {
      // The write refused for being over the ceiling and the read found nothing
      // to page: the two disagree, so stop rather than retry the same pair.
      logger?.warn?.(
        `[security] claimSeedOwnership could not page ${objectName}: the write refused as ` +
          'over-sized but the predicate matched no rows to page; those rows stay unowned',
        { object: objectName, where: whereForLog(where), page },
      );
      return total;
    }

    const affected = await reown({ id: { $in: ids } });
    const count = affectedRowCount(affected);
    if (count === undefined) {
      // "Unknown", never "none": the page very likely WAS re-owned, so this
      // neither adds a number it cannot attest nor re-reads a predicate whose
      // state it does not know. What is already counted stays counted.
      logger?.warn?.(
        `[security] claimSeedOwnership could not read an affected-row count for ${objectName} ` +
          '— the page was re-owned but this run cannot say how many, and paging stops here',
        { object: objectName, where: whereForLog(where), page, result: typeof affected },
      );
      return total;
    }
    if (count === 0) {
      // The read found rows and the write moved none of them: a write-scoping
      // middleware narrowed the set to nothing. Re-reading the same predicate
      // would return the same page forever, so stop — loudly, because "we
      // could not claim these" is not the same as "there was nothing here".
      logger?.warn?.(
        `[security] claimSeedOwnership matched ${ids.length} unowned row(s) on ${objectName} ` +
          'but re-owned none of them; those rows stay unowned',
        { object: objectName, where: whereForLog(where), page, matched: ids.length },
      );
      return total;
    }
    total += count;
  }
  logger?.warn?.(
    `[security] claimSeedOwnership stopped after ${MAX_CLAIM_PAGES} fallback page(s) on ${objectName}; ` +
      'unowned rows may remain until the claim next runs — the next seed settle (`app:seeded`, on this ' +
      'boot or a later one) or the next platform-admin promotion',
    { object: objectName, where: whereForLog(where), pages: MAX_CLAIM_PAGES },
  );
  return total;
}

/**
 * [#26825] {@link claimPredicate} over one unowned predicate, a batch of
 * {@link CLAIM_HANDOVER_ROWS} seeded ids at a time, with one macrotask yielded
 * after every write. The `owner_id = usr_system` predicate names no ids and is
 * written as before, then yields.
 *
 * Returns the sum of the batches' counts. A batch whose write is refused
 * leaves its rows unowned and the next batch is still written. If every batch
 * is refused, the first refusal is rethrown, so the caller reports the
 * predicate exactly as it did when the chunk was one write; if only some are,
 * one warning names the rows left unowned and the first refusal.
 */
async function claimPredicateInBatches(
  io: ObjectWriter,
  objectName: string,
  where: Record<string, unknown>,
  logger: ClaimOwnershipOptions['logger'],
): Promise<number> {
  const named = (where.id as { $in?: unknown } | undefined)?.$in;
  if (!Array.isArray(named)) {
    try {
      return await claimPredicate(io, objectName, where, logger);
    } finally {
      await yieldToEventLoop();
    }
  }
  let claimed = 0;
  const refused: string[] = [];
  let firstError: unknown;
  for (let at = 0; at < named.length; at += CLAIM_HANDOVER_ROWS) {
    const batch = named.slice(at, at + CLAIM_HANDOVER_ROWS).map(String);
    try {
      claimed += await claimPredicate(io, objectName, { ...where, id: { $in: batch } }, logger);
    } catch (e) {
      if (refused.length === 0) firstError = e;
      refused.push(...batch);
    } finally {
      await yieldToEventLoop();
    }
  }
  if (refused.length === 0) return claimed;
  if (refused.length === named.length) throw firstError;
  logger?.warn?.(
    `[security] claimSeedOwnership failed for ${objectName}; ${refused.length} of ${named.length} seeded row(s) ` +
      'stay unowned until the claim next runs — the next seed settle (`app:seeded`, on this boot or a later one) ' +
      'or the next platform-admin promotion',
    {
      object: objectName,
      where: whereForLog(where),
      refused: refused.length,
      ids: refused.slice(0, 20),
      error: (firstError as Error)?.message,
    },
  );
  return claimed;
}

/**
 * [#25668] Re-own the given rows of one unowned predicate one write each: the
 * predicate's own terms plus the row's id, a compare-and-set the engine
 * evaluates over that one row. Never throws for a row: a refused row stays
 * unowned and is reported once for the batch, with the first refusal's message.
 * [#26825] Yields one macrotask after every {@link CLAIM_HANDOVER_ROWS} rows and
 * after the last.
 */
async function claimRows(
  io: ObjectWriter,
  objectName: string,
  where: Record<string, unknown>,
  ids: readonly string[],
  logger: ClaimOwnershipOptions['logger'],
): Promise<{ claimed: number; countUnknown: boolean }> {
  let claimed = 0;
  let countUnknown = false;
  const refused: string[] = [];
  let firstError: string | undefined;
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i]!;
    try {
      const count = affectedRowCount(await io.reown({ ...where, id }));
      if (count === undefined) countUnknown = true;
      else claimed += count;
    } catch (e) {
      refused.push(id);
      firstError ??= (e as Error).message;
    }
    // [#26825] A request waits behind one batch of rows, never the object.
    if ((i + 1) % CLAIM_HANDOVER_ROWS === 0 || i === ids.length - 1) await yieldToEventLoop();
  }
  if (refused.length > 0) {
    logger?.warn?.(
      `[security] claimSeedOwnership failed for ${objectName}; ${refused.length} row(s) stay unowned until the ` +
        'claim next runs — the next seed settle (`app:seeded`, on this boot or a later one) or the next ' +
        'platform-admin promotion',
      { object: objectName, where: whereForLog(where), refused: refused.length, ids: refused.slice(0, 20), error: firstError },
    );
  }
  if (countUnknown) {
    logger?.warn?.(
      `[security] claimSeedOwnership could not read an affected-row count for ${objectName} ` +
        '— rows were re-owned but this run cannot say how many',
      { object: objectName, where: whereForLog(where) },
    );
  }
  return { claimed, countUnknown };
}

/**
 * [#25668] Re-own every row matching one unowned predicate ROW BY ROW — the
 * path for an object whose stored expressions read `owner_id`
 * ({@link storedExpressionReadsOwner}), where one predicate write cannot store
 * a value per row.
 *
 * The NULL arm names its rows (`id IN (seeded ids)`, one chunk), so they are
 * written without a read. The `usr_system` arm names none, so its ids are read
 * a page at a time and written, until a read finds none; a page that re-owns
 * nothing ends the pass, because re-reading would return the same rows. Returns
 * the sum of the affected-row counts the writes resolved.
 */
async function claimPredicateByRow(
  io: ObjectWriter,
  objectName: string,
  where: Record<string, unknown>,
  logger: ClaimOwnershipOptions['logger'],
): Promise<number> {
  const named = (where.id as { $in?: unknown } | undefined)?.$in;
  if (Array.isArray(named)) {
    return (await claimRows(io, objectName, where, named.map(String), logger)).claimed;
  }
  let total = 0;
  for (let page = 0; page < MAX_CLAIM_PAGES; page += 1) {
    const ids = idsFrom(await io.readPage(where));
    if (ids.length === 0) return total;
    const { claimed, countUnknown } = await claimRows(io, objectName, where, ids, logger);
    total += claimed;
    // Unknown counts cannot tell a page that moved from one that did not, and
    // a page that moved nothing would be read again: stop either way.
    if (countUnknown || claimed === 0) return total;
  }
  logger?.warn?.(
    `[security] claimSeedOwnership stopped after ${MAX_CLAIM_PAGES} page(s) on ${objectName}; ` +
      'unowned rows may remain until the claim next runs — the next seed settle (`app:seeded`, on this ' +
      'boot or a later one) or the next platform-admin promotion',
    { object: objectName, where: whereForLog(where), pages: MAX_CLAIM_PAGES },
  );
  return total;
}

/**
 * Say what this pass did AND whether its reading was FINAL — once, always.
 *
 * ## Why "claimed nothing" used to be unsayable
 *
 * This function used to report only when it had re-owned at least one row, so a
 * pass that walked every eligible object and matched nothing logged NOTHING at
 * all. That silence is the shape the ordering defect hid behind: the claim ran
 * while the platform's own seeder was still writing in the background
 * (`OS_INLINE_SEED_BUDGET_MS`), matched the rows that happened to have landed,
 * and the rows that had not yet landed were never seen by anything. Its own
 * failure paths — the per-object `claimSeedOwnership failed for …`, the paging
 * warnings, the affected-count warnings — cannot fire on that shape, because
 * from the claim's point of view there was simply nothing to match. So a boot
 * that left rows permanently ownerless and a boot with nothing to do produced
 * BYTE-IDENTICAL evidence, and the banner was clean either way.
 *
 * ## What makes the two distinguishable
 *
 * Not the count — "claimed 0 of 0" is the same number in both. The discriminator
 * is whether a seed source was still WRITING when the pass ran, which is exactly
 * what the published `seed-settlement` contract answers
 * ({@link SeedSettlementSnapshot}). It is the same distinction AGENTS.md's
 * startup-registry rule draws: reading a store that is still filling is fine,
 * but recording "there was nothing here" as a VERDICT, when the same boot can
 * still contradict it, is the defect.
 *
 * So every pass says which of three things it is:
 *
 *  - **provisional** (`inFlight > 0`) — a seed source is still writing, so this
 *    pass is a reading and not a verdict. Rows that land after it are NOT
 *    covered by it. `warn`, because at the moment the line is printed those rows
 *    are unowned and nothing else about the boot looks wrong; the re-run on
 *    `app:seeded` is still ahead at that moment.
 *  - **final** (`inFlight === 0`) — every source this boot writes has settled,
 *    so "nothing matched" really does mean "nothing to claim". `info`.
 *  - **unattested** (no snapshot) — no seed pipeline registered on this kernel,
 *    or a host too old to publish the contract. Reported as its own state rather
 *    than folded into either: a pass that cannot tell must not claim it can.
 *
 * ⚠️ `suppressed` sources deliberately never settle (multi-tenant replay,
 * `skipSeedData`) and are NOT counted as in-flight here: they write no rows
 * during this boot, so there is nothing for this pass to miss on their account.
 * Keying finality on `pending` instead would mark every multi-tenant boot
 * provisional forever — a permanent warning about behaviour that is correct by
 * design, which is how a log level gets trained away.
 *
 * The `handed N seeded record(s)` prefix is unchanged and fires on every pass
 * including `N = 0`: existing consumers match on it, and the finality clause is
 * appended rather than replacing it. The recipient reads `platform admin X`, not
 * `first admin X`: on a later boot it is the admin who already holds the grant,
 * not anyone this boot promoted.
 *
 * ## [#23354] …and whether it could name the seed's rows at all
 *
 * The NULL arm re-owns only the ids the seed reported landing on. A pass with
 * no such reading re-owns no NULL-owner row, which is "claimed 0" again — so a
 * pass that could not tell says so, appended after the finality clause, and
 * `meta.seededRows` carries how many seeded ids the walk held.
 */
function reportClaimPass(
  logger: ClaimOwnershipOptions['logger'],
  adminUserId: string,
  results: { object: string; count: number }[],
  eligibleObjects: number,
  seedSettlement: SeedSettlementSnapshot | undefined,
  seeded: { published: boolean; rows: number },
): void {
  const total = results.reduce((s, r) => s + r.count, 0);
  const head =
    `[security] handed ${total} seeded record(s) to platform admin ${adminUserId} ` +
    `(${results.length} of ${eligibleObjects} eligible object(s) had unowned rows)`;
  const meta = {
    adminUserId,
    claimed: total,
    eligibleObjects,
    breakdown: results,
    seedInFlight: seedSettlement?.inFlight,
    seedSuppressed: seedSettlement?.suppressed,
    seededRows: seeded.published ? seeded.rows : undefined,
  };
  const unnamed = seeded.published
    ? ''
    : ' No seed host on this kernel publishes the rows its seed landed on, so no NULL-owner row was ' +
      're-owned: an unowned row this pass cannot name as seeded keeps no owner (ADR-0138 D1).';

  if (seedSettlement && seedSettlement.inFlight > 0) {
    logger?.warn?.(
      `${head} — PROVISIONAL: ${seedSettlement.inFlight} seed source(s) were still writing when this ` +
        'pass ran, so rows seeded after it are NOT covered by it. The claim runs again as each of those ' +
        'sources settles (`app:seeded`) and hands those rows to the same platform admin. A count of 0 ' +
        `here is "nothing had landed yet", never "nothing to claim".${unnamed}`,
      meta,
    );
    return;
  }
  if (!seedSettlement) {
    logger?.info?.(
      `${head} — unattested: no seed-settlement probe is registered on this kernel, so this pass ` +
        `cannot say whether a seed was still writing when it ran.${unnamed}`,
      meta,
    );
    return;
  }
  logger?.info?.(
    `${head} — final: every seed source this boot writes has settled, so there was nothing left to claim.${unnamed}`,
    meta,
  );
}

/**
 * Re-own every orphan seed row (owner_id NULL or usr_system) to `adminUserId`.
 *
 * Walks `ql.registry.getAllObjects()`, filters to schemas that
 *   (a) are not `managedBy` (skip sys_/auth/platform tables),
 *   (b) are not `sys_*`-namespaced,
 *   (c) are not `external` (federated remote-table bindings — read-only, DDL
 *       forbidden, and their `owner_id` is not ours to reassign),
 *   (d) declare an `owner_id` field,
 * and re-owns the unowned rows as `isSystem`, with metadata-bound automation
 * off ({@link CLAIM_WRITE_CTX}), in one predicate write per
 * {@link unownedPredicates} entry — the seeded ids' chunks under the NULL arm,
 * then the seed identity — paging that write only when the engine refuses it
 * for its per-row hook budget, and [#25668] one write per row instead on an
 * object whose stored expressions read `owner_id`. [#26825] Either path writes
 * {@link CLAIM_HANDOVER_ROWS} rows at most between two yields to the event loop.
 * Returns a per-object summary whose `count` is the sum of every write's
 * affected-row count.
 */
export async function claimSeedOwnership(
  ql: any,
  adminUserId: string,
  options: ClaimOwnershipOptions = {},
): Promise<{ object: string; count: number }[]> {
  const logger = options.logger;
  if (!adminUserId || adminUserId === SystemUserId.SYSTEM) return [];
  if (!ql || typeof ql.update !== 'function' || typeof ql.find !== 'function') {
    return [];
  }
  const registry = (ql as any).registry;
  if (!registry || typeof registry.getAllObjects !== 'function') {
    logger?.warn?.('[security] claimSeedOwnership: registry unavailable');
    return [];
  }

  const schemas: ServiceObject[] = registry.getAllObjects();
  const results: { object: string; count: number }[] = [];
  // Objects this pass actually WALKED, after the four skips below. Reported so
  // "claimed 0" can be read against the size of what was examined — a pass over
  // zero eligible objects and a pass over forty are different facts.
  let eligibleObjects = 0;
  // [#23354] The NULL arm's selection, read per object as the walk reaches it.
  const seededRecordIds = options.seededRecordIds;
  let seededRows = 0;

  for (const schema of schemas) {
    if (!schema?.name) continue;
    if ((schema as any).managedBy) continue;
    if (schema.name.startsWith('sys_')) continue;
    // External (federated) objects bind to a remote table on another datasource
    // (ADR-0015): reads are remapped, DDL is forbidden, and writes need a double
    // opt-in. Their `owner_id` — if the remote even has the column — is not the
    // platform's to reassign, and the remote table may not be provisioned when
    // this runs at boot (e.g. a fixture that seeds later), so a scan errors with
    // "no such table". Skip them entirely.
    if ((schema as any).external) continue;
    if (!hasOwnerField(schema)) continue;
    eligibleObjects += 1;

    // Bound HERE, where `schema.name` is a literal argument at the call site —
    // see {@link ObjectWriter} for why that spelling is not incidental.
    const io: ObjectWriter = {
      reown: (predicate) => ql.update(
        schema.name,
        { owner_id: adminUserId },
        { where: predicate, multi: true, context: CLAIM_WRITE_CTX },
      ),
      readPage: (predicate) => ql.find(
        schema.name,
        { where: predicate, limit: CLAIM_PAGE_ROWS, fields: ['id'] },
        { context: SYSTEM_CTX },
      ),
    };

    const seededIds = seededRecordIds?.(schema.name) ?? [];
    seededRows += seededIds.length;
    // [#25668] One predicate write cannot store a per-row value of a stored
    // field the claim's `owner_id` moves; such an object is claimed by row.
    // [#26825] Either way the claim yields between bounded batches of rows.
    const claim = storedExpressionReadsOwner(schema) ? claimPredicateByRow : claimPredicateInBatches;

    let updated = 0;
    for (const where of unownedPredicates(seededIds, carriesQueueColumn(schema))) {
      try {
        updated += await claim(io, schema.name, where, logger);
      } catch (e) {
        // Best-effort per predicate, exactly as the per-id loop was: one
        // predicate that cannot land must not cost the object its other one,
        // nor any later object. The rows stay unowned and the next run claims
        // them, because the predicate is still true of them. That run is the
        // next `app:seeded` (this boot or a later one) or the next promotion —
        // ⚠️ NOT a bootstrap replay: on an install that
        // already has an admin both short-circuit on `already_have_admin` and
        // never reach this function.
        logger?.warn?.(
          `[security] claimSeedOwnership failed for ${schema.name}; those rows stay unowned until the ` +
            'claim next runs — the next seed settle (`app:seeded`, on this boot or a later one) or the ' +
            'next platform-admin promotion',
          { object: schema.name, where: whereForLog(where), error: (e as Error).message },
        );
      }
    }
    if (updated > 0) results.push({ object: schema.name, count: updated });
  }

  reportClaimPass(logger, adminUserId, results, eligibleObjects, options.seedSettlement, {
    published: typeof seededRecordIds === 'function',
    rows: seededRows,
  });
  return results;
}
