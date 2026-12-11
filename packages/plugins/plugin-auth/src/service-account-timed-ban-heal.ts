// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] The stored AI service accounts whose own ban carries an
 * expiry, re-judged once per deployment at boot.
 *
 * An AI service account runs only while its accountable owner's account is
 * active, and its stop lasts until it is resumed through the door that checks
 * that (`service-account-stop-guard.ts`). Every writer now refuses an expiry
 * on such an account's ban, but a row written before the rule may still hold
 * one: a timed ban that will lapse, or one that already has, and so admits
 * the account's keys again. This pass reads every such row once:
 *
 *  - **its ban holds**: the expiry is cleared and nothing else, so the ban
 *    lasts, with its own reason, until it is resumed;
 *  - **its ban has lapsed and its owner is not accountable**: the owner is
 *    gone, holds no membership that holds now in the account's organization,
 *    or is disabled (banned by an administrator, deactivated by the
 *    directory). It is suspended with the reason the owner's state names, as
 *    the door that disabled the owner, or the owner's leaving, suspends it
 *    today (`service-account-owner-leaves.ts`); the resume door refuses on the
 *    same two checks, in the same order (`service-account-lifecycle.ts`);
 *  - **its ban has lapsed and its owner is accountable** (a member of the
 *    account's organization whose account is active): it is left as it is.
 *    Its ban no longer holds, so the account runs, as an account whose owner
 *    is accountable may; lifting the flag would be a resume, which only the
 *    resume door writes. The count is logged;
 *  - **its ban has lapsed and it is retired** (no membership that holds now,
 *    so no organization to judge its owner in, and the resume door refuses
 *    it): it is left as it is and counted.
 *
 * Every write it makes is one the row guard admits from any writer (clearing
 * the expiry of a stop in force; stopping an account whose ban has lapsed),
 * so the pass needs no admission of its own.
 *
 * ## Once, and again until it finishes
 *
 * The verdict is recorded in the deployment ledger (`sys_migration`), through
 * the helpers the ADR-0093 membership backfill records its own with
 * (`membership-backfill-ledger.ts`), and a later boot reads the record and
 * does nothing. A pass that could not read every row, or whose write on some
 * row failed, records nothing, so the next boot runs it again; every step is
 * idempotent (a row it already healed carries no expiry, so a later pass
 * passes it over). It never throws into boot.
 */

import { isGrantActive, isUserBanInForce } from '@objectstack/core';
import { DATA_MIGRATION_FLAG_OBJECT } from '@objectstack/spec/system';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import {
  buildLedgerDecisionRecord,
  readLedgerDecision,
  recordLedgerDecision,
  type LedgerLogger,
} from './membership-backfill-ledger.js';
import { AGENT_PRINCIPAL_KIND, isAgentAccountRow } from './service-account-identity.js';
import {
  SERVICE_ACCOUNT_OWNER_BANNED_REASON,
  SERVICE_ACCOUNT_OWNER_DEACTIVATED_REASON,
  SERVICE_ACCOUNT_OWNER_LEFT_REASON,
} from './service-account-owner-leaves.js';
import { SCIM_DEACTIVATION_BAN_REASON } from './user-ban-write.js';

/** Ledger row id of the one-time re-judgement. */
export const SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID = 'adr-0151-service-account-timed-ban-heal';

const USER_OBJECT = 'sys_user';
const MEMBER_OBJECT = 'sys_member';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
const ACCOUNT_FIELDS = ['id', 'principal_kind', 'accountable_user_id', 'banned', 'ban_reason', 'ban_expires'];
const OWNER_FIELDS = ['id', 'banned', 'ban_reason', 'ban_expires'];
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
  /** The pass ran over every row but its record did not land: the next boot runs it again. */
  | 'ran-unrecorded'
  /** The pass did not finish (a read or a write failed): the next boot runs it again. */
  | 'incomplete'
  /** The ledger already records the pass. */
  | 'already-run'
  /** No ledger on this kernel, or it could not be read: the pass did not run. */
  | 'ledger-unavailable'
  | 'ledger-unreadable';

function rowsOf(found: unknown): Record<string, unknown>[] {
  const value = found && typeof found === 'object' && 'value' in (found as object) ? (found as { value: unknown }).value : found;
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === '';
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `userId`'s memberships that hold now (ADR-0091 validity window), in `organizationId` or in every organization. */
async function activeMemberships(
  engine: TimedBanHealEngine,
  userId: string,
  nowMs: number,
  organizationId?: string,
): Promise<Record<string, unknown>[]> {
  const rows = rowsOf(await engine.find(MEMBER_OBJECT, {
    where: { user_id: userId, ...(organizationId !== undefined ? { organization_id: organizationId } : {}) },
    context: SYSTEM_CTX,
  }));
  return rows.filter((m) => isGrantActive(m as never, nowMs));
}

/**
 * The suspension reason for an account whose owner is not accountable in
 * `organizationId`, the account's organization, or `undefined` when the owner
 * is: the reason the door that disabled the owner, or the owner's leaving,
 * writes today. Judged as the resume door judges it: a member of the
 * account's organization first, then an active account.
 */
async function ownerSuspensionReason(
  engine: TimedBanHealEngine,
  ownerId: string | undefined,
  organizationId: string,
  nowMs: number,
): Promise<string | undefined> {
  if (!ownerId) return SERVICE_ACCOUNT_OWNER_LEFT_REASON;
  if ((await activeMemberships(engine, ownerId, nowMs, organizationId)).length === 0) {
    return SERVICE_ACCOUNT_OWNER_LEFT_REASON;
  }
  const [owner] = rowsOf(await engine.find(USER_OBJECT, {
    where: { id: ownerId },
    fields: OWNER_FIELDS,
    limit: 1,
    context: SYSTEM_CTX,
  }));
  if (!owner) return SERVICE_ACCOUNT_OWNER_LEFT_REASON;
  if (!isUserBanInForce(owner as never, nowMs)) return undefined;
  return owner.ban_reason === SCIM_DEACTIVATION_BAN_REASON
    ? SERVICE_ACCOUNT_OWNER_DEACTIVATED_REASON
    : SERVICE_ACCOUNT_OWNER_BANNED_REASON;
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
        const reason = await ownerSuspensionReason(engine, idOf(account.accountable_user_id), organizationId, nowMs);
        if (reason === undefined) {
          summary.leftLapsed.push(accountId);
          continue;
        }
        await engine.update(USER_OBJECT, { id: accountId, banned: true, ban_reason: reason, ban_expires: null }, { context });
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
 * failed write. Never throws: it runs inside a boot hook.
 */
export async function runOneTimeServiceAccountTimedBanHeal(
  engine: unknown,
  logger?: LedgerLogger,
  opts: { nowMs?: number; pageSize?: number } = {},
): Promise<{ status: TimedBanHealStatus; summary?: TimedBanHealSummary }> {
  const reading = await readLedgerDecision(engine, SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID);
  if (reading === 'recorded') return { status: 'already-run' };
  if (reading === 'unavailable' || reading === 'unreadable') {
    logger?.warn(
      `[auth] the AI service account timed-ban re-judgement did NOT run: the deployment ledger `
        + `(${DATA_MIGRATION_FLAG_OBJECT}) is ${reading === 'unavailable' ? 'not available on this kernel' : 'unreadable'}. `
        + 'An AI service account stored with a timed ban keeps it, so its keys work again once it lapses. Compose '
        + 'PlatformObjectsPlugin (it provisions the ledger); the pass is tried again on the next boot.',
    );
    return { status: reading === 'unavailable' ? 'ledger-unavailable' : 'ledger-unreadable' };
  }
  const eng = engine as TimedBanHealEngine;
  if (typeof eng?.find !== 'function' || typeof eng?.update !== 'function') return { status: 'ledger-unavailable' };

  let summary: TimedBanHealSummary;
  try {
    summary = await healServiceAccountTimedBans(eng, opts);
  } catch (e) {
    reportIncomplete(logger, `the AI service accounts could not be read in full (${errorText(e)})`);
    return { status: 'incomplete' };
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
  if (summary.failed.length > 0) {
    reportIncomplete(logger, `${summary.failed.length} write(s) failed`, summary.failed);
    return { status: 'incomplete', summary };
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

/** One `error` line: an account the pass did not reach may still hold a ban that lapses. */
function reportIncomplete(logger: LedgerLogger | undefined, what: string, failed?: TimedBanHealSummary['failed']): void {
  const message =
    `[auth] the AI service account timed-ban re-judgement did not finish: ${what}. An AI service account stored `
      + 'with a timed ban may keep it, so its keys work again once it lapses while everything reads as normal. '
      + 'It runs again on the next boot; to stop such an account now, suspend it '
      + '(POST /api/v1/auth/service-account/suspend).';
  if (logger?.error) logger.error(message, failed ? { failed } : undefined);
  else logger?.warn(message, failed ? { failed } : undefined);
}
