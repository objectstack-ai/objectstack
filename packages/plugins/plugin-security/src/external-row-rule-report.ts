// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D11] The boot report of the objects a portal shows nothing of.
 *
 * An external member reads a record without an owner only by a row rule
 * (`external-unowned-rows.ts` in `@objectstack/core`). This names, in one
 * warning per boot, each business object without an owner on which an external
 * member holds a read grant and no row rule, so the administrator can write the
 * rule. It writes nothing, refuses nothing and never fails the boot.
 *
 * ## Judged from the people, not from the sets
 *
 * A set nobody external holds opens no portal, so the report starts from the
 * `external` memberships and resolves each holder as a request of theirs is
 * resolved (`resolveUserSecurityContext`), then asks the two questions a read
 * asks: does a set they hold grant read on the object, and does record sharing
 * close every row of it to them. So a View All grant, a `bypassObjects` entry
 * and a rule on `'*'` are read as the read path reads them.
 *
 * ## Bounded
 *
 * With no business object without an owner there is no query, and with no
 * external member there is one. Otherwise the memberships are read in pages,
 * and people whose stored positions and grants are the same are judged once.
 * Past {@link MEMBERSHIP_LIMIT} memberships or {@link PROFILE_LIMIT} different
 * holders the report says that it stopped short.
 *
 * After the boot (`runAfterBoot`), beside the other boot reports.
 */

import {
  externalNeedsRowRule,
  isGrantActive,
  isUnownedBusinessObject,
  resolveUserSecurityContext,
} from '@objectstack/core';
import { MEMBERSHIP_ROLE_EXTERNAL } from '@objectstack/spec/identity';
import type { PermissionSet } from '@objectstack/spec/security';
import { NO_COMPANY_DEPTH } from './company-depth.js';
import { declaresAllRecords, externalGrantPatch } from './external-owd-grant-stamp.js';
import { GRANT_SET_NAME_FIELD } from './grant-permission-set-name.js';
import { resolveRecordDepth } from './record-depth.js';
import type { SecurityPlugin } from './security-plugin.js';
import { PERMISSION_SET_PACKAGE_COLUMN } from './stored-permission-set-package-backfill.js';

/** External memberships read per boot. */
export const MEMBERSHIP_LIMIT = 5000;
/** Different holders judged per boot. */
export const PROFILE_LIMIT = 100;

const PAGE = 500;
const SYSTEM_CTX = { isSystem: true } as const;

/** The engine slice the report reads. */
export interface ExternalRowRuleReportEngine {
  readonly registry?: { getAllObjects?(): readonly unknown[] } | undefined;
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
}

/** The members of the security plugin the report asks, as the read path asks them. */
export interface ExternalRowRuleReportHost {
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  collectRLSPolicies: SecurityPlugin['collectRLSPolicies'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  resolveSharingReadFilter: SecurityPlugin['resolveSharingReadFilter'];
}

export interface ExternalRowRuleReportLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

/** One object external members hold read on and read no record of. */
export interface ClosedPortalObject {
  object: string;
  /** The permission sets that grant them read on it, sorted. */
  permissionSets: string[];
}

export interface ExternalRowRuleReport {
  closed: ClosedPortalObject[];
  /** True when a limit was reached, so an object may be missing from the list. */
  stoppedShort: boolean;
}

type Row = Record<string, unknown>;

/** Report, once, what {@link findClosedPortalObjects} finds. */
export async function reportExternalGrantsWithoutRowRule(
  engine: ExternalRowRuleReportEngine,
  host: ExternalRowRuleReportHost,
  logger?: ExternalRowRuleReportLogger,
): Promise<ExternalRowRuleReport> {
  const report = await findClosedPortalObjects(engine, host);
  if (report.closed.length === 0) return report;
  const named = report.closed
    .map(({ object, permissionSets }) => `'${object}' (granted by ${permissionSets.map((s) => `'${s}'`).join(', ')})`)
    .join(', ');
  logger?.warn(
    `[security] external members (portal customers, partners) hold read on ${named} and read no record of it: a record `
      + 'without an owner is open to an external member only by a row rule, and no permission set they hold carries one. '
      + "To open an object, add a row rule to the set, rowLevelSecurity: [{ name: 'RULE', object: 'OBJECT', operation: "
      + "'select', using: '1 == 1' }] for every record or a condition for some of them. To keep it closed, remove the "
      + `read grant.${report.stoppedShort ? ' Not every external member was judged, so there may be more.' : ''}`,
    { objects: report.closed.map(({ object }) => object) },
  );
  return report;
}

/** The business objects without an owner that an external member holds read on and no row rule for. */
export async function findClosedPortalObjects(
  engine: ExternalRowRuleReportEngine,
  host: ExternalRowRuleReportHost,
): Promise<ExternalRowRuleReport> {
  const unowned = new Map<string, unknown>();
  for (const schema of engine.registry?.getAllObjects?.() ?? []) {
    const name = (schema as { name?: unknown } | null)?.name;
    if (typeof name === 'string' && isUnownedBusinessObject(schema)) unowned.set(name, schema);
  }
  if (unowned.size === 0) return { closed: [], stoppedShort: false };

  const { holders, stoppedShort } = await externalHolders(engine);
  const setsByObject = new Map<string, Set<string>>();
  // Whether record sharing scopes the object at all (a `bypassObjects` entry
  // opens it to everyone), asked once per object: it does not depend on who asks.
  const scoped = new Map<string, boolean>();
  for (const { userId, organizationId } of holders) {
    const context = await resolveUserSecurityContext(engine, userId, { tenantId: organizationId });
    const sets = await host.resolvePermissionSetsForContext(context);
    for (const [object, schema] of unowned) {
      const granting = await setsGrantingReadOfNothing(engine, host, object, schema, context, sets);
      if (granting.length === 0) continue;
      if (!scoped.has(object)) scoped.set(object, (await host.resolveSharingReadFilter(object, context, sets)) !== null);
      if (!scoped.get(object)) continue;
      const named = setsByObject.get(object) ?? new Set<string>();
      for (const name of granting) named.add(name);
      setsByObject.set(object, named);
    }
  }
  const closed = [...setsByObject]
    .map(([object, names]) => ({ object, permissionSets: [...names].sort() }))
    .sort((a, b) => (a.object < b.object ? -1 : 1));
  return { closed, stoppedShort };
}

/** The sets that grant the holder read on `object`, when no row rule opens a record of it; else none. */
async function setsGrantingReadOfNothing(
  engine: ExternalRowRuleReportEngine,
  host: ExternalRowRuleReportHost,
  object: string,
  schema: unknown,
  context: Record<string, unknown>,
  sets: PermissionSet[],
): Promise<string[]> {
  const meta = await host.getObjectSecurityMeta(object);
  const { isPrivate } = meta;
  const evaluator = host.permissionEvaluator;
  const granting = sets.filter((set) => evaluator.checkObjectPermission('find', object, [set], { isPrivate }));
  if (granting.length === 0) return [];
  // The stamp step 2.6 of the middleware makes for a read. The depth decides here for an object without
  // an owner alone, and the records of such an object name no company, so `company` adds nothing.
  const depth = await resolveRecordDepth({ permissionEvaluator: evaluator, ql: engine, companyDepth: NO_COMPANY_DEPTH }, 'read', object, context, sets, { isPrivate });
  const stamped = {
    ...context,
    ...externalGrantPatch(
      context, object, 'read',
      (op) => host.collectRLSPolicies(sets, object, op, (context.positions ?? []) as string[], context),
      undefined, declaresAllRecords(meta, evaluator, 'read', object, sets, [depth]),
    ),
  };
  return externalNeedsRowRule(schema, stamped, object, 'read') ? granting.map((set) => set.name) : [];
}

/** One person of each different stored holding, across every organization with external members. */
async function externalHolders(
  engine: ExternalRowRuleReportEngine,
): Promise<{ holders: Array<{ userId: string; organizationId: string }>; stoppedShort: boolean }> {
  const now = Date.now();
  const holders = new Map<string, { userId: string; organizationId: string }>();
  for (let offset = 0; offset < MEMBERSHIP_LIMIT; offset += PAGE) {
    // A stored role may list several, so the match is a contains, narrowed below.
    const page = await readRows(engine, 'sys_member', { role: { $contains: MEMBERSHIP_ROLE_EXTERNAL } }, offset);
    const members = page.filter((m) => isExternalMembership(m) && isGrantActive(m, now) && m.user_id && m.organization_id);
    const users = [...new Set(members.map((m) => String(m.user_id)))];
    if (users.length > 0) {
      const held = [
        ...(await readAll(engine, 'sys_user_position', { user_id: { $in: users } })),
        ...(await readAll(engine, 'sys_user_permission_set', { user_id: { $in: users } })),
      ].filter((row) => isGrantActive(row, now));
      for (const member of members) {
        const userId = String(member.user_id);
        const organizationId = String(member.organization_id);
        const profile = JSON.stringify(held
          .filter((row) => row.user_id === userId && (row.organization_id == null || row.organization_id === organizationId))
          .map((row) => JSON.stringify([row.position ?? null, row[GRANT_SET_NAME_FIELD] ?? null, row[PERMISSION_SET_PACKAGE_COLUMN] ?? null]))
          .sort());
        if (holders.has(profile)) continue;
        if (holders.size >= PROFILE_LIMIT) return { holders: [...holders.values()], stoppedShort: true };
        holders.set(profile, { userId, organizationId });
      }
    }
    if (page.length < PAGE) return { holders: [...holders.values()], stoppedShort: false };
  }
  return { holders: [...holders.values()], stoppedShort: true };
}

function isExternalMembership(member: Row): boolean {
  return typeof member.role === 'string'
    && member.role.split(',').some((role) => role.trim().toLowerCase() === MEMBERSHIP_ROLE_EXTERNAL);
}

async function readAll(engine: ExternalRowRuleReportEngine, object: string, where: Row): Promise<Row[]> {
  const out: Row[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await readRows(engine, object, where, offset);
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

async function readRows(engine: ExternalRowRuleReportEngine, object: string, where: Row, offset: number): Promise<Row[]> {
  const rows = await engine.find(object, {
    where, orderBy: [{ field: 'id', order: 'asc' }], limit: PAGE, offset, context: SYSTEM_CTX,
  });
  return Array.isArray(rows) ? (rows as Row[]) : [];
}
