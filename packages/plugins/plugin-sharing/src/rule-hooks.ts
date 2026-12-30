// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { storedHookRow } from '@objectstack/core';
import type { SharingRuleService } from './sharing-rule-service.js';
import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { isMatchAllCriteria, SharingCriteriaValidationError, SharingRuleObjectNotEnforcedError } from './rule-criteria.js';
import { optionLabelCriteriaRefusal, sameCriteria, type OptionLabelSchemaSource } from './rule-criteria-option-label.js';
import { WITHIN_RECORD_COMPANY_POSITION_ONLY } from './position-company-holders.js';
import { ruleReferenceRefusal, storedRuleReferences } from './rule-reference-refusal.js';
import type { SharingEngine, SharingService } from './sharing-service.js';
import { isSummaryRecomputeRefusal, validationFailure } from '@objectstack/types';
import {
  RULE_RECOMPUTE_ROW_CAP,
  RuleRegrantQueue,
  stashAffectedRows as stashAffectedRowsOnCtx,
  readAffectedRows,
  type AffectedRows,
} from './bulk-recompute.js';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import { followsRecordUnits } from './record-unit-hooks.js';
import { checkRecordGrantsAfterCommit } from './record-pass-after-commit.js';
import { ruleHooksOnOtherObjects, RuleHooksOnOtherObjects, takeRuleWrite } from './rule-hooks-other-objects.js';
import { RULE_PASSES_REMEDY } from './rule-pass-second-reading.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

export const SHARING_RULE_HOOK_PACKAGE = 'plugin-sharing:rules';

/**
 * Package id for the `sys_sharing_rule` DATA-change triggers that re-run the
 * bind (#2592). Deliberately distinct from {@link SHARING_RULE_HOOK_PACKAGE}
 * so {@link unbindAllRuleHooks} — which the rebind itself calls — can never
 * tear down the triggers that drive it.
 */
export const RULE_REBIND_TRIGGER_PACKAGE = 'plugin-sharing:rule-rebind';

/**
 * Package id for the `sys_sharing_rule` criteria guard (#3896). Separate from
 * both packages above so neither rebind can unregister it.
 */
export const RULE_CRITERIA_GUARD_PACKAGE = 'plugin-sharing:rule-criteria-guard';

/** Package id of {@link bindRuleObjectEnforcementGuard}'s hooks. */
export const RULE_OBJECT_ENFORCEMENT_GUARD_PACKAGE = 'plugin-sharing:rule-object-enforcement-guard';

/** Package id of {@link bindRuleRecipientGuard}'s hooks. */
export const RULE_RECIPIENT_GUARD_PACKAGE = 'plugin-sharing:rule-recipient-guard';
/** Package id of {@link bindRuleReferenceGuard}'s hooks. */
export const RULE_REFERENCE_GUARD_PACKAGE = 'plugin-sharing:rule-reference-guard';

/*
 * RETIRED — the `isSystem` materialisation skip, and with it the INFO line that
 * announced it (`SYSTEM_WRITE_SKIP_NOTICE`, #6783 / #4707 demand 3).
 *
 * The notice existed because the skip was silent: a fresh install could carry
 * active rules, matching records and an empty `sys_record_share`, and nothing
 * said so. Its wording named the two remedies — re-evaluate the rules, or
 * restart to backfill — and both were real. What made it obsolete is that the
 * skip it described is gone, so there is no longer a silent window to announce.
 *
 * Maintainer ruling 2026-08-31 (verbatim, untranslated — an accepted decision
 * is reversed only by a later one, AGENTS.md Prime Directive #13):
 *
 *   裁定:系统写参与逐记录共享物化 —— 删除 `plugin-sharing` 两个钩子里的
 *   `isSystem` 跳过,⛔ 不加声明式开关、不以文档代修。
 *
 * The reasoning that binds here: a sharing rule's declared semantics
 * (`status == "approved"` implies the team can see it) is a published promise,
 * and a hook that skipped the write which satisfies it made declared different
 * from enforced. `isSystem` says the platform is the OPERATOR; it never says
 * the consequence need not happen. The specimen was an approval write-back —
 * a `lockRecord: true` node mirrors the decision onto the record under a system
 * context (`plugin-approvals` `approval-service.ts` `mirrorStatusField`), which
 * is the ONLY write that can land while the record is locked — after which a
 * teammate relying on the rule could not see the record until somebody ran
 * `POST /api/v1/sharing/rules/:id/evaluate` or restarted the server.
 *
 * The boot backfill in `sharing-plugin.ts` is unaffected and still needed: it
 * covers rows written while a rule was inactive or before its hooks were bound,
 * and it is the only pass that purges a deactivated rule's grants.
 */

interface MinimalEngine {
  /** The registered objects by name. */
  getConfigs?(): Record<string, unknown> | undefined;
  registerHook(event: string, handler: (ctx: any) => any | Promise<any>, options?: {
    object?: string | string[];
    priority?: number;
    packageId?: string;
    /** What the hook's effect on record access depends on (`IObjectQLEngine.registerHook`). An engine that does not read it runs the hook after every line. */
    accessReads?: () => Promise<readonly unknown[] | undefined>;
  }): void;
  unregisterHooksByPackage(packageId: string): number;
  /**
   * How a recycle-bin restore is heard ({@link bindRuleRestoreRecompute}).
   * Optional: an engine without it leaves a restored record's grants to the
   * next edit or the boot backfill.
   */
  registerMiddleware?(fn: (opCtx: any, next: () => Promise<void>) => Promise<void>): void;
  /**
   * [#4779] Needed to resolve a predicate write's row set in the `before`
   * hook. Optional so a caller holding only the hook-registry surface still
   * type-checks; absent, every predicate write is treated as unbounded — the
   * safe direction (revoke everything, re-grant asynchronously), never the
   * silent no-op this issue was filed for.
   */
  find?(object: string, options?: any): Promise<any[]>;
  /** `ObjectQL.runAwaitedAfterOpenUnitsCommit`; absent, no unit of work is waited for. */
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
}

interface MinimalLogger {
  info?: (msg: any, ...rest: any[]) => void;
  /**
   * Non-optional because this logger is FORWARDED into `stashAffectedRowsOnCtx`
   * (bulk-recompute.ts), whose sink guarantees a `warn` channel under #9754. A
   * `warn?` here would re-open the silence one module downstream of the place it
   * was closed — the forwarding seam is exactly where a guarantee gets lost, and
   * `tsc` reported it the moment the callee's contract tightened (#10556).
   *
   * This shape declares no `error` at all, so it is not itself in the
   * optional-error-sink population; what it must not do is hand a
   * silence-permitting value to something that promises otherwise.
   */
  warn: (msg: any, ...rest: any[]) => void;
}

/**
 * The in-process executor for the asynchronous re-grant half of #4779.
 *
 * Module-scoped on purpose: `bindRuleHooks` is called again on every rule
 * rebind (`bindRuleRebindTriggers` unbinds and re-binds the whole package on
 * each `sys_sharing_rule` write), and a per-call queue would let a rebind
 * orphan re-grants that were still in flight. One queue per process keeps the
 * chain — and therefore the serialization guarantee — continuous across
 * rebinds. Exported for tests to await; production code never does.
 */
export const ruleRegrantQueue = new RuleRegrantQueue();

/**
 * The objects the rule hooks are bound on now, per engine: what
 * {@link bindRuleHooks} last bound, emptied by {@link unbindAllRuleHooks}.
 * The restore middleware reads it, and leaves the rest to the hooks on every
 * other object, so a restore re-evaluates exactly the objects an insert would.
 */
const boundRuleObjects = new WeakMap<object, ReadonlySet<string>>();

/** Are the rule hooks bound by name on `object`? */
export function hasRuleHooksByName(engine: object, object: string): boolean {
  return boundRuleObjects.get(engine)?.has(object) === true;
}

/** The engines {@link bindRuleRestoreRecompute} has registered its middleware on. */
const restoreWatchedEngines = new WeakSet<object>();

/** The engine operation a recycle-bin restore is dispatched as (`OperationContext.operation`). */
const RESTORE_OPERATION = 'restore';

/** The rows a restore wrote back, read off `RecycleBinRestoreResult.rows`; `[]` for anything else. */
function restoredRowsOf(result: unknown): Array<{ object: string; id: string }> {
  const rows = (result as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return [];
  const out: Array<{ object: string; id: string }> = [];
  for (const row of rows) {
    const object = (row as { object?: unknown } | null)?.object;
    const id = (row as { id?: unknown } | null)?.id;
    if (typeof object !== 'string' || object === '') continue;
    if ((typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id))) {
      out.push({ object, id: String(id) });
    }
  }
  return out;
}

/**
 * Re-evaluate the sharing rules of every row a recycle-bin restore writes
 * back, before the restore returns.
 *
 * A restore writes its rows back through the driver and runs no hook (a
 * restore is never a create, ADR-0148 D2), and the `data.record.restored`
 * events it publishes reach only a composed `realtime` service. The delete
 * had already taken the record's grants (`record-share-cascade.ts`), so
 * without this a restored record came back with none of the grants its rules
 * imply until somebody edited it. The restore is heard as the engine
 * operation it is dispatched as: one middleware for every object, which
 * passes every other operation straight through and, once a `restore` has
 * answered, runs each restored row on a rule-bound object through the same
 * `evaluateAllForRecord` an insert runs. A restore that refuses or fails
 * re-evaluates nothing; one that landed with a stale roll-up
 * (`ERR_SUMMARY_RECOMPUTE`, its rows written) re-evaluates them and rethrows.
 * A failed evaluation logs and never fails the restore, as a hook's does.
 *
 * [ADR-0172 D2] A row on an object that a rule may take its business unit from is
 * settled for those rules too, with a rule on the object or without, as an insert is.
 * Not by a hook pair on the restore: that would build a context for every row of
 * every restore, and a restore over two datasources has no transaction to run it in.
 *
 * A row on an object not bound by name is settled as a write of it is
 * (`rule-hooks-other-objects.ts`).
 *
 * Registered once per engine: the engine has no per-middleware unregister, so
 * the object set it acts on is read live from the last {@link bindRuleHooks}.
 */
export function bindRuleRestoreRecompute(
  engine: MinimalEngine,
  service: Pick<SharingRuleService, 'evaluateAllForRecord'> & Partial<Pick<SharingRuleService, 'recordUnitWrites'>>,
  logger?: MinimalLogger,
): boolean {
  if (typeof engine.registerMiddleware !== 'function') return false;
  if (restoreWatchedEngines.has(engine)) return true;
  const regrant = async (result: unknown): Promise<void> => {
    const bound = boundRuleObjects.get(engine);
    // [ADR-0172 D2] One restore is one call, whose records together have one bound on the wait for a lock.
    const call = { dispatch: { scope: {} } };
    const others = new Map<string, string[]>();
    for (const row of restoredRowsOf(result)) {
      if (followsRecordUnits(engine, row.object)) await service.recordUnitWrites?.follow(row.object, [row.id], call);
      if (!bound?.has(row.object)) {
        others.set(row.object, [...others.get(row.object) ?? [], row.id]);
        continue;
      }
      try {
        await service.evaluateAllForRecord(row.object, row.id, SYSTEM_CTX as any);
      } catch (err: any) {
        logger?.warn?.('[sharing-rule] restore re-evaluation failed — the restored record\'s rule grants land on its ' +
          'next edit or the next restart', { object: row.object, recordId: row.id, error: err?.message });
      }
    }
    // One question for each object of the restore, as for one write.
    for (const [object, ids] of others) await ruleHooksOnOtherObjects(engine)?.follow(object, ids, call);
  };
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    if (opCtx?.operation !== RESTORE_OPERATION) return next();
    try {
      await next();
    } catch (err) {
      if (isSummaryRecomputeRefusal(err)) await regrant(err.written);
      throw err;
    }
    await regrant(opCtx.result);
  });
  restoreWatchedEngines.add(engine);
  return true;
}

/** What a write to `objectName` does to its rule grants beside the pass over each record it wrote. */
function ruleGrantFollowUps(engine: MinimalEngine, service: SharingRuleService, objectName: string, logger?: MinimalLogger) {
  /** What a follow-up after the commit could not do: no write is left to fail, so it is said at `error`. */
  const reportFollowUpFailure = (what: string, err: any): void => reportError(
    logger,
    `[sharing-rule] a write to '${objectName}' committed, and ${what} failed, so rule grants on its records may ` +
      `not match the rules until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
    { object: objectName, error: err?.message },
  );

  /**
   * The unbounded branch: revoke now, re-grant later. Ordered so that the
   * process can die between the two and still be safe — the grants are
   * already gone, and the rules are recorded as owed a pass
   * (`rule-pass-progress.ts`), which the next start runs: a stored rule's
   * before it listens, a declared rule's grants after.
   *
   * Inside a transaction both halves run after its commit, on the committed
   * state: the revoke once more, and then the re-grant. The mark commits with
   * the first revoke, so it stands before either of them runs.
   *
   * A revoke that fails does not stop the pass: each rule's whole pass
   * withdraws what the rule no longer gives, so it is the repair too. The
   * failure is said at `error`, by the run after the commit when there is one.
   */
  const revokeThenQueueRegrant = async (ctx: any, reason: string): Promise<void> => {
    const open = awaitsCommit(engine);
    let withdrawn = true;
    try {
      await service.revokeRuleGrantsForObject(objectName);
    } catch (err: any) {
      withdrawn = false;
      if (open) {
        logger?.warn?.(
          '[sharing-rule] withdrawing the rule grants on an object failed inside a transaction — it is done again after the commit',
          { object: objectName, error: err?.message },
        );
      } else {
        reportFollowUpFailure('withdrawing its rule grants', err);
      }
    }
    if (open) {
      await repeatAfterCommit(engine, ctx, `rule-hooks:revoke:${objectName}`, [], async () => {
        let again = true;
        try {
          await service.revokeRuleGrantsForObject(objectName);
        } catch (err: any) {
          again = false;
          reportFollowUpFailure('withdrawing its rule grants again', err);
        }
        queueRegrant(reason, again);
      });
      return;
    }
    queueRegrant(reason, withdrawn);
  };

  const queueRegrant = (reason: string, withdrawn: boolean): void => {
    logger?.warn?.(
      '[sharing-rule] a bulk write touched more rows than can be recomputed inline — ' + (withdrawn
        ? 'every rule grant on this object was revoked and is being re-granted in the background; recipients may ' +
          'briefly lose access to records they still qualify for (a restart re-runs the same reconcile)'
        : 'its rule grants are being recomputed in the background, which also withdraws what the rules no longer ' +
          'give (a restart re-runs the same reconcile)'),
      { object: objectName, reason, cap: RULE_RECOMPUTE_ROW_CAP },
    );
    ruleRegrantQueue.enqueue(
      () => service.evaluateAllRulesForObject(objectName, { withdrawalFailed: !withdrawn }).then(() => undefined),
      (err: any) => {
        if (!withdrawn) {
          reportFollowUpFailure('recomputing its rule grants after they could not be withdrawn', err);
          return;
        }
        logger?.warn?.(
          '[sharing-rule] background re-grant failed — grants stay revoked until the next reconcile ' +
            '(any sharing-rule write, or a restart)',
          { object: objectName, error: err?.message },
        );
      },
    );
  };

  return { reportFollowUpFailure, revokeThenQueueRegrant };
}

/**
 * The hooks on every object that {@link bindRuleHooks} has not bound by name, which settle a
 * write as those do where the object turns out to have a rule (`rule-hooks-other-objects.ts`).
 * `rebind` binds by name again.
 */
export function ruleHooksForOtherObjects(
  engine: MinimalEngine,
  service: SharingRuleService,
  sharing: Pick<SharingService, 'sharingRuleObjectRefusal'>,
  rebind: () => Promise<void>,
  logger?: MinimalLogger,
): RuleHooksOnOtherObjects {
  return new RuleHooksOnOtherObjects({
    engine,
    rules: service,
    sharing,
    withdraw: (object, write, reason) => ruleGrantFollowUps(engine, service, object, logger).revokeThenQueueRegrant(write, reason),
    rebind,
    logger,
  });
}

/**
 * Bind the sharing-rule recompute hooks for every distinct object_name in
 * `rules`. Everything runs with SYSTEM_CTX so the evaluator can write
 * `sys_record_share` without being blocked by its own enforcement.
 *
 * Five hooks per object:
 *
 *  - `afterInsert` — recompute the inserted row (unchanged behaviour).
 *  - `beforeUpdate` / `beforeDelete` — resolve the affected row set and stash
 *    it for the `after` half (`AFFECTED_ROWS_STASH_KEY`). Must be
 *    `before`: the write is what makes those rows unfindable. Runs for system
 *    writes too, and has to: `afterUpdate` now materialises for them, and with
 *    no stash `readAffectedRows` answers `unbounded` — which would send every
 *    single-row system update down the object-wide revoke branch below.
 *    [#6966] The stash rides `HookContext.dispatch.scope`, the engine's
 *    per-write scratch — NOT the context object. A predicate write dispatches
 *    `before*` per row (#5574) and builds a fresh context for each, so the
 *    older "the engine reuses one HookContext across the pair" assumption held
 *    only for single-id writes and silently dropped every bulk write's stash.
 *  - `afterUpdate` — recompute per row when the set is bounded (which grants
 *    AND revokes, so a bulk update INTO a rule's criteria is covered as well
 *    as one out of it); otherwise revoke the object's rule grants set-based
 *    and queue the re-grant. Inside a transaction it follows up once that has
 *    committed: the bounded branch checks the grants standing on the written
 *    records (`record-pass-after-commit.ts`), the unbounded one revokes again
 *    and only then queues the re-grant (`after-commit-repeat.ts`).
 *  - `afterDelete` — revoke the deleted rows' rule grants. Nothing can
 *    re-grant them: `evaluateRule` iterates records that still exist, so a
 *    grant whose record is gone is unreachable by every reconcile path and
 *    outlives restarts (the orphan noted at the tail of #4779).
 *
 * [#5103] This package covers `source: 'rule'` rows only, and only on objects
 * that HAVE a rule — which left a manual share on a deleted record orphaned
 * forever. The general invariant ("the record is gone, so no share on it can
 * be valid") is not the rule subsystem's to enforce and now lives in
 * `record-share-cascade.ts`, bound on every sharing-capable object regardless
 * of rules. The two are deliberately independent: this one keeps working if
 * the cascade is unbound, and its unbounded-delete branch (revoke the object's
 * rule grants, re-grant asynchronously) is a rule-only trade the cascade must
 * never make on manual rows.
 *
 * [#4779] `if (!id) return` — the line these hooks used to open with — is
 * gone. It read as a cheap guard and was in fact the whole defect: predicate
 * (`multi: true`) writes never populate `input.id`, so every bulk write
 * skipped recompute entirely and left stale `sys_record_share` rows granting
 * access the rules no longer imply.
 *
 * [#13533] GRANT MATERIALISATION no longer asks whether the writer is the
 * platform. The `afterInsert` / `afterUpdate` skips on `session.isSystem` — and
 * the `before*` stash skip they depended on — are gone, so a system write
 * materialises exactly as a user write does. See the retirement note at the top
 * of this file for the ruling and the specimen. `afterDelete` still skips, on
 * its own separate grounds, spelled out at that hook.
 *
 * Caller is responsible for invoking {@link unbindAllRuleHooks} before
 * re-binding when the rule set changes.
 */
export function bindRuleHooks(
  engine: MinimalEngine,
  service: SharingRuleService,
  rules: ReadonlyArray<Pick<SharingRuleRow, 'object_name' | 'active'>>,
  logger?: MinimalLogger,
): void {
  const objects = new Set<string>();
  for (const r of rules) {
    if (r.active === false) continue;
    if (!r.object_name) continue;
    objects.add(r.object_name);
  }
  boundRuleObjects.set(engine, new Set(objects));

  for (const objectName of objects) {
    const opts = {
      object: objectName, packageId: SHARING_RULE_HOOK_PACKAGE, priority: 180,
      // [#44353] Read when the engine asks, never at the bind: a rule written by
      // another process rebinds nothing here, and its criteria decide all the same.
      accessReads: () => service.accessReadsOf(objectName),
    };

    /** Recompute one record; never throws (a hook must not fail the write). */
    const recomputeRow = async (ctx: any, id: string, owed?: Set<string>): Promise<void> => {
      await service.evaluateAllForRecord(objectName, id, SYSTEM_CTX as any, { write: ctx, ...(owed ? { owed } : {}) });
    };

    const { reportFollowUpFailure, revokeThenQueueRegrant } = ruleGrantFollowUps(engine, service, objectName, logger);

    /**
     * [#5103] Delegates to the shared stash: the record-delete cascade binds
     * its own `beforeDelete` on the same objects, and whichever of the two runs
     * first resolves the row set for both.
     *
     * [#13533] Unconditional. It used to skip system writes, on the reasoning
     * that the recompute half left seeds to the boot backfill — which was true
     * only while `afterUpdate` skipped them too. It no longer does, and an
     * `after` hook with no stash does not read as "nothing changed": it reads
     * as `unbounded` (`readAffectedRows`, deliberately), so the skip would have
     * turned every single-row system update — the approval write-back the
     * ruling is about — into an object-wide revoke plus an asynchronous
     * re-grant. Resolving is also nearly free on that shape: a write that names
     * its row short-circuits in `resolveAffectedRows` step 1 without querying.
     */
    const stashAffectedRows = async (ctx: any) => {
      await stashAffectedRowsOnCtx(engine, objectName, ctx, logger);
    };

    /** What the `after` hook should act on when no `before` hook ran. */
    const affectedFrom = (ctx: any): AffectedRows => readAffectedRows(ctx);

    /**
     * [#6966] Has this write's `after` work already been done by an earlier row
     * of the same fan-out?
     *
     * What the `after` hooks below act on is the WRITE's row set, not the row
     * they happen to be dispatched for — `affectedFrom` returns the whole
     * union, and both branches (per-row recompute, object-wide revoke) are
     * batch-scoped. A predicate write dispatches them once per matched row, so
     * running them unguarded does the batch's work N times: N identical
     * object-wide revokes on the unbounded branch, and N×N `recomputeRow` calls
     * on the bounded one — quadratic in the batch size, which for a write at
     * the cap is a million recomputes for a thousand rows.
     */
    const alreadyHandledThisWrite = (ctx: any): boolean =>
      ctx?.dispatch?.mode === 'per-row' && ctx.dispatch.index !== 0;

    engine.registerHook('afterInsert', async (ctx: any) => {
      takeRuleWrite(ctx);
      try {
        // The record as stored, whatever an app's hook answered.
        const data = storedHookRow(ctx).result ?? ctx?.input?.data ?? {};
        const id = String((data as any)?.id ?? ctx?.input?.id ?? '');
        if (!id) return;
        // No follow-up after the commit here: an insert ends nobody's access, the pass
        // confirms the grants it writes itself, and the rules are read once more after
        // the commit by the evaluation (`unit-rule-record-write.ts`).
        await recomputeRow(ctx, id);
      } catch (err: any) {
        logger?.warn?.('[sharing-rule] hook evaluation failed', { object: objectName, error: err?.message });
      }
    }, opts);

    engine.registerHook('beforeUpdate', stashAffectedRows, opts);
    engine.registerHook('beforeDelete', stashAffectedRows, opts);

    engine.registerHook('afterUpdate', async (ctx: any) => {
      takeRuleWrite(ctx);
      // [#13533] An `isSystem` update INTO a rule's criteria owes grants the
      // same way an insert does — that update IS the approval write-back — and
      // `evaluateRule` is diff-based, so one out of the criteria revokes just
      // as symmetrically. Neither direction asks who wrote the row any more.
      if (alreadyHandledThisWrite(ctx)) return;
      try {
        const affected = affectedFrom(ctx);
        if (affected.kind === 'rows') {
          const owed = awaitsCommit(engine) ? new Set<string>() : undefined;
          if (owed) {
            await repeatAfterCommit(engine, ctx, `rule-hooks:check:${objectName}`, affected.ids, async (ids) => {
              try {
                await checkRecordGrantsAfterCommit(service, objectName, ids, owed);
              } catch (err: any) {
                reportFollowUpFailure('checking the rule grants on its records', err);
              }
            });
          }
          for (const id of affected.ids) await recomputeRow(ctx, id, owed);
          return;
        }
        await revokeThenQueueRegrant(ctx, affected.reason);
      } catch (err: any) {
        logger?.warn?.('[sharing-rule] hook evaluation failed', { object: objectName, error: err?.message });
      }
    }, opts);

    engine.registerHook('afterDelete', async (ctx: any) => {
      // [#13533] The one system-write skip that SURVIVED the ruling, because
      // what it skips is a different payload. The insert/update skips dropped
      // MATERIALISATION — a grant the rule's own declared semantics promised,
      // with nothing else on the write path to deliver it. A delete skips
      // REVOCATION, and that consequence is delivered anyway: the general
      // invariant "the record is gone, so no share on it can be valid" belongs
      // to `record-share-cascade.ts`, which binds on every sharing-capable
      // object and stashes for system writes on its own account (#5103), with
      // the boot orphan sweep behind it. So this is not `isSystem` used as a
      // blanket silencer; it is one subscriber declining work another
      // subscriber owns. Removing it would double-revoke, and the rule-only
      // trade below (revoke the object's grants, re-grant asynchronously) is
      // one the cascade must never make on manual rows.
      if ((ctx?.session as any)?.isSystem) return;
      if (alreadyHandledThisWrite(ctx)) return;
      try {
        const affected = affectedFrom(ctx);
        if (affected.kind === 'rows') {
          // No follow-up after the commit: a grant on a record that is gone
          // opens nothing, and a restore re-evaluates the record.
          await service.revokeRuleGrantsForRecords(objectName, affected.ids);
          return;
        }
        // The deleted set is unknown, so which grants are orphaned is unknown
        // too. Revoke them all and let the re-grant restore those whose record
        // survived — the same trade the update path makes.
        await revokeThenQueueRegrant(ctx, affected.reason);
      } catch (err: any) {
        logger?.warn?.('[sharing-rule] hook evaluation failed', { object: objectName, error: err?.message });
      }
    }, opts);
  }
  logger?.info?.('[sharing-rule] hooks bound', { objects: Array.from(objects) });
}

/**
 * Unbind the rule-hook package and bind it again on
 * {@link SharingRuleService.listRuleHookObjects} — how the plugin binds the
 * per-record rule hooks, at boot and on every `sys_sharing_rule` rebind
 * (`SharingServicePlugin`'s private `bindRuleHooks`), so the two can never
 * derive different object sets.
 *
 * The object set is read from the rules' DECLARATIONS and rows, never from the
 * organizations a declared rule is served in right now: the binding is per
 * object and organization-agnostic, and the organization is resolved when a
 * record is evaluated. An organization created after the bind is therefore
 * served by the hooks already bound, with no rebind and no restart.
 *
 * The read runs before the unbind, so a failed read leaves the previous
 * bindings in place.
 */
export async function rebindRuleHooks(
  engine: MinimalEngine,
  service: SharingRuleService,
  logger?: MinimalLogger,
): Promise<void> {
  const objects = await service.listRuleHookObjects();
  unbindAllRuleHooks(engine);
  bindRuleHooks(engine, service, objects.map((object_name) => ({ object_name, active: true })), logger);
}

export function unbindAllRuleHooks(engine: MinimalEngine): number {
  boundRuleObjects.delete(engine);
  return engine.unregisterHooksByPackage(SHARING_RULE_HOOK_PACKAGE);
}

/**
 * [#3896] Reject `sys_sharing_rule` writes whose criteria would share every
 * record of the target object.
 *
 * `SharingRuleService.defineRule` gates the programmatic + REST
 * (`POST {basePath}/sharing/rules`) entries, but authoring a rule in Setup is
 * a plain data INSERT on this table — it never reaches that method. Without
 * this hook the UI path keeps producing rules the evaluator now refuses to
 * act on: safe, but silently inert, which is its own authoring trap
 * (ADR-0078). Failing the write instead tells the admin the criteria is
 * missing while they are still looking at the form.
 *
 * LAYERING since ADR-0113: the field now declares `required: true` (write
 * contract), so the record validator already rejects a missing/null criteria
 * on insert and an explicit null-out on update — with the same non-regression
 * update semantics this hook pioneered (only a patch that SUPPLIES
 * `criteria_json` is checked; a legacy null row can still be `active: false`d).
 * This hook remains for what `required` cannot express: the NON-null
 * match-all shapes — `'{}'`, an all-vacuous `$and`/`$or`, unparsable JSON, a
 * bare scalar — where `isMatchAllCriteria` is the judge and the rejection
 * names the offending shape instead of saying "required". Defense in depth on
 * the null cases costs one property check and keeps this guard's better
 * message on paths where hooks fire before validation.
 *
 * [#39434] The same guard refuses a criteria that compares a choice field with
 * one of its option LABELS where the records hold the value
 * ({@link optionLabelCriteriaRefusal}, `defineRule`'s own sentence):
 * `VALIDATION_FAILED` under `criteria_json`. Judged on an insert, and on an
 * update only when the supplied criteria differs from the stored one, so a
 * rule saved with a label can still be switched off. Like the match-all check
 * above it, and unlike the object and recipient guards, it judges system
 * writes too: what it refuses depends on the criteria alone, never on who
 * writes it, and `defineRule` makes the same check for every caller.
 */
export function bindRuleCriteriaGuard(
  engine: MinimalEngine & OptionLabelSchemaSource,
  logger?: MinimalLogger,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(RULE_CRITERIA_GUARD_PACKAGE);
  }
  const guard = (insert: boolean) => (ctx: any) => {
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const supplied = Object.prototype.hasOwnProperty.call(data, 'criteria_json');
    if (!insert && !supplied) return;
    if (isMatchAllCriteria(data.criteria_json)) throw new SharingCriteriaValidationError();
    const previous = !insert && ctx?.previous && typeof ctx.previous === 'object'
      ? ctx.previous as Record<string, unknown>
      : undefined;
    if (previous && sameCriteria(previous.criteria_json, data.criteria_json)) return;
    const object = data.object_name !== undefined ? data.object_name : previous?.object_name;
    const refusal = optionLabelCriteriaRefusal(engine, object, data.criteria_json);
    if (refusal) {
      throw validationFailure(refusal, [{ field: 'criteria_json', code: 'invalid_option', message: refusal }]);
    }
  };
  const opts = { object: 'sys_sharing_rule', packageId: RULE_CRITERIA_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), opts);
  logger?.info?.('[sharing-rule] criteria guard bound on sys_sharing_rule (ADR-0049)');
}

/**
 * [#30621] Refuse a `sys_sharing_rule` write whose object is not under
 * record-sharing enforcement.
 *
 * Before, such a rule saved (`201`) and its reconcile then met the ADR-0111 D7
 * inert-grant guard and wrote no `sys_record_share`: the rule sat in Setup
 * looking active and never applied. The verdict here is the reconcile's own
 * ({@link SharingService.sharingRuleObjectRefusal}), so the two cannot disagree.
 *
 * An insert is checked. An update is checked only when it MOVES the rule onto
 * another object (`object_name` supplied and different from the pre-image),
 * so an administrator can still switch off a rule saved before this guard.
 * System writes pass, as with the declared-name guard: `defineRule` makes the
 * same check itself for its non-system callers, and the remaining system
 * writers are the platform's own machinery.
 *
 * [ADR-0170 D3] `rules` adds the refusal of a rule for a business unit on an object
 * whose storage cannot match a person to one, its pass's own verdict again. It is
 * judged on the object and the kind of recipient the write leaves, and only when
 * the write changes one of the two. A rule that takes its unit from the record is
 * left to {@link bindRuleReferenceGuard}, whose verdict on it is whole (ADR-0172 D5).
 */
export function bindRuleObjectEnforcementGuard(
  engine: MinimalEngine,
  sharing: Pick<SharingService, 'sharingRuleObjectRefusal'>,
  rules?: Pick<SharingRuleService, 'unitRuleRefusal'>,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(RULE_OBJECT_ENFORCEMENT_GUARD_PACKAGE);
  }
  const guard = (insert: boolean) => (ctx: any) => {
    if ((ctx?.session as any)?.isSystem) return;
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const previous = !insert && ctx?.previous && typeof ctx.previous === 'object'
      ? ctx.previous as Record<string, unknown>
      : undefined;
    const object = data.object_name;
    if (typeof object === 'string' && object.length > 0 && previous?.object_name !== object) {
      const refusal = sharing.sharingRuleObjectRefusal(object);
      if (refusal) throw new SharingRuleObjectNotEnforcedError(object, refusal);
    }
    const left = {
      object_name: String(object ?? previous?.object_name ?? ''),
      recipient_type: data.recipient_type ?? previous?.recipient_type,
      recipient_expand_as: data.recipient_expand_as === undefined ? previous?.recipient_expand_as as string | undefined : data.recipient_expand_as,
    };
    if (left.recipient_expand_as) return;
    if (left.object_name === '' || (previous?.object_name === left.object_name && previous.recipient_type === left.recipient_type
      && (previous.recipient_expand_as || null) === (left.recipient_expand_as || null))) return;
    const refusal = rules?.unitRuleRefusal(left);
    if (refusal) throw new SharingRuleObjectNotEnforcedError(left.object_name, refusal);
  };
  const opts = { object: 'sys_sharing_rule', packageId: RULE_OBJECT_ENFORCEMENT_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), opts);
}

/**
 * [#38254] Refuse a `sys_sharing_rule` write whose `user` recipient names no
 * user the rule could share with.
 *
 * `SharingRuleService.defineRule` refuses such a recipient (#33912), but the
 * Setup sharing-rule form writes through the `/data` door, a plain write on
 * this table that never reaches that method. Before this guard that door
 * stored the rule: it granted no one access, and the author was told it
 * saved. The verdict and the sentence are `defineRule`'s own
 * ({@link SharingService.userRecipientRefusal}, subject `rule`), so the two
 * doors cannot disagree, and the refusal is `VALIDATION_FAILED` (400) under
 * `recipient_id`.
 *
 * Judged in the organization the write leaves the rule in: the
 * `organization_id` the write supplies (on an update, a re-point the tenant
 * wall admitted), else the stored row's, else the caller's active
 * organization (the one the engine stamps on a new row; the Setup form
 * posts none). An id that names no
 * user and a user of another organization are answered alike, so the door
 * is no oracle for who exists in another tenant. With no organization under
 * a wall the verdict stands aside, as it does for `defineRule`: the engine
 * refuses that insert for every recipient alike.
 *
 * An insert with a `user` recipient is judged. An update is judged when it
 * leaves a `user` recipient that differs from the pre-image (type or id), or
 * when it moves the rule to another organization (#39387): the verdict is
 * per organization, so a user who resolves where the rule stood may not
 * resolve where it goes, whether the write re-sends that user (the full form)
 * or names no recipient at all (an `organization_id`-only update). Any other
 * update is not judged, so a rule whose user has since left can still be
 * switched off or edited otherwise. An `organization_id` that is null or empty
 * is not a move: behind a wall the verdict stands aside with no organization,
 * and with no wall the organization does not enter it. System writes pass, as
 * with the object guard: `defineRule`
 * judges its own non-system callers, and the remaining system writers are
 * the platform's own machinery.
 */
export function bindRuleRecipientGuard(
  engine: MinimalEngine,
  sharing: Pick<SharingService, 'userRecipientRefusal'>,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(RULE_RECIPIENT_GUARD_PACKAGE);
  }
  const present = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
  const guard = (insert: boolean) => async (ctx: any) => {
    if ((ctx?.session as any)?.isSystem) return;
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const previous = !insert && ctx?.previous && typeof ctx.previous === 'object'
      ? ctx.previous as Record<string, unknown>
      : undefined;
    // A key present with the value `undefined` leaves the column alone (the tenant wall reads it the same way), so
    // it is not a supplied value: the stored one stands and is the one judged.
    const has = (key: string) => Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined;
    // [#39387] A move to another organization is judged even when the recipient is not re-sent or is re-sent as
    // stored: the verdict is per organization (see the jsdoc above).
    const movedOrganization = !insert && present(data.organization_id) !== null
      && present(data.organization_id) !== present(previous?.organization_id);
    if (!insert && !movedOrganization && !has('recipient_type') && !has('recipient_id')) return;
    const recipientType = has('recipient_type') ? data.recipient_type : previous?.recipient_type;
    if (recipientType !== 'user') return;
    const recipientId = present(has('recipient_id') ? data.recipient_id : previous?.recipient_id);
    // A missing id is the record validator's to answer (`required`), not this guard's.
    if (!recipientId) return;
    if (!movedOrganization && previous && previous.recipient_type === 'user' && previous.recipient_id === recipientId) return;
    const organizationId = present(data.organization_id)
      ?? present(previous?.organization_id)
      ?? present(ctx?.session?.organizationId);
    const refusal = await sharing.userRecipientRefusal(recipientId, organizationId, 'rule');
    if (refusal) {
      throw validationFailure(refusal, [{ field: 'recipient_id', code: 'invalid_value', message: refusal }]);
    }
  };
  const opts = { object: 'sys_sharing_rule', packageId: RULE_RECIPIENT_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), opts);
}

/**
 * [#42847] Refuse a `sys_sharing_rule` write that names an object, a recipient
 * or a criteria field the deployment does not have.
 *
 * The verdict and the sentence are `defineRule`'s own
 * ({@link ruleReferenceRefusal}, whose module doc states what counts as known
 * and which references an update is judged on); a `user` recipient stays
 * {@link bindRuleRecipientGuard}'s. The refusal is `VALIDATION_FAILED` (400)
 * under the column it is about.
 *
 * [ADR-0117 D6] The same for "only within the record's company" beside any
 * recipient but a position. A write that turns the rule to another kind of
 * recipient and says nothing about the option turns it off with it.
 *
 * Judged on the row the write leaves: a column the write does not send, or
 * sends as `undefined`, keeps its stored value, and the organization is the
 * write's, else the stored row's, else the caller's active one, as the
 * recipient guard reads it. As there, only an organization the write supplies
 * moves the rule to another one. System writes pass, as with the object and
 * recipient guards.
 */
export function bindRuleReferenceGuard(
  engine: MinimalEngine & SharingEngine,
  sharing: Pick<SharingService, 'organizationScopeRequired'>,
  rules: Pick<SharingRuleService, 'recordUnitRuleRefusal'>,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(RULE_REFERENCE_GUARD_PACKAGE);
  }
  const guard = (insert: boolean) => async (ctx: any) => {
    if ((ctx?.session as any)?.isSystem) return;
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const previous = !insert && ctx?.previous && typeof ctx.previous === 'object'
      ? ctx.previous as Record<string, unknown>
      : undefined;
    const sent = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
    const present = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
    const leaves = { ...previous, ...sent };
    const turnedOn = (value: unknown) => value === true || value === 1 || value === 'true';
    if (turnedOn(leaves.within_record_company) && leaves.recipient_type !== 'position') {
      if (turnedOn(sent.within_record_company)) {
        const message = `Sharing rule refused: ${WITHIN_RECORD_COMPANY_POSITION_ONLY}`;
        throw validationFailure(message, [{ field: 'within_record_company', code: 'invalid_value', message }]);
      }
      data.within_record_company = false;
    }
    const supplied = present(sent.organization_id);
    const organizationId = supplied ?? present(previous?.organization_id) ?? present(ctx?.session?.organizationId);
    const refusal = await ruleReferenceRefusal(
      { engine, walled: sharing.organizationScopeRequired(), recordUnitRefusal: (rule) => rules.recordUnitRuleRefusal(rule) },
      { ...storedRuleReferences({ ...previous, ...sent }), organizationId },
      // Only an organization the write supplies moves the rule: one read off the caller, for a stored row that
      // carries none, is where the rule is judged and not a change.
      previous && { ...storedRuleReferences(previous), ...(supplied === null ? { organizationId } : {}) },
    );
    if (refusal) {
      throw validationFailure(refusal.message, [{ field: refusal.field, code: 'invalid_value', message: refusal.message }]);
    }
  };
  const opts = { object: 'sys_sharing_rule', packageId: RULE_REFERENCE_GUARD_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', guard(true), opts);
  engine.registerHook('beforeUpdate', guard(false), opts);
}
