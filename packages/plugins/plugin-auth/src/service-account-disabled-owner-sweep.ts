// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] The running AI service accounts whose accountable owner is not
 * accountable, suspended once per deployment at boot.
 *
 * An AI service account runs only while its accountable owner's account is
 * active. The doors that disable a person suspend the accounts that person is
 * accountable for as they disable them: a directory deactivation or delete
 * (`AuthManager#reconcileScimUserLifecycle`), an administrator's ban
 * (`admin-ban-endpoints.ts`), the owner's leaving the account's organization
 * (`service-account-owner-leaves.ts`). Once per deployment, at boot, the
 * same rule is applied to every AI service account as it is stored, so it
 * holds for an owner disabled before those doors suspended anything. This
 * pass reads every AI service account once:
 *
 *  - **its ban holds** (an account already suspended or stopped): left as it
 *    is, with its own reason;
 *  - **it runs and it is retired** (no membership that holds now, so no
 *    organization to judge its owner in, and the resume door refuses it):
 *    left as it is and counted;
 *  - **it runs and its owner is accountable** (a member of the account's
 *    organization whose account is active): left as it is;
 *  - **it runs and its owner is not accountable** (gone, no membership that
 *    holds now in the account's organization, or disabled by an administrator
 *    or the directory): suspended, with the cause the owner's state names
 *    (`sys_user.ban_cause`, no reason), judged by the one function the
 *    timed-ban re-judgement judges an owner with (`ownerSuspensionReason`,
 *    `service-account-timed-ban-heal.ts`), the
 *    resume door's two checks in the same order. Each suspended account is
 *    named in one `warn` line; an administrator names a new owner
 *    (`set-owner`) and resumes it through the existing resume door.
 *
 * OAuth applications and SCIM credentials of a person disabled before the
 * release are NOT swept: revoking a SCIM credential pauses provisioning
 * through its connection. The release's upgrade note says how an
 * administrator reviews them.
 *
 * It is a sibling of the timed-ban re-judgement, not a change to that pass's
 * scope: that pass judges the accounts that hold a timed ban of their own;
 * this one judges the accounts that run. Both run at boot, that one first.
 *
 * ## Once, recorded
 *
 * The verdict is recorded in the deployment ledger (`sys_migration`), through
 * the helpers the ADR-0093 membership backfill records its own with
 * (`membership-backfill-ledger.ts`), and a later boot reads the record and
 * does nothing: after it, only the doors suspend. A pass that could not read
 * every row, or whose write on some row failed, records nothing, so the next
 * boot runs it again. With no ledger on the kernel, or one that cannot be
 * read, it runs and skips only the record: an account it suspended is no
 * longer running, so a repeat passes it over. It never throws into boot.
 *
 * Every write it makes stops an account that runs, which the row guard admits
 * from any writer (`service-account-stop-guard.ts`), so the pass needs no
 * admission of its own.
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
import type { OwnerSuspensionCause } from './service-account-owner-leaves.js';
import { ownerSuspensionReason, type TimedBanHealEngine } from './service-account-timed-ban-heal.js';

/** Ledger row id of the one-time sweep. */
export const SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID = 'adr-0151-service-account-disabled-owner-sweep';

const USER_OBJECT = 'sys_user';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
const ACCOUNT_FIELDS = ['id', 'principal_kind', 'accountable_user_id', 'banned', 'ban_reason', 'ban_expires'];
const DEFAULT_PAGE_SIZE = 500;

/** What one sweep did, by account id. */
export interface DisabledOwnerSweepSummary {
  /** AI service accounts read. */
  scanned: number;
  /** A running account whose owner is not accountable: suspended, with the cause its owner's state names. */
  suspended: { accountId: string; cause: OwnerSuspensionCause }[];
  /** A running account whose owner is accountable: left as it is. */
  leftRunning: number;
  /** A running account with no membership that holds now: left as it is. */
  retired: string[];
  /** An account whose ban holds: left as it is. */
  alreadyStopped: number;
  /** The writes that failed, with the error each raised. */
  failed: { accountId: string; error: string }[];
}

export type DisabledOwnerSweepStatus =
  /** The sweep ran over every row and its record landed. */
  | 'ran'
  /** The sweep ran over every row but is not recorded (no ledger, unreadable, or the record failed): it runs again. */
  | 'ran-unrecorded'
  /** The sweep did not finish (a read or a write failed): the next boot runs it again. */
  | 'incomplete'
  /** The ledger already records the sweep. */
  | 'already-run'
  /** The kernel has no engine that can read and write the accounts: the sweep did not run. */
  | 'engine-unavailable';

function rowsOf(found: unknown): Record<string, unknown>[] {
  const value = found && typeof found === 'object' && 'value' in (found as object) ? (found as { value: unknown }).value : found;
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Suspend every running AI service account whose accountable owner is not
 * accountable in its organization, walking the accounts in keyset pages by
 * id. Throws when a page cannot be read; a failed write is reported in the
 * summary and the walk goes on.
 */
export async function sweepServiceAccountsOfDisabledOwners(
  engine: TimedBanHealEngine,
  opts: { nowMs?: number; pageSize?: number } = {},
): Promise<DisabledOwnerSweepSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const pageSize = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const summary: DisabledOwnerSweepSummary = { scanned: 0, suspended: [], leftRunning: 0, retired: [], alreadyStopped: 0, failed: [] };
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
      // Judged by whether the ban holds, not by its flag: a timed ban that has
      // lapsed stops nothing, so that account runs.
      if (isUserBanInForce(account as never, nowMs)) {
        summary.alreadyStopped += 1;
        continue;
      }
      try {
        const [membership] = await activeMemberships(engine, accountId, nowMs);
        const organizationId = idOf(membership?.organization_id);
        if (organizationId === undefined) {
          summary.retired.push(accountId);
          continue;
        }
        const cause = await ownerSuspensionReason(engine, idOf(account.accountable_user_id), organizationId, nowMs);
        if (cause === undefined) {
          summary.leftRunning += 1;
          continue;
        }
        await engine.update(
          USER_OBJECT,
          { id: accountId, banned: true, ban_reason: null, ban_cause: cause, ban_expires: null },
          { context },
        );
        summary.suspended.push({ accountId, cause });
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
 * Run {@link sweepServiceAccountsOfDisabledOwners} unless this deployment's
 * ledger already records it, and record it when it ran over every row with no
 * failed write. With no ledger on the kernel, or one that cannot be read, it
 * runs and skips only the record. Never throws: it runs inside a boot hook.
 */
export async function runOneTimeDisabledOwnerSweep(
  engine: unknown,
  logger?: LedgerLogger,
  opts: { nowMs?: number; pageSize?: number } = {},
): Promise<{ status: DisabledOwnerSweepStatus; summary?: DisabledOwnerSweepSummary }> {
  const reading = await readLedgerDecision(engine, SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID);
  if (reading === 'recorded') return { status: 'already-run' };
  const eng = engine as TimedBanHealEngine;
  if (typeof eng?.find !== 'function' || typeof eng?.update !== 'function') {
    logger?.warn(
      '[auth] the one-time suspension of AI service accounts whose owner is disabled did NOT run: no data engine '
        + `that can read and write ${USER_OBJECT} is composed on this kernel. It runs on the first boot that has one.`,
    );
    return { status: 'engine-unavailable' };
  }

  let summary: DisabledOwnerSweepSummary;
  try {
    summary = await sweepServiceAccountsOfDisabledOwners(eng, opts);
  } catch (e) {
    reportIncomplete(logger, `the AI service accounts could not be read in full (${errorText(e)})`);
    return { status: 'incomplete' };
  }
  reportSuspended(logger, summary);
  if (summary.failed.length > 0) {
    reportIncomplete(logger, `${summary.failed.length} write(s) failed`, summary.failed);
    return { status: 'incomplete', summary };
  }
  if (reading === 'unavailable' || reading === 'unreadable') {
    logger?.warn(
      '[auth] the one-time suspension of AI service accounts whose owner is disabled ran over every account, but '
        + `could not be recorded: the deployment ledger (${DATA_MIGRATION_FLAG_OBJECT}) is `
        + `${reading === 'unavailable' ? 'not available on this kernel' : 'unreadable'}. It runs again on the next `
        + 'boot, which passes over every account it suspended. Compose PlatformObjectsPlugin (it provisions the '
        + 'ledger) to run it once.',
      { ledger: reading },
    );
    return { status: 'ran-unrecorded', summary };
  }
  const flag = buildLedgerDecisionRecord(
    SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID,
    {
      scanned: summary.scanned,
      suspended: summary.suspended.length,
      leftRunning: summary.leftRunning,
      retired: summary.retired.length,
      alreadyStopped: summary.alreadyStopped,
    },
    new Date().toISOString(),
  );
  const recorded = await recordLedgerDecision(engine, flag, 'AI service account disabled-owner suspension', logger, {
    repeatCost: 'it passes over every account it already suspended',
  });
  return { status: recorded ? 'ran' : 'ran-unrecorded', summary };
}

/**
 * One `warn` line naming every account the sweep suspended, with its cause:
 * an integration that used one stops at this boot, and its operator needs the
 * list and the way back.
 */
function reportSuspended(logger: LedgerLogger | undefined, summary: DisabledOwnerSweepSummary): void {
  if (summary.suspended.length === 0) return;
  logger?.warn(
    `[auth] ${summary.suspended.length} AI service account(s) were suspended at this boot: each one's accountable `
      + 'owner had already left its organization or been disabled (banned by an administrator, deactivated by the '
      + 'directory) before this release suspended such accounts as the owner was disabled. Each stays suspended '
      + 'until an administrator names an active member as its owner (POST /api/v1/auth/service-account/set-owner) '
      + 'and resumes it (POST /api/v1/auth/service-account/resume). This runs once per deployment.',
    { accounts: summary.suspended },
  );
}

/** One `error` line: an account the sweep did not reach may still run with nobody accountable. */
function reportIncomplete(logger: LedgerLogger | undefined, what: string, failed?: DisabledOwnerSweepSummary['failed']): void {
  const message =
    `[auth] the one-time suspension of AI service accounts whose owner is disabled did not finish: ${what}. Such `
      + 'an account may still run with nobody accountable for it. It runs again on the next boot; to stop one now, '
      + 'suspend it (POST /api/v1/auth/service-account/suspend).';
  if (logger?.error) logger.error(message, failed ? { failed } : undefined);
  else logger?.warn(message, failed ? { failed } : undefined);
}
