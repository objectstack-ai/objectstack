// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3; ruling 7880044818, option B] The upgrade plan's AI ceiling
 * reading (`createAgentCeilingPlanService`): the permission sets an INCOMING
 * artifact ships that carry what the AI ceiling clears, while an AI service
 * account holds them now (directly or through a position), each with the
 * items, the accounts and the remedy. A set within the ceiling, or one no AI
 * account holds, is not listed; a holder read that did not complete rejects,
 * naming what it was reading, and is never "no AI account".
 *
 * The boot report's half of the same reading (item 7) is pinned in
 * `access-upgrade-report.test.ts`; the registration in
 * `access-upgrade-report.wiring.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { SecurityCatalogEntry, SecurityCatalogReader } from '@objectstack/core';
import {
  AGENT_CEILING_PLAN_SERVICE,
  AgentCeilingHolderReadError,
  createAgentCeilingPlanService,
  shippedPermissionSets,
} from './access-upgrade-agent-ceiling.js';

type Row = Record<string, unknown>;

/** Equality and `$in`, conjoined; any other operator is refused, never read as a match. */
function matchesWhere(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v === null || typeof v !== 'object') return row[k] === v;
    const ops = Object.keys(v);
    if (ops.length === 1 && Array.isArray((v as { $in?: unknown }).$in)) return ((v as { $in: unknown[] }).$in).includes(row[k]);
    throw new Error(`the double implements equality and $in only, not ${ops.join(', ')}`);
  });
}
const VENDOR = 'com.acme.crm';
const SET = 'acme_ai_reader';
const POSITION = 'acme_ai_desk';
const BOT = { id: 'usr_bot', name: 'Field Assistant', principal_kind: 'agent' };
const PERSON = { id: 'usr_ann', name: 'Ann', principal_kind: 'human' };
const WITHIN = { objects: { account: { allowRead: true } } };
const ABOVE = { objects: { account: { allowRead: true, viewAllRecords: true } } };

/** An environment as it stands before the upgrade: the installed set within the ceiling, and who holds it. */
function environment(opts: { grants?: Row[]; assignments?: Row[]; failOn?: string } = {}) {
  const tables: Record<string, Row[]> = {
    sys_user: [BOT, PERSON],
    sys_user_permission_set: opts.grants ?? [],
    sys_user_position: opts.assignments ?? [],
  };
  const getObject = (name: string) => (name in tables ? { name, fields: {} } : undefined);
  const engine = {
    registry: { getObject },
    getObject,
    async find(object: string, options: Record<string, any>): Promise<Row[]> {
      if (opts.failOn === object) throw new Error(`${object} is unreachable`);
      const where = (options.where ?? {}) as Row;
      const rows = (tables[object] ?? []).filter((row) => matchesWhere(row, where));
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
  };
  const entries: SecurityCatalogEntry[] = [
    { type: 'permission', name: SET, source: 'registry', packageId: VENDOR, definition: { name: SET, ...WITHIN } },
    { type: 'position', name: POSITION, source: 'registry', packageId: VENDOR, definition: { name: POSITION, permissionSets: [SET] } },
  ];
  const catalog: SecurityCatalogReader = {
    async list(type) { return entries.filter((e) => e.type === type); },
    async resolve(type, name) { return entries.find((e) => e.type === type && e.name === name); },
  };
  return createAgentCeilingPlanService(engine, () => catalog);
}

const incoming = (definition: Record<string, unknown>) => ({ id: VENDOR, version: '2.0.0', permissions: [{ name: SET, ...definition }] });
const directGrant = (user: string) => ({ id: `g_${user}`, user_id: user, permission_set: SET, organization_id: 'org_default' });

describe('the upgrade plan reads the incoming sets above the AI ceiling that AI accounts hold', () => {
  it('is registered under the name objectql looks it up by', () => {
    expect(AGENT_CEILING_PLAN_SERVICE).toBe('security.agentCeilingPlan');
  });

  it('a set the incoming version brings over the ceiling, held directly: the set, package, items, account and remedy', async () => {
    const plan = environment({ grants: [directGrant(BOT.id)] });
    expect(await plan.planAgentCeiling(incoming(ABOVE))).toEqual([{
      set: SET,
      packageId: VENDOR,
      items: ['objects.account.viewAllRecords'],
      accounts: [{ id: BOT.id, displayName: BOT.name, direct: true, positions: [] }],
      remedy: { readScope: 'org' },
    }]);
  });

  it('held through a position: the position is named', async () => {
    const plan = environment({ assignments: [{ id: 'a_bot', user_id: BOT.id, position: POSITION, organization_id: 'org_default' }] });
    const [finding] = await plan.planAgentCeiling(incoming(ABOVE));
    expect(finding?.accounts).toEqual([{ id: BOT.id, displayName: BOT.name, direct: false, positions: [POSITION] }]);
  });

  it('a multi-package artifact: each set is read at the package body that ships it', async () => {
    const plan = environment({ grants: [directGrant(BOT.id)] });
    const artifact = { packages: [{ manifest: { id: VENDOR, name: 'crm', version: '2.0.0', type: 'app', permissions: [{ name: SET, ...ABOVE }] } }] };
    expect(shippedPermissionSets(artifact).map((s) => `${s.packageId}/${s.name}`)).toEqual([`${VENDOR}/${SET}`]);
    expect((await plan.planAgentCeiling(artifact)).map((f) => `${f.packageId}/${f.set}`)).toEqual([`${VENDOR}/${SET}`]);
  });

  it('CONTROL: the incoming set stays within the ceiling — nothing', async () => {
    const plan = environment({ grants: [directGrant(BOT.id)] });
    expect(await plan.planAgentCeiling(incoming(WITHIN))).toEqual([]);
  });

  it('CONTROL: only a person holds the set — nothing', async () => {
    const plan = environment({ grants: [directGrant(PERSON.id)] });
    expect(await plan.planAgentCeiling(incoming(ABOVE))).toEqual([]);
  });

  it('a holder read that fails rejects, naming the set: never "no AI account"', async () => {
    const plan = environment({ grants: [directGrant(BOT.id)], failOn: 'sys_user_permission_set' });
    const answer = plan.planAgentCeiling(incoming(ABOVE));
    await expect(answer).rejects.toBeInstanceOf(AgentCeilingHolderReadError);
    await expect(answer).rejects.toMatchObject({ reading: `the AI service accounts holding permission set '${SET}'` });
  });
});
