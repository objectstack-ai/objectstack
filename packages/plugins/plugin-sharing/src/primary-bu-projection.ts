// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * sys_user.primary_business_unit_id projection (ADR-0057 addendum D12).
 *
 * `sys_business_unit_member` is the effective-dated, matrix-friendly source of
 * truth for "which business units a user belongs to". But a lookup field can
 * only filter on the *target object's own columns* (`lookupFilters` /
 * `dependsOn`), and ObjectQL cannot traverse the membership junction inside a
 * single filter. So "pick people by business unit" — the Dataverse *filtered
 * lookup* / ServiceNow *reference qualifier* interaction — is not expressible
 * against `sys_user` unless the user row carries its BU directly.
 *
 * This module maintains a denormalised `sys_user.primary_business_unit_id`
 * (the member row flagged `is_primary`) so a plain `where:
 * { primary_business_unit_id: X }` works with **zero** query-engine change.
 * It is a *projection*, not a second source of truth: `sys_business_unit_member`
 * still owns matrix / effective-dated membership.
 *
 * A membership counts within its dates (`isUnitMembershipActive`,
 * `@objectstack/core`), here as for every reader of the table: one that ended
 * or has not begun is not the primary unit, and a person with no other primary
 * membership has none (`null`), as if the row were deleted. A date that passes
 * with no write is followed by `passed-date-recompute.ts`, through
 * {@link reprojectPrimaryBu}.
 *
 * Home: plugin-sharing — always loaded, owns the BU graph domain
 * (`BusinessUnitGraphService`), and already binds engine hooks on
 * `kernel:ready`. NOT plugin-org-scoping (that is multi-tenant-only; BU
 * membership is usable single-tenant too).
 */

import { isUnitMembershipActive, storedHookRow, UNIT_MEMBERSHIP_DATE_COLUMNS } from '@objectstack/core';
import { isObjectAbsentError, keysetWalk } from '@objectstack/types';
import { bindBusinessUnitMemberWriteRules } from './business-unit-member-write-rules.js';
import type { OptionalSharingLogger } from './logger-shapes.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

export const PRIMARY_BU_HOOK_PACKAGE = 'plugin-sharing:primary-bu';

/** Shared-hookContext key: beforeDelete stashes the doomed row's user_id here
 * because afterDelete exposes neither `previous` nor the (now-gone) row. */
const STASH_KEY = '__primaryBuUserId';

interface MinimalEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  find(object: string, query?: any, options?: any): Promise<any[]>;
  update(object: string, data: any, options?: any): Promise<any>;
  getSchema?(object: string): any;
}

/**
 * Rows of one person's `is_primary` memberships read at once. Several are
 * possible (the flag is not unique, and a person who moved keeps the ended
 * row), a page of them is not.
 */
const PERSON_PRIMARY_ROWS = 1000;

/**
 * The unit of the person's `is_primary` membership that is within its dates now,
 * the one with the lowest id when several are, or `null` when they have none.
 */
async function primaryUnitOf(engine: Pick<MinimalEngine, 'find'>, userId: string): Promise<string | null> {
  const rows = await engine.find('sys_business_unit_member', {
    where: { user_id: userId, is_primary: true },
    fields: ['business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
    orderBy: [{ field: 'id', order: 'asc' }],
    limit: PERSON_PRIMARY_ROWS,
    context: SYSTEM_CTX,
  });
  const nowMs = Date.now();
  return (rows ?? []).find((row) => isUnitMembershipActive(row, nowMs))?.business_unit_id ?? null;
}

/**
 * Bring one person's `primary_business_unit_id` in step with their memberships,
 * writing only when it differs: the pass over the people whose membership dates
 * passed (`passed-date-recompute.ts`). Unlike the hooks' recompute, a read or
 * write that fails throws, so that pass keeps the person for its next run.
 */
export async function reprojectPrimaryBu(engine: Pick<MinimalEngine, 'find' | 'update'>, userId: string): Promise<boolean> {
  const buId = await primaryUnitOf(engine, userId);
  const users = await engine.find('sys_user', {
    where: { id: userId }, fields: ['id', 'primary_business_unit_id'], limit: 1, context: SYSTEM_CTX,
  });
  const user = users?.[0];
  if (!user || (user.primary_business_unit_id || null) === buId) return false;
  await engine.update('sys_user', { id: userId, primary_business_unit_id: buId }, { context: SYSTEM_CTX });
  return true;
}

/** Recompute one user's primary_business_unit_id from their `is_primary` member
 * row within its dates (null when they have none). Idempotent. Rows stored
 * before the write rules (`business-unit-member-write-rules.ts`) can still hold
 * several for one user: of those within their dates the lowest id is taken, the
 * one {@link backfillPrimaryBu} takes too. */
async function recompute(engine: MinimalEngine, userId: string, logger?: OptionalSharingLogger): Promise<void> {
  if (!userId) return;
  let buId: string | null = null;
  try {
    buId = await primaryUnitOf(engine, userId);
  } catch (err: any) {
    logger?.warn?.('[primary-bu] member lookup failed', { userId, error: err?.message });
    return;
  }
  try {
    await engine.update('sys_user', { id: userId, primary_business_unit_id: buId }, { context: SYSTEM_CTX });
  } catch (err: any) {
    logger?.warn?.('[primary-bu] sys_user update failed', { userId, error: err?.message });
  }
}

/** Affected user_ids reachable from a member-write hook context: the row and
 * its pre-image as stored, whatever an app's hook made of the two. */
function collectUserIds(ctx: any): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => { if (v != null && v !== '') ids.add(String(v)); };
  const { result, previous } = storedHookRow(ctx) as { result: any; previous: any };
  add(result?.user_id);
  add(previous?.user_id);
  // `input.data` is the ONE key a write hook's payload arrives under — measured
  // and pinned by objectql's `hook-input-shape-contract.test.ts` ("insert carries
  // `data` — never `doc`", #5273). An `input.doc` alias limb sat below this read
  // for a producer that never existed; removed in #5906 (same family as #5671)
  // rather than left as a second de-facto contract (PD #12).
  add(ctx?.input?.data?.user_id);
  add(ctx?.[STASH_KEY]);
  return [...ids];
}

/**
 * Bind insert/update/delete hooks on `sys_business_unit_member` that keep the
 * `sys_user.primary_business_unit_id` projection in step. Unlike the
 * sharing-rule hooks, these run for **system-context writes too** — the
 * projection must stay correct regardless of who mutates membership (seeds,
 * HRIS sync, admin UI).
 *
 * The membership write rules are bound here with them: they are what keeps the
 * flag this projection reads on one membership per person.
 */
export function bindPrimaryBuHooks(engine: MinimalEngine, logger?: OptionalSharingLogger): void {
  if (typeof engine.registerHook !== 'function') return;
  bindBusinessUnitMemberWriteRules(engine);
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(PRIMARY_BU_HOOK_PACKAGE);
  }
  const opts = { object: 'sys_business_unit_member', packageId: PRIMARY_BU_HOOK_PACKAGE, priority: 150 };

  // afterDelete loses the row; capture user_id while it still exists. Same
  // hookContext instance is reused for before/afterDelete (engine.ts), so the
  // stash survives into the afterDelete handler below.
  engine.registerHook('beforeDelete', async (ctx: any) => {
    const id = ctx?.input?.id;
    if (!id) return;
    try {
      const rows = await engine.find('sys_business_unit_member', {
        where: { id }, fields: ['user_id'], limit: 1, context: SYSTEM_CTX,
      });
      const uid = rows?.[0]?.user_id;
      if (uid) ctx[STASH_KEY] = String(uid);
    } catch { /* best-effort — projection self-heals on next member write or boot backfill */ }
  }, opts);

  const sync = async (ctx: any) => {
    for (const uid of collectUserIds(ctx)) await recompute(engine, uid, logger);
  };
  engine.registerHook('afterInsert', sync, opts);
  engine.registerHook('afterUpdate', sync, opts);
  engine.registerHook('afterDelete', sync, opts);

  logger?.info?.('[primary-bu] projection hooks bound on sys_business_unit_member');
}

/**
 * [#29606] Rows per page of the backfill scan — the bound the scan always
 * carried, so a stack with fewer primary memberships issues the one read it
 * always did, and one with more is read in further pages rather than cut.
 */
const BACKFILL_PAGE_ROWS = 10000;

/**
 * [#29606] The consequence half of a scan that could not answer, shared by the
 * failed and the incomplete scan so an operator reads one sentence family.
 */
const SCAN_NOT_APPLIED = 'so the boot backfill of sys_user.primary_business_unit_id wrote nothing. Users whose '
  + 'primary membership predates the projection hooks keep a stale or absent value, and every sharing rule keyed '
  + 'on the primary business unit evaluates against it; the projection self-heals for a user on their next '
  + 'sys_business_unit_member write, and a full repair is another boot once the scan can be read.';

/**
 * Every `is_primary` member row, read to completion — `null` when the scan
 * could not answer (it says why, once), `[]` when the stack has no
 * `sys_business_unit_member` at all.
 *
 * [#29606] The scan read once at a 10,000-row bound, so a stack with more
 * primary memberships than that never projected the rest, with no signal.
 * It now pages through the platform's one keyset walk (`keysetWalk`,
 * `@objectstack/types`), and a scan that fails or cannot vouch for completion
 * (a row without an `id`, a page that repeated the cursor) writes nothing and
 * says so — never a half-built projection that reads as a clean boot. Absence
 * of the object is the one failure that IS an answer (no memberships to
 * project), checked by `isObjectAbsentError` against the object read.
 */
async function readPrimaryMemberships(engine: MinimalEngine, logger?: OptionalSharingLogger): Promise<any[] | null> {
  const rows: any[] = [];
  const fields = ['id', 'user_id', 'business_unit_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS];
  // Injected, so a lean composition may register the object without it.
  if (engine.getSchema?.('sys_business_unit_member')?.fields?.organization_id) fields.push('organization_id');
  const walk = keysetWalk<Record<string, unknown>>(
    (page) => engine.find('sys_business_unit_member', {
      ...page, fields, context: SYSTEM_CTX,
    }),
    { where: { is_primary: true }, pageSize: BACKFILL_PAGE_ROWS },
  );
  try {
    for await (const page of walk.pages()) rows.push(...page);
  } catch (err: any) {
    if (isObjectAbsentError(err, 'sys_business_unit_member')) return [];
    logger?.warn?.(
      `[primary-bu] the backfill scan of sys_business_unit_member failed, ${SCAN_NOT_APPLIED}`,
      { error: err?.message ?? String(err) },
    );
    return null;
  }
  if (walk.truncated) {
    logger?.warn?.(
      '[primary-bu] the backfill scan of sys_business_unit_member could not be read to completion (a row without '
        + `an id, or a page that repeated the cursor), ${SCAN_NOT_APPLIED}`,
      { scanned: walk.scanned },
    );
    return null;
  }
  return rows;
}

/**
 * One-time boot reconcile: set every user's primary_business_unit_id from their
 * `is_primary` member row, so pre-existing memberships (seeds, prior data)
 * project even though their inserts pre-dated the hooks. Idempotent.
 *
 * A person whose `is_primary` memberships are all outside their dates is
 * written `null`, so a value projected before a date passed is cleared here too.
 */
export async function backfillPrimaryBu(
  engine: MinimalEngine,
  logger?: OptionalSharingLogger,
): Promise<{ updated: number; refused: number }> {
  const rows = await readPrimaryMemberships(engine, logger);
  if (rows === null) return { updated: 0, refused: 0 };
  // One unit per person: the membership with the lowest id within its dates,
  // `null` when none is. The walk reads in id order, so that is the first.
  const nowMs = Date.now();
  const units = new Map<string, string | null>();
  const perOrganization = new Set<string>();
  const several = new Set<string>();
  for (const m of rows) {
    if (!m?.user_id) continue;
    const userId = String(m.user_id);
    const key = JSON.stringify([userId, m.organization_id ?? null]);
    if (perOrganization.has(key)) several.add(userId);
    perOrganization.add(key);
    if (!units.get(userId)) units.set(userId, isUnitMembershipActive(m, nowMs) ? m.business_unit_id ?? null : null);
  }
  let updated = 0;
  // [#12981] Refused row writes are COUNTED, never swallowed. `catch { }` alone
  // made a backfill in which EVERY row was refused byte-identical to one with
  // nothing to do: `updated` stayed 0, the `updated > 0` gate below skipped the
  // report, and the boot printed nothing at all while every user kept a stale
  // or absent projection. That `updated > 0` suppressor is the same one
  // `permission-set-drift.ts` carried before #12970 repaired it, and it is
  // repaired here the same way.
  let refused = 0;
  for (const [userId, unitId] of units) {
    try {
      await engine.update('sys_user', { id: userId, primary_business_unit_id: unitId }, { context: SYSTEM_CTX });
      updated++;
    } catch {
      refused++;
    }
  }
  if (several.size > 0) {
    logger?.warn?.(
      `[primary-bu] ${several.size} user(s) have more than one primary business unit in one organization, stored `
        + 'before a person was held to one. Nothing was changed: each keeps the one with the lowest membership id, '
        + 'among those within their dates, as sys_user.primary_business_unit_id. Turn on Primary Assignment on the '
        + 'right membership of each; that turns it off on the others.',
      { users: several.size, sample: [...several].slice(0, 20) },
    );
  }
  // Before the counts, so an operator reads WHY the count is short in the same
  // place they read the count.
  //
  // ⚠️ `warn`, and AGENTS.md's "Degradation log levels" wants `error` for this
  // consequence. The level is NOT deferred out of doubt: `OptionalSharingLogger`
  // declares no `error` and its own header ⛔ forbids growing one (adding
  // `error?` there enrols every module on that type into
  // `check:optional-error-sink-contract`'s population at once), while giving
  // THIS function a stricter sink means requiring `warn` on a publicly exported
  // shape — which `scripts/optional-error-sink-contract.baseline.json` records
  // in as many words as #10556's contract call, already ruled on that card and
  // shipped there as a `minor` naming the break for external hosts. Re-deciding
  // it inside this repair would be re-litigating another card's ruling. What is
  // fixed here is the SILENCE, which needed no contract at all; the LEVEL
  // belongs to #10556.
  if (refused > 0) {
    logger?.warn?.(
      `[primary-bu] ${refused} user row(s) were REFUSED while backfilling the primary-business-unit `
        + 'projection — those users keep a stale or absent sys_user.primary_business_unit_id, and '
        + 'every sharing rule keyed on the primary business unit evaluates against the wrong value '
        + 'for them. Nothing else fails, so this line is the only notice. The projection self-heals '
        + 'for a user on their next sys_business_unit_member write; a full repair is another boot '
        + 'once the sys_user write can land.',
      { refused, updated, scanned: rows.length },
    );
  }
  if (updated > 0 || refused > 0) {
    logger?.info?.('[primary-bu] backfilled projection', { updated, refused });
  }
  return { updated, refused };
}
