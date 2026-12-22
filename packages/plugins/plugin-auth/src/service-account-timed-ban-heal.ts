// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] The stored AI service accounts whose own ban carries an
 * expiry, re-judged once per deployment at boot.
 *
 * An AI service account runs only while its accountable owner's account is
 * active, and its stop lasts until it is resumed through the door that checks
 * that (`service-account-stop-guard.ts`). Every writer now refuses an expiry
 * on such an account's ban, but a row written before the rule may still hold
 * one, in force or already past. This pass reads every such row:
 *
 *  - **its ban holds**: the expiry is cleared and nothing else, so the ban
 *    lasts, with its own reason, until it is resumed;
 *  - **its ban has lapsed and its owner is not accountable**: the owner is
 *    gone, holds no membership that holds now in the account's organization,
 *    or is disabled (banned by an administrator, deactivated by the
 *    directory). It is suspended with the cause the owner's state names, as
 *    the door that disabled the owner, or the owner's leaving, suspends it
 *    today (`service-account-owner-leaves.ts`); the resume door refuses on the
 *    same two checks, in the same order (`service-account-lifecycle.ts`);
 *  - **its ban has lapsed and its owner is accountable** (a member of the
 *    account's organization whose account is active): it is left as it is,
 *    as an account whose owner is accountable may run; lifting the flag would
 *    be a resume, which only the resume door writes. The ids are logged;
 *  - **its ban has lapsed and it is retired** (no membership that holds now,
 *    so no organization to judge its owner in, and the resume door refuses
 *    it): it is left as it is and counted.
 *
 * Every write it makes is one the row guard admits from any writer (clearing
 * the expiry of a stop in force; stopping an account whose ban has lapsed),
 * so the pass needs no admission of its own. Memberships are read with the
 * resume door's own reader (`activeMemberships`, `service-account-doors.ts`),
 * so the pass judges an owner exactly as that door does.
 *
 * ## At every boot until it is recorded
 *
 * The verdict is recorded in the deployment ledger (`sys_migration`), through
 * the helpers the ADR-0093 membership backfill records its own with
 * (`membership-backfill-ledger.ts`), and a later boot reads the record and
 * does nothing. A pass that could not read every row, or whose write on some
 * row failed, records nothing, so the next boot runs it again.
 *
 * Unlike the membership backfill, the pass runs when the ledger is absent
 * from the kernel (a kernel composed without `PlatformObjectsPlugin`) or
 * cannot be read: every step is idempotent (a row it already healed carries
 * no expiry, so a later pass passes it over), so running it again costs
 * nothing, and a kernel with no ledger still has its rows judged. Only the
 * record is skipped, and the pass runs again on the next boot. It never throws
 * into boot.
 */

import { isUserBanInForce } from '@objectstack/core';
import { DATA_MIGRATION_FLAG_OBJECT } from '@objectstack/spec/system';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import {
  buildLedgerDecisionRecord,
  readLedgerDecision,
  recordLedgerDecision,
  type LedgerLogger,
} from './membership-backfill-ledger.js';
import { activeMemberships } from './service-account-doors.js';
import { AGENT_PRINCIPAL_KIND, isAgentAccountRow } from './service-account-identity.js';
import {
  SERVICE_ACCOUNT_OWNER_BANNED_CAUSE,
  SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE,
  SERVICE_ACCOUNT_OWNER_LEFT_CAUSE,
  type OwnerSuspensionCause,
} from './service-account-owner-leaves.js';
import { isDirectoryDeactivationBan } from './user-ban-write.js';

/** Ledger row id of the one-time re-judgement. */
export const SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID = 'adr-0151-service-account-timed-ban-heal';

const USER_OBJECT = 'sys_user';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
const ACCOUNT_FIELDS = ['id', 'principal_kind', 'accountable_user_id', 'banned', 'ban_reason', 'ban_expires'];
const OWNER_FIELDS = ['id', 'banned', 'ban_reason', 'ban_cause', 'ban_expires'];
const DEFAULT_PAGE_SIZE = 500;

/** The slice of the engine this pass uses. */
export interface TimedBanHealEngine {
  find(object: string, query: unknown, options?: unknown): Promise<unknown>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
}

/** What one pass did, by account id. */
export interface TimedBanHealSummary {
  /** AI service accounts read. */
  scanned: number;
  /** A ban in force whose expiry was cleared. */
  madeLasting: string[];
  /** A lapsed ban whose owner is not accountable (gone, not a member of its organization, or disabled): suspended. */
  suspended: string[];
  /** A lapsed ban whose owner is accountable: left as it is. */
  leftLapsed: string[];
  /** A lapsed ban on a retired account (no membership that holds now): left as it is. */
  retired: string[];
  /** The writes that failed, with the error each raised. */
  failed: { accountId: string; error: string }[];
}

export type TimedBanHealStatus =
  /** The pass ran over every row and its record landed. */
  | 'ran'
  /**
   * The pass ran over every row but is not recorded: the ledger is absent from
   * this kernel or could not be read, or its record did not land. The next
   * boot runs it again.
   */
  | 'ran-unrecorded'
  /** The pass did not finish (a read or a write failed): the next boot runs it again. */
  | 'incomplete'
  /** The ledger already records the pass. */
  | 'already-run'
  /** The kernel has no engine that can read and write the accounts: the pass did not run. */
  | 'engine-unavailable';

/** What the ledger said before the pass, when it could not answer. */
export type TimedBanHealLedgerReading = 'unavailable' | 'unreadable';

function rowsOf(found: unknown): Record<string, unknown>[] {
  const value = found && typeof found === 'object' && 'value' in (found as object) ? (found as { value: unknown }).value : found;
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === '';
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Why an account whose owner is not accountable is suspended, as the closed
 * code it records (`sys_user.ban_cause`, #42235; the name predates the code):
 * the suspension cause for an account whose owner is not accountable in
 * `organizationId`, the account's organization, or `undefined` when the owner
 * is: the cause the door that disabled the owner, or the owner's leaving,
 * writes today. Judged as the resume door judges it: a member of the
 * account's organization first, then an active account. An owner the
 * directory deactivated is told apart by the owner's own ban
 * (`isDirectoryDeactivationBan`: its cause, or its English reason on a row
 * written before the cause existed).
 */
export async function ownerSuspensionReason(
  engine: TimedBanHealEngine,
  ownerId: string | undefined,
  organizationId: string,
  nowMs: number,
): Promise<OwnerSuspensionCause | undefined> {
  if (!ownerId) return SERVICE_ACCOUNT_OWNER_LEFT_CAUSE;
  if ((await activeMemberships(engine, ownerId, nowMs, organizationId)).length === 0) {
    return SERVICE_ACCOUNT_OWNER_LEFT_CAUSE;
  }
  const [owner] = rowsOf(await engine.find(USER_OBJECT, {
    where: { id: ownerId },
    fields: OWNER_FIELDS,
    limit: 1,
    context: SYSTEM_CTX,
  }));
  if (!owner) return SERVICE_ACCOUNT_OWNER_LEFT_CAUSE;
  if (!isUserBanInForce(owner as never, nowMs)) return undefined;
  return isDirectoryDeactivationBan(owner)
    ? SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE
    : SERVICE_ACCOUNT_OWNER_BANNED_CAUSE;
}

/**
 * Re-judge every AI service account whose own ban carries an expiry, walking
 * the accounts in keyset pages by id. Throws when a page cannot be read; a
 * failed write is reported in the summary and the walk goes on.
 */
export async function healServiceAccountTimedBans(
  engine: TimedBanHealEngine,
  opts: { nowMs?: number; pageSize?: number } = {},
): Promise<TimedBanHealSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const pageSize = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const summary: TimedBanHealSummary = { scanned: 0, madeLasting: [], suspended: [], leftLapsed: [], retired: [], failed: [] };
  const context = await authSystemWriteContext();
  let after: string | undefined;
  for (;;) {
    const page = rowsOf(await engine.find(USER_OBJECT, {
      where: { principal_kind: AGENT_PRINCIPAL_KIND, ...(after !== undefined ? { id: { $gt: after } } : {}) },
      fields: ACCOUNT_FIELDS,
      orderBy: [{ field: 'id', order: 'asc' }],
      limit: pageSize,
      context: SYSTEM_CTX,
    }));
    for (const account of page) {
      const accountId = idOf(account.id);
      if (!accountId || !isAgentAccountRow(account)) continue;
      summary.scanned += 1;
      // The expiry is filtered here, not in the query: "no expiry" is stored as
      // null, an empty string or no value at all, which one where-clause does
      // not match on every driver, and `scanned` counts every agent row read.
      if (isEmptyValue(account.ban_expires)) continue;
      try {
        if (isUserBanInForce(account as never, nowMs)) {
          await engine.update(USER_OBJECT, { id: accountId, ban_expires: null }, { context });
          summary.madeLasting.push(accountId);
          continue;
        }
        const [membership] = await activeMemberships(engine, accountId, nowMs);
        const organizationId = idOf(membership?.organization_id);
        if (organizationId === undefined) {
          summary.retired.push(accountId);
          continue;
        }
        const cause = await ownerSuspensionReason(engine, idOf(account.accountable_user_id), organizationId, nowMs);
        if (cause === undefined) {
          summary.leftLapsed.push(accountId);
          continue;
        }
        await engine.update(
          USER_OBJECT,
          { id: accountId, banned: true, ban_reason: null, ban_cause: cause, ban_expires: null },
          { context },
        );
        summary.suspended.push(accountId);
      } catch (e) {
        summary.failed.push({ accountId, error: errorText(e) });
      }
    }
    if (page.length < pageSize) return summary;
    const last = idOf(page[page.length - 1]?.id);
    // A page that does not move the key forward would walk forever: stop and say so.
    if (last === undefined || last === after) {
      throw new Error('the sys_user page did not advance past the last id read');
    }
    after = last;
  }
}

/**
 * Run {@link healServiceAccountTimedBans} unless this deployment's ledger
 * already records it, and record it when it ran over every row with no
 * failed write. With no ledger on the kernel, or one that cannot be read, it
 * runs and skips only the record. Never throws: it runs inside a boot hook.
 */
export async function runOneTimeServiceAccountTimedBanHeal(
  engine: unknown,
  logger?: LedgerLogger,
  opts: { nowMs?: number; pageSize?: number } = {},
): Promise<{ status: TimedBanHealStatus; summary?: TimedBanHealSummary; ledger?: TimedBanHealLedgerReading }> {
  const reading = await readLedgerDecision(engine, SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID);
  if (reading === 'recorded') return { status: 'already-run' };
  const eng = engine as TimedBanHealEngine;
  if (typeof eng?.find !== 'function' || typeof eng?.update !== 'function') {
    logger?.warn(
      '[auth] the AI service account timed-ban re-judgement did NOT run: no data engine that can read and write '
        + `${USER_OBJECT} is composed on this kernel. It runs on the first boot that has one.`,
    );
    return { status: 'engine-unavailable' };
  }

  let summary: TimedBanHealSummary;
  try {
    summary = await healServiceAccountTimedBans(eng, opts);
  } catch (e) {
    reportIncomplete(logger, `the AI service accounts could not be read in full (${errorText(e)})`);
    return { status: 'incomplete', ...(reading === 'absent' ? {} : { ledger: reading }) };
  }
  reportJudged(logger, summary);
  if (summary.failed.length > 0) {
    reportIncomplete(logger, `${summary.failed.length} write(s) failed`, summary.failed);
    return { status: 'incomplete', summary, ...(reading === 'absent' ? {} : { ledger: reading }) };
  }
  if (reading === 'unavailable' || reading === 'unreadable') {
    logger?.warn(
      '[auth] the AI service account timed-ban re-judgement ran over every account, but could not be recorded: '
        + `the deployment ledger (${DATA_MIGRATION_FLAG_OBJECT}) is `
        + `${reading === 'unavailable' ? 'not available on this kernel' : 'unreadable'}. It runs again on the next `
        + 'boot, which changes nothing it already judged. Compose PlatformObjectsPlugin (it provisions the ledger) '
        + 'to run it once.',
      { ledger: reading },
    );
    return { status: 'ran-unrecorded', summary, ledger: reading };
  }
  const flag = buildLedgerDecisionRecord(
    SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID,
    {
      scanned: summary.scanned,
      madeLasting: summary.madeLasting.length,
      suspended: summary.suspended.length,
      leftLapsed: summary.leftLapsed.length,
      retired: summary.retired.length,
    },
    new Date().toISOString(),
  );
  const recorded = await recordLedgerDecision(engine, flag, 'AI service account timed-ban re-judgement', logger, {
    repeatCost: 'it is idempotent, so the repeat changes nothing',
  });
  return { status: recorded ? 'ran' : 'ran-unrecorded', summary };
}

/** One `info` line per verdict that changed or left a row, naming the accounts. */
function reportJudged(logger: LedgerLogger | undefined, summary: TimedBanHealSummary): void {
  if (summary.madeLasting.length > 0) {
    logger?.info?.(
      `[auth] ${summary.madeLasting.length} AI service account(s) stored with a timed ban in force now hold it until `
        + 'they are resumed (POST /api/v1/auth/service-account/resume): its expiry was cleared, its reason kept.',
      { accountIds: summary.madeLasting },
    );
  }
  if (summary.suspended.length > 0) {
    logger?.info?.(
      `[auth] ${summary.suspended.length} AI service account(s) stored with a timed ban that has lapsed were `
        + 'suspended: each one\'s accountable owner is not an active member of its organization. Each stays '
        + 'suspended until it is resumed (POST /api/v1/auth/service-account/resume), which requires an accountable '
        + 'owner.',
      { accountIds: summary.suspended },
    );
  }
  if (summary.leftLapsed.length > 0) {
    logger?.info?.(
      `[auth] ${summary.leftLapsed.length} AI service account(s) stored with a timed ban that has lapsed were left `
        + 'as they are: each one\'s accountable owner is a member of its organization whose account is active, so it '
        + 'runs. Lifting its ban flag is a resume (POST /api/v1/auth/service-account/resume); to stop one, suspend it '
        + '(POST /api/v1/auth/service-account/suspend).',
      { accountIds: summary.leftLapsed },
    );
  }
}

/** One `error` line: an account the pass did not reach may still hold a ban with an expiry. */
function reportIncomplete(logger: LedgerLogger | undefined, what: string, failed?: TimedBanHealSummary['failed']): void {
  const message =
    `[auth] the AI service account timed-ban re-judgement did not finish: ${what}. An AI service account stored `
      + 'with a timed ban may still carry its expiry. It runs again on the next '
      + 'boot; to stop such an account now, suspend it (POST /api/v1/auth/service-account/suspend).';
  if (logger?.error) logger.error(message, failed ? { failed } : undefined);
  else logger?.warn(message, failed ? { failed } : undefined);
}
