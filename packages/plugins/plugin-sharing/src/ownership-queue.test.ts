// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D1/D2/D3/D7] The ownership queue in plugin-sharing: the one
 * expander, the sitting-record access path, the authored-table guards and the
 * queue-recipient recompute.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { QUEUE_FIELD_DEF, ObjectSchema, Field } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { validationFailureDetails } from '@objectstack/types';
import { SysAssignmentRule } from './objects/index.js';
import { SharingTranslations } from './translations/index.js';
import { METADATA_ACTIVATION_TABLE, createMemoryI18n } from '@objectstack/core';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { OwnershipQueueService, specsReadBusinessUnits } from './ownership-queue-service.js';
import { SharingService } from './sharing-service.js';
import type { RuleSelection } from './sharing-rule-service.js';
import {
  bindQueueGuards,
  bindQueueRecipientRecompute,
  recomputeQueueRecipientRules,
  recomputeRuleRecipients,
  reportShadowedAuthoredQueues,
  QueueValidationError,
  QUEUE_GUARD_PACKAGE,
} from './queue-hooks.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import {
  bindAssignmentRuleGuards,
  reportShadowedAuthoredAssignmentRules,
  AssignmentRuleValidationError,
  ASSIGNMENT_RULE_GUARD_PACKAGE,
} from './assignment-rule-hooks.js';

type Row = Record<string, any>;

/**
 * Equality, `$ne`, `$in`, `$gt`, `$contains`, `$empty`, `$or` and `$and` — every predicate shape the queue
 * reads send (`$gt` is the keyset cursor of a paged read, #29604). Any other
 * combinator or operator is refused rather than misread.
 */
function matches(row: Row, filter: any): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$or') {
      if (!(v as any[]).some((f) => matches(row, f))) return false;
      continue;
    }
    if (k === '$and') {
      if (!(v as any[]).every((f) => matches(row, f))) return false;
      continue;
    }
    if (k.startsWith('$')) throw new Error(`test double: filter combinator '${k}' is not implemented`);
    const rv = row[k] ?? null;
    if (v != null && typeof v === 'object') {
      const ops = Object.keys(v as object);
      if (ops.length === 1 && ops[0] === '$empty') {
        if ((rv == null || rv === '') !== Boolean((v as any).$empty)) return false;
        continue;
      }
      if (ops.length === 1 && ops[0] === '$ne') {
        if (rv === (v as any).$ne) return false;
        continue;
      }
      if (ops.length === 1 && ops[0] === '$contains') {
        if (!String(rv ?? '').includes(String((v as any).$contains))) return false;
        continue;
      }
      if (ops.length === 1 && ops[0] === '$gt') {
        if (!(rv != null && String(rv) > String((v as any).$gt))) return false;
        continue;
      }
      if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`test double: operator ${ops.join(',')} on '${k}' is not implemented`);
      if (!(v as any).$in.includes(rv)) return false;
      continue;
    }
    if (rv !== v) return false;
  }
  return true;
}

function makeEngine(opts: {
  declared?: Row[];
  tables?: Record<string, Row[]>;
  schemas?: Record<string, any>;
  failOn?: string[];
} = {}) {
  const tables: Record<string, Row[]> = { ...(opts.tables ?? {}) };
  const hooks: Array<{ event: string; object: string; handler: (ctx: any) => any; packageId?: string }> = [];
  const engine = {
    _tables: tables,
    hooks,
    registry: {
      listItems: (type: string) => (type === 'queue' ? (opts.declared ?? []) : []),
      getObject: (name: string) => (name === METADATA_ACTIVATION_TABLE ? { name } : opts.schemas?.[name]),
    },
    getSchema: (name: string) => opts.schemas?.[name],
    async find(object: string, options?: any) {
      if (opts.failOn?.includes(object)) throw new Error(`${object} unavailable`);
      const filter = options?.filter ?? options?.where;
      const rows = (tables[object] ?? []).filter((r) => matches(r, filter));
      for (const { field } of [...(options?.orderBy ?? [])].reverse()) {
        rows.sort((a, b) => (String(a[field]) < String(b[field]) ? -1 : String(a[field]) > String(b[field]) ? 1 : 0));
      }
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    async insert(object: string, data: any) {
      (tables[object] ??= []).push({ ...data });
      return data;
    },
    async update(_object: string, data: any, options?: any) {
      assertEngineUpdateDispatch(data, options);
      return {};
    },
    async delete(_object: string, options?: any) {
      assertEngineDeleteDispatch(options);
      return {};
    },
    registerHook(event: string, handler: (ctx: any) => any, o?: { object?: string; packageId?: string }) {
      hooks.push({ event, object: String(o?.object), handler, packageId: o?.packageId });
    },
    unregisterHooksByPackage(packageId: string) {
      const before = hooks.length;
      for (let i = hooks.length - 1; i >= 0; i--) if (hooks[i].packageId === packageId) hooks.splice(i, 1);
      return before - hooks.length;
    },
    async fire(event: string, object: string, ctx: any) {
      for (const h of hooks.filter((x) => x.event === event && x.object === object)) await h.handler(ctx);
    },
  };
  return engine;
}

const SUPPORT_DECLARED = [{ name: 'support_tier1', label: 'Support Tier 1', members: [{ type: 'position', value: 'support_agent' }], _packageId: 'com.acme.support' }];

const BASE_TABLES = (): Record<string, Row[]> => ({
  // Every membership row carries its `id`, as a stored one does: the team and
  // position reads page by it (#29503) and refuse a row they cannot resume after.
  sys_user_position: [
    { id: 'up_1', position: 'support_agent', user_id: 'u_b', organization_id: 'org_a' },
    { id: 'up_2', position: 'support_agent', user_id: 'u_a', organization_id: 'org_a' },
    { id: 'up_3', position: 'support_agent', user_id: 'u_other_org', organization_id: 'org_b' },
    { id: 'up_4', position: 'billing_clerk', user_id: 'u_c', organization_id: 'org_a' },
  ],
  sys_team_member: [{ id: 'tm_1', team_id: 't_night', user_id: 'u_d' }, { id: 'tm_2', team_id: 't_night', user_id: 'u_a' }],
  sys_queue: [
    { id: 'q1', name: 'billing', label: 'Billing', organization_id: 'org_a' },
    { id: 'q2', name: 'billing', label: 'Billing B', organization_id: 'org_b' },
  ],
  // [#29604] Carrying their `id` too: the authored queue reads page by it.
  sys_queue_member: [
    { id: 'qm_1', queue: 'billing', recipient_type: 'position', recipient_id: 'billing_clerk', organization_id: 'org_a' },
    { id: 'qm_2', queue: 'billing', recipient_type: 'user', recipient_id: 'u_e', organization_id: 'org_a' },
    { id: 'qm_3', queue: 'support_tier1', recipient_type: 'team', recipient_id: 't_night', organization_id: 'org_a' },
    { id: 'qm_4', queue: 'billing', recipient_type: 'user', recipient_id: 'u_b_only', organization_id: 'org_b' },
  ],
  [METADATA_ACTIVATION_TABLE]: [],
});

function service(engine: ReturnType<typeof makeEngine>, logger?: any) {
  return new OwnershipQueueService({ engine: () => engine as any, logger });
}

describe('[ADR-0142 D1/D2] OwnershipQueueService — resolution', () => {
  it('a declared queue resolves registry-first, with its own positions plus the organization\'s member rows', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES() }));
    const q = await svc.resolveQueue('support_tier1', 'org_a');
    expect(q).toMatchObject({ name: 'support_tier1', label: 'Support Tier 1', source: 'declared', organizationId: null, packageId: 'com.acme.support' });
    expect(q?.members).toEqual([{ type: 'position', value: 'support_agent' }, { type: 'team', value: 't_night' }]);
  });

  it('an authored queue resolves in its own organization only', async () => {
    const svc = service(makeEngine({ tables: BASE_TABLES() }));
    expect(await svc.resolveQueue('billing', 'org_a')).toMatchObject({ source: 'authored', label: 'Billing', organizationId: 'org_a' });
    expect((await svc.resolveQueue('billing', 'org_b'))?.members).toEqual([{ type: 'user', value: 'u_b_only' }]);
    expect(await svc.resolveQueue('billing', 'org_c')).toBeNull();
    expect(await svc.resolveQueue('nowhere', 'org_a')).toBeNull();
  });

  it('a declared queue the activation ledger switches off resolves nowhere — not even to an authored row under the name', async () => {
    const tables = BASE_TABLES();
    tables[METADATA_ACTIVATION_TABLE] = [{ metadata_type: 'queue', name: 'support_tier1', active: false }];
    tables.sys_queue.push({ id: 'q3', name: 'support_tier1', label: 'Shadow', organization_id: 'org_a' });
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables }));
    expect(await svc.resolveQueue('support_tier1', 'org_a')).toBeNull();
    expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual([]);
    // Still addressable by the activation door, so it can be switched back on.
    expect(await svc.declaredQueueNamed('support_tier1')).toEqual({ name: 'support_tier1', packageId: 'com.acme.support' });
    // The name stays reserved: the authored-row guard still refuses it.
    expect(svc.isDeclaredQueueName('support_tier1')).toBe(true);
  });

  it('declaredQueueNamed answers the declared queue with its package', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES() }));
    expect(await svc.declaredQueueNamed('support_tier1')).toEqual({ name: 'support_tier1', packageId: 'com.acme.support' });
    expect(await svc.declaredQueueNamed('billing')).toBeNull();
  });
});

describe('[ADR-0142 D2] OwnershipQueueService — the one expander', () => {
  it('expands the union, de-duplicated and ordered by user id, scoped to the organization', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES() }));
    // support_agent holders in org_a (u_a, u_b) ∪ team t_night (u_a, u_d); u_other_org is org_b's.
    expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual(['u_a', 'u_b', 'u_d']);
    expect(await svc.expandMembers('billing', 'org_a')).toEqual(['u_c', 'u_e']);
  });

  it('an empty queue and an unresolved name both answer []', async () => {
    const svc = service(makeEngine({ declared: [{ name: 'empty_q', label: 'Empty', members: [] }], tables: BASE_TABLES() }));
    expect(await svc.expandMembers('empty_q', 'org_a')).toEqual([]);
    expect(await svc.expandMembers('nowhere', 'org_a')).toEqual([]);
  });

  it('a switched-off position confers nothing on the access paths and still addresses on the approver path', async () => {
    const tables = BASE_TABLES();
    tables[METADATA_ACTIVATION_TABLE] = [{ metadata_type: 'position', name: 'support_agent', active: false }];
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables }));
    expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual(['u_a', 'u_d']);
    expect(await svc.expandMembers('support_tier1', 'org_a', { purpose: 'addressing' })).toEqual(['u_a', 'u_b', 'u_d']);
    expect(await svc.isMember('u_b', 'support_tier1', 'org_a')).toBe(false);
  });

  it('a failed member-table read contributes nobody and is logged once', async () => {
    const warn = vi.fn();
    const svc = service(makeEngine({ tables: BASE_TABLES(), failOn: ['sys_queue_member'] }), { warn });
    expect(await svc.expandMembers('billing', 'org_a')).toEqual([]);
    expect(await svc.expandMembers('billing', 'org_a')).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/sys_queue_member read failed/);
  });

  it('[#29503] a failed team or position holder read keeps the queue\'s declared posture: that specification contributes nobody, logged once', async () => {
    // The team and position reads refuse a failed read instead of answering
    // "nobody"; under the default `onFailedRead: 'nobody'` the queue service
    // answers its admission consumers as its header declares (a failed
    // member-table read contributes nobody), on the expansion and on the
    // holder check alike. Under `'refuse'` it rejects instead — pinned in the
    // `onFailedRead 'refuse'` describe below (#29604).
    for (const failed of ['sys_team_member', 'sys_user_position'] as const) {
      const warn = vi.fn();
      const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: [failed] }), { warn });
      const expected = failed === 'sys_team_member' ? ['u_a', 'u_b'] : ['u_a', 'u_d'];
      expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual(expected);
      expect(await svc.isMember(failed === 'sys_team_member' ? 'u_d' : 'u_b', 'support_tier1', 'org_a')).toBe(false);
      expect(await svc.isMember(failed === 'sys_team_member' ? 'u_b' : 'u_d', 'support_tier1', 'org_a')).toBe(true);
      expect(warn.mock.calls.some(([line]) => /could not be (expanded|read)/.test(String(line)))).toBe(true);
    }
  });

  it('a failed ledger read leaves the declared default — on — and says so', async () => {
    const warn = vi.fn();
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: [METADATA_ACTIVATION_TABLE] }), { warn });
    expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual(['u_a', 'u_b', 'u_d']);
    expect(warn).toHaveBeenCalled();
  });

  it('isMember answers by holder checks', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES() }));
    expect(await svc.isMember('u_b', 'support_tier1', 'org_a')).toBe(true); // position
    expect(await svc.isMember('u_d', 'support_tier1', 'org_a')).toBe(true); // team
    expect(await svc.isMember('u_e', 'billing', 'org_a')).toBe(true); // user
    expect(await svc.isMember('u_other_org', 'support_tier1', 'org_a')).toBe(false);
    expect(await svc.isMember('u_e', 'billing', 'org_b')).toBe(false);
    expect(await svc.isMember('u_a', 'nowhere', 'org_a')).toBe(false);
    expect(await svc.isMember('', 'support_tier1', 'org_a')).toBe(false);
  });

  it('queuesOf lists every queue the user is in, declared and authored, ordered by name', async () => {
    const tables = BASE_TABLES();
    tables.sys_queue_member.push({ id: 'qm_5', queue: 'billing', recipient_type: 'user', recipient_id: 'u_a', organization_id: 'org_a' });
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables }));
    expect(await svc.queuesOf('u_a', 'org_a')).toEqual(['billing', 'support_tier1']);
    expect(await svc.queuesOf('u_c', 'org_a')).toEqual(['billing']);
    expect(await svc.queuesOf('u_nobody', 'org_a')).toEqual([]);
  });

  it('queuesOf agrees with isMember for every user, queue and organization — `current_user.queues` and the claim gate read one answer', async () => {
    // The security plugin stages `current_user.queues` from `queuesOf`; the
    // claim gate admits through `isMember`. A row-level policy and the claim
    // gate must never disagree about who sits in a queue — including a
    // switched-off position, which confers nothing on either path.
    const tables = BASE_TABLES();
    tables[METADATA_ACTIVATION_TABLE] = [{ metadata_type: 'position', name: 'billing_clerk', active: false }];
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables }));
    const users = ['u_a', 'u_b', 'u_c', 'u_d', 'u_e', 'u_b_only', 'u_other_org', 'u_nobody'];
    const queues = ['support_tier1', 'billing', 'nowhere'];
    const answers = new Set<boolean>();
    for (const org of ['org_a', 'org_b']) {
      for (const user of users) {
        const listed = await svc.queuesOf(user, org);
        for (const queue of queues) {
          const member = await svc.isMember(user, queue, org);
          answers.add(member);
          expect({ user, org, queue, member: listed.includes(queue) }).toEqual({ user, org, queue, member });
        }
      }
    }
    // Both answers occur, so the agreement is not vacuous.
    expect([...answers].sort()).toEqual([false, true]);
  });

  describe('[#46325] queuesOf asks in sets', () => {
    /** Every kind of member, a unit under a unit, and a row that has run out. */
    const EVERY_KIND = (): Record<string, Row[]> => {
      const tables = BASE_TABLES();
      const org = { organization_id: 'org_a' };
      const queue = (name: string, type: string, value: string) => {
        tables.sys_queue.push({ id: `q_${name}`, name, label: name, ...org });
        tables.sys_queue_member.push({ id: `qm_${name}`, queue: name, recipient_type: type, recipient_id: value, ...org });
      };
      queue('by_unit', 'business_unit', 'bu_top');
      queue('by_subtree', 'unit_and_subordinates', 'bu_top');
      queue('by_team', 'team', 't_night');
      queue('by_role', 'position', 'clerk');
      queue('by_lapsed', 'position', 'temp');
      queue('by_person', 'user', 'u_e');
      tables.sys_business_unit = [
        { id: 'bu_top', active: true, parent_business_unit_id: null, ...org },
        { id: 'bu_low', active: true, parent_business_unit_id: 'bu_top', ...org },
      ];
      tables.sys_business_unit_member = [
        { id: 'bm_1', business_unit_id: 'bu_low', user_id: 'u_a', ...org },
        { id: 'bm_2', business_unit_id: 'bu_top', user_id: 'u_c', ...org },
      ];
      tables.sys_member = [
        { id: 'm_1', user_id: 'u_d', role: 'member, clerk', ...org },
        { id: 'm_2', user_id: 'u_e', role: 'head_clerk', ...org },
        { id: 'm_3', user_id: 'u_b', role: 'support_agent', ...org },
      ];
      tables.sys_user_position.push({ id: 'up_9', position: 'temp', user_id: 'u_a', valid_until: '2020-01-01T00:00:00.000Z', ...org });
      return tables;
    };
    const USERS = ['u_a', 'u_b', 'u_c', 'u_d', 'u_e', 'u_nobody'];
    const QUEUES = ['support_tier1', 'billing', 'by_unit', 'by_subtree', 'by_team', 'by_role', 'by_lapsed', 'by_person'];

    it.each([
      [], ['sys_queue'], ['sys_queue_member'], [METADATA_ACTIVATION_TABLE], ['sys_user_position'], ['sys_member'],
      ['sys_team_member'], ['sys_business_unit_member'], ['sys_business_unit'],
    ].map((failOn) => ({ failOn })))('and answers what isMember does for each kind of member, with these reads failing: $failOn', async ({ failOn }) => {
      const engine = () => service(makeEngine({ declared: SUPPORT_DECLARED, tables: EVERY_KIND(), failOn }));
      const [asked, single] = [engine(), engine()];
      const members: string[] = [];
      for (const user of USERS) {
        const expected: string[] = [];
        for (const queue of QUEUES) if (await single.isMember(user, queue, 'org_a')) expected.push(queue);
        expect({ user, queues: await asked.queuesOf(user, 'org_a') }).toEqual({ user, queues: expected.sort() });
        members.push(...expected);
      }
      if (failOn.length === 0) expect(new Set(members)).toEqual(new Set(QUEUES.filter((name) => name !== 'by_lapsed')));
    });

    it('a specification that could not be read is named in the log once, and a failed read is not remembered', async () => {
      const failOn = ['sys_team_member'];
      const warn = vi.fn();
      const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn }), { warn });
      expect(await svc.queuesOf('u_d', 'org_a')).toEqual([]);
      expect(await svc.queuesOf('u_d', 'org_a')).toEqual([]);
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/could not be read for a holder check/), expect.objectContaining({ type: 'team', value: 't_night' })]]);
      failOn.length = 0;
      expect(await svc.queuesOf('u_d', 'org_a')).toEqual(['support_tier1']);
    });

    it('in three waits and six reads, however many queues and positions there are', async () => {
      for (const queues of [2, 30]) {
        const tables = BASE_TABLES();
        for (let i = 0; i < queues; i += 1) tables.sys_queue_member.push({ id: `qm_x${i}`, queue: `d_${i}`, recipient_type: 'position', recipient_id: `extra_${i}`, organization_id: 'org_a' });
        const engine = makeEngine({ declared: Array.from({ length: queues }, (_, i) => ({ name: `d_${i}`, label: `D ${i}`, members: [{ type: 'position', value: `p_${i}` }] })), tables });
        const waits: string[][] = [];
        let open: string[] | undefined;
        const { find } = engine;
        engine.find = async (object: string, options?: any) => {
          if (!open) {
            waits.push(open = []);
            setImmediate(() => { open = undefined; });
          }
          open.push(object);
          await new Promise((resolve) => setImmediate(resolve));
          return find(object, options);
        };
        await service(engine).queuesOf('u_a', 'org_a');
        expect(waits.map((reads) => reads.sort())).toEqual([
          [METADATA_ACTIVATION_TABLE, 'sys_queue'], ['sys_queue_member'], ['sys_member', METADATA_ACTIVATION_TABLE, 'sys_user_position'],
        ]);
      }
    });
  });

  it('queuesNaming looks through from a position or a team to the queues it staffs', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES() }));
    expect(await svc.queuesNaming('position', new Set(['support_agent']), 'org_a')).toEqual(['support_tier1']);
    expect(await svc.queuesNaming('position', new Set(['billing_clerk']), 'org_a')).toEqual(['billing']);
    expect(await svc.queuesNaming('team', new Set(['t_night']), 'org_a')).toEqual(['support_tier1']);
    expect(await svc.queuesNaming('team', new Set(['t_day']), 'org_a')).toEqual([]);
  });

  it('specsReadBusinessUnits names the two unit kinds', () => {
    expect(specsReadBusinessUnits([{ type: 'position', value: 'p' }])).toBe(false);
    expect(specsReadBusinessUnits([{ type: 'business_unit', value: 'bu1' }])).toBe(true);
    expect(specsReadBusinessUnits([{ type: 'unit_and_subordinates', value: 'bu1' }])).toBe(true);
  });

  it('no engine yet — every answer is empty, never a throw', async () => {
    const svc = new OwnershipQueueService({ engine: () => null });
    expect(await svc.resolveQueue('x', 'org_a')).toBeNull();
    expect(await svc.expandMembers('x', 'org_a')).toEqual([]);
    expect(await svc.isMember('u', 'x', 'org_a')).toBe(false);
    expect(await svc.queuesOf('u', 'org_a')).toEqual([]);
    expect(await svc.hasAnyQueue('org_a')).toBe(false);
  });
});

// ─── "Does this organization have any queue at all?" ───────────────────────

// [#29604, review record 6591670782] The queue reads paged by id to completion,
// where they read one page of 10,000 rows and answered on it: a queue's
// 10,001st member, an organization's 10,001st queue, and the queues naming a
// recipient past that bound were silently not there. A read that fails partway
// keeps the answer a failed read gives today (nobody, logged once) until the
// contract can carry a refusal (#30251) — never the first page as if complete.
describe('[ADR-0142 D2] OwnershipQueueService — the queue reads page to completion (#29604)', () => {
  const PAST_ONE_PAGE = 10_001;
  const pad = (i: number) => String(i).padStart(5, '0');
  const LAST = pad(PAST_ONE_PAGE - 1);

  /** `count` user members of queue `big` in org_a, keyed so the last sorts last. */
  const bigQueue = (count = PAST_ONE_PAGE): Record<string, Row[]> => ({
    ...BASE_TABLES(),
    sys_queue: [{ id: 'q_big', name: 'big', label: 'Big', organization_id: 'org_a' }],
    sys_queue_member: Array.from({ length: count }, (_, i) => ({
      id: `qm_${pad(i)}`, queue: 'big', recipient_type: 'user', recipient_id: `u_${pad(i)}`, organization_id: 'org_a',
    })),
  });

  it('a queue past one page expands to every member, and its last member is one', async () => {
    const svc = service(makeEngine({ tables: bigQueue() }));
    const members = await svc.expandMembers('big', 'org_a');
    expect(members).toHaveLength(PAST_ONE_PAGE);
    expect(members.at(-1)).toBe(`u_${LAST}`);
    expect(await svc.isMember(`u_${LAST}`, 'big', 'org_a')).toBe(true);
    expect(await svc.queuesOf(`u_${LAST}`, 'org_a')).toEqual(['big']);
  });

  it('an organization past one page of queues lists its last queue for that queue\'s member', async () => {
    const tables = BASE_TABLES();
    tables.sys_queue = Array.from({ length: PAST_ONE_PAGE }, (_, i) => ({
      id: `q_${pad(i)}`, name: `queue_${pad(i)}`, label: `Queue ${i}`, organization_id: 'org_a',
    }));
    tables.sys_queue_member = [
      { id: 'qm_last', queue: `queue_${LAST}`, recipient_type: 'user', recipient_id: 'u_z', organization_id: 'org_a' },
    ];
    const svc = service(makeEngine({ tables }));
    expect(await svc.queuesOf('u_z', 'org_a')).toEqual([`queue_${LAST}`]);
    expect(await svc.hasAnyQueue('org_a')).toBe(true);
  });

  it('the queues naming a recipient are found past one page of member rows', async () => {
    const tables = BASE_TABLES();
    tables.sys_queue_member = Array.from({ length: PAST_ONE_PAGE }, (_, i) => ({
      id: `qm_${pad(i)}`, queue: `queue_${pad(i)}`, recipient_type: 'position',
      recipient_id: i === PAST_ONE_PAGE - 1 ? 'closer' : 'filler', organization_id: 'org_a',
    }));
    const svc = service(makeEngine({ tables }));
    expect(await svc.queuesNaming('position', new Set(['closer']), 'org_a')).toEqual([`queue_${LAST}`]);
  });

  it('a read that fails on its second page answers as a failed read does today, never with the first page', async () => {
    const engine = makeEngine({ tables: bigQueue() });
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (object === 'sys_queue_member' && options?.where?.$and) throw new Error('sys_queue_member page 2 unavailable');
      return find(object, options);
    };
    const warn = vi.fn();
    const svc = service(engine, { warn });

    expect(await svc.expandMembers('big', 'org_a')).toEqual([]);
    expect(await svc.isMember('u_00000', 'big', 'org_a')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/sys_queue_member read failed/);
    expect(warn.mock.calls[0][1]).toEqual({ error: 'sys_queue_member page 2 unavailable' });
  });

  it('a read that cannot vouch for completion logs its reason, not the walk\'s "refuses instead" — the queue answers nobody', async () => {
    // A full page whose last row carries no id: the walk cannot resume after it.
    const tables = bigQueue(10_000);
    delete tables.sys_queue_member.at(-1)!.id;
    const warn = vi.fn();
    const svc = service(makeEngine({ tables }), { warn });

    expect(await svc.expandMembers('big', 'org_a')).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1].error).toBe(
      "[sharing] the member rows of queue 'big' in organization 'org_a' could not be read: "
      + 'the read by id could not continue past a page (a row without an id, or a page that repeated the cursor).',
    );
  });
});

describe('[ADR-0142 D2 as amended] OwnershipQueueService — onFailedRead \'refuse\' rejects a failed read, naming it (#29604)', () => {
  const REFUSE = { onFailedRead: 'refuse' } as const;
  const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** The refusal's shape: the queue, its organization, then the read that failed, never the walk's own consequence. */
  const refusal = (queue: string, read: string) =>
    new RegExp(`^${esc(`[queue] queue '${queue}' in organization 'org_a' does not answer its members, because a read behind it failed: ${read}`)}`);

  it('⛔ a failed sys_queue row read rejects, naming it — the default still resolves the name nowhere', async () => {
    const warn = vi.fn();
    const svc = service(makeEngine({ tables: BASE_TABLES(), failOn: ['sys_queue'] }), { warn });
    const read = "the sys_queue row of queue 'billing' in organization 'org_a' could not be read: sys_queue unavailable.";
    await expect(svc.expandMembers('billing', 'org_a', REFUSE)).rejects.toThrow(refusal('billing', read));
    await expect(svc.isMember('u_e', 'billing', 'org_a', REFUSE)).rejects.toThrow(refusal('billing', read));
    expect(warn).not.toHaveBeenCalled();
    // The admission answer, unchanged: nobody, logged once.
    expect(await svc.expandMembers('billing', 'org_a')).toEqual([]);
    expect(await svc.isMember('u_e', 'billing', 'org_a')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('⛔ a failed sys_queue_member read rejects — never the declared positions alone', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: ['sys_queue_member'] }), { warn: vi.fn() });
    await expect(svc.expandMembers('support_tier1', 'org_a', { purpose: 'addressing', ...REFUSE })).rejects.toThrow(
      refusal('support_tier1', "the member rows of queue 'support_tier1' in organization 'org_a' could not be read: sys_queue_member unavailable. The caller"),
    );
    await expect(svc.isMember('u_d', 'support_tier1', 'org_a', REFUSE)).rejects.toThrow(/sys_queue_member unavailable/);
    expect(await svc.expandMembers('support_tier1', 'org_a')).toEqual(['u_a', 'u_b']);
  });

  it('⛔ a failed member-table read behind a specification rejects, naming the read and carrying the driver error as cause', async () => {
    // support_tier1 = position support_agent (u_a, u_b; its sys_member limb
    // too) + team t_night (u_a, u_d); billing = position billing_clerk (u_c) + user u_e.
    for (const [failed, queue, read] of [
      ['sys_team_member', 'support_tier1', "the members of team 't_night' could not be read: sys_team_member unavailable"],
      ['sys_user_position', 'support_tier1', "the assignments of position 'support_agent' in organization 'org_a' could not be read: sys_user_position unavailable"],
      ['sys_member', 'billing', "the holders of role 'billing_clerk' in organization 'org_a' could not be read: sys_member unavailable"],
    ] as const) {
      const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: [failed] }), { warn: vi.fn() });
      const err = await svc.expandMembers(queue, 'org_a', REFUSE).then(() => null, (e: unknown) => e as Error);
      expect(err?.message, failed).toMatch(refusal(queue, `${read}. The caller`));
      expect(err?.message, failed).not.toMatch(/refuses instead/);
      expect(((err as any)?.cause as Error)?.message, failed).toMatch(new RegExp(`${failed} unavailable`));
    }
  });

  it('isMember under refuse: true when a read that succeeded reaches the user, whichever specification failed first; a rejection when none does', async () => {
    // Position first (declared), team second (authored).
    const positionDown = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: ['sys_user_position'] }), { warn: vi.fn() });
    expect(await positionDown.isMember('u_d', 'support_tier1', 'org_a', REFUSE)).toBe(true); // the team reaches u_d after the failure
    await expect(positionDown.isMember('u_b', 'support_tier1', 'org_a', REFUSE)).rejects.toThrow(/sys_user_position unavailable/);
    await expect(positionDown.isMember('u_z', 'support_tier1', 'org_a', REFUSE)).rejects.toThrow(/sys_user_position unavailable/);

    const teamDown = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: ['sys_team_member'] }), { warn: vi.fn() });
    expect(await teamDown.isMember('u_b', 'support_tier1', 'org_a', REFUSE)).toBe(true); // the position reaches u_b before it
    await expect(teamDown.isMember('u_d', 'support_tier1', 'org_a', REFUSE)).rejects.toThrow(
      refusal('support_tier1', "whether user 'u_d' is a member of team 't_night' could not be read: sys_team_member unavailable. The caller"),
    );
    // The admission answer for the same user, unchanged.
    expect(await teamDown.isMember('u_d', 'support_tier1', 'org_a')).toBe(false);
  });

  it('facts stay facts: an empty queue is [], an unresolved name is [] / false, and healthy reads answer what the default answers', async () => {
    const svc = service(makeEngine({ declared: [...SUPPORT_DECLARED, { name: 'empty_q', label: 'Empty', members: [] }], tables: BASE_TABLES() }));
    expect(await svc.expandMembers('empty_q', 'org_a', REFUSE)).toEqual([]);
    expect(await svc.expandMembers('nowhere', 'org_a', REFUSE)).toEqual([]);
    expect(await svc.isMember('u_a', 'nowhere', 'org_a', REFUSE)).toBe(false);
    expect(await svc.expandMembers('support_tier1', 'org_a', REFUSE)).toEqual(['u_a', 'u_b', 'u_d']);
    expect(await svc.expandMembers('billing', 'org_a', REFUSE)).toEqual(['u_c', 'u_e']);
    expect(await svc.isMember('u_z', 'support_tier1', 'org_a', REFUSE)).toBe(false);
    expect(await svc.isMember('u_d', 'support_tier1', 'org_a', REFUSE)).toBe(true);
  });

  it('a refusal is not remembered: the next call, once the table reads, answers the members', async () => {
    const failOn = ['sys_team_member'];
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn }), { warn: vi.fn() });
    await expect(svc.expandMembers('support_tier1', 'org_a', REFUSE)).rejects.toThrow(/sys_team_member unavailable/);
    failOn.length = 0;
    expect(await svc.expandMembers('support_tier1', 'org_a', REFUSE)).toEqual(['u_a', 'u_b', 'u_d']);
  });

  it('a failed activation-ledger read is not a failed read under refuse either: the declared default — on — answers, logged', async () => {
    const warn = vi.fn();
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: [METADATA_ACTIVATION_TABLE] }), { warn });
    expect(await svc.expandMembers('support_tier1', 'org_a', REFUSE)).toEqual(['u_a', 'u_b', 'u_d']);
    expect(await svc.isMember('u_b', 'support_tier1', 'org_a', REFUSE)).toBe(true);
    expect(warn.mock.calls.some(([line]) => /treated as switched ON/.test(String(line)))).toBe(true);
  });

  it('a caller that asks for it is refused when the activation ledger cannot be read, whatever onFailedRead says', async () => {
    // A declared queue: whether it is itself switched on is the first thing the
    // ledger is asked. An organization's own queue has no switch, so there the
    // first question is the position among its members.
    const declared = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: [METADATA_ACTIVATION_TABLE] }), { warn: vi.fn() });
    const authored = service(makeEngine({
      tables: {
        ...BASE_TABLES(),
        sys_queue: [{ id: 'q_own', name: 'own_queue', label: 'Own', organization_id: 'org_a' }],
        sys_queue_member: [{ id: 'qm_own', queue: 'own_queue', recipient_type: 'position', recipient_id: 'support_agent', organization_id: 'org_a' }],
      },
      failOn: [METADATA_ACTIVATION_TABLE],
    }), { warn: vi.fn() });
    for (const options of [{ onFailedLedgerRead: 'refuse' }, { ...REFUSE, onFailedLedgerRead: 'refuse' }] as const) {
      const queueUnread = /queue 'support_tier1' is switched on could not be read from sys_metadata_activation/;
      await expect(declared.expandMembers('support_tier1', 'org_a', options)).rejects.toThrow(queueUnread);
      await expect(declared.isMember('nobody', 'support_tier1', 'org_a', options)).rejects.toThrow(queueUnread);
      const positionUnread = /position 'support_agent' is switched on could not be read from sys_metadata_activation/;
      await expect(authored.expandMembers('own_queue', 'org_a', options)).rejects.toThrow(positionUnread);
      await expect(authored.isMember('nobody', 'own_queue', 'org_a', options)).rejects.toThrow(positionUnread);
    }
  });

  it('queuesNaming rejects on a failed member read under refuse, and answers what it has by default', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: BASE_TABLES(), failOn: ['sys_queue_member'] }), { warn: vi.fn() });
    expect(await svc.queuesNaming('position', new Set(['support_agent']), 'org_a')).toEqual(['support_tier1']);
    await expect(svc.queuesNaming('position', new Set(['support_agent']), 'org_a', REFUSE)).rejects.toThrow(/sys_queue_member/);
  });
});

describe('[ADR-0131 D4] OwnershipQueueService.hasAnyQueue — the session payload\'s one boolean', () => {
  const ROW_ONLY = (): Record<string, Row[]> => ({
    sys_queue: [{ id: 'q1', name: 'billing', label: 'Billing', organization_id: 'org_a' }],
    [METADATA_ACTIVATION_TABLE]: [],
  });

  it('an organization with only a sys_queue row has a queue; another organization does not', async () => {
    const svc = service(makeEngine({ tables: ROW_ONLY() }));
    expect(await svc.hasAnyQueue('org_a')).toBe(true);
    expect(await svc.hasAnyQueue('org_b')).toBe(false);
  });

  it('a declared queue the ledger leaves on counts for every organization', async () => {
    const svc = service(makeEngine({ declared: SUPPORT_DECLARED, tables: { [METADATA_ACTIVATION_TABLE]: [] } }));
    expect(await svc.hasAnyQueue('org_a')).toBe(true);
    expect(await svc.hasAnyQueue('org_b')).toBe(true);
  });

  it('a declared queue switched off in the activation ledger, and no row, is no queue', async () => {
    const svc = service(makeEngine({
      declared: SUPPORT_DECLARED,
      tables: { [METADATA_ACTIVATION_TABLE]: [{ metadata_type: 'queue', name: 'support_tier1', active: false }] },
    }));
    expect(await svc.hasAnyQueue('org_a')).toBe(false);
    // The same switched-off name resolves nowhere, so the two answers agree.
    expect(await svc.resolveQueue('support_tier1', 'org_a')).toBeNull();
  });

  it('a row under a switched-off declared name is not a queue either — it resolves nowhere', async () => {
    const svc = service(makeEngine({
      declared: SUPPORT_DECLARED,
      tables: {
        sys_queue: [{ id: 'q9', name: 'support_tier1', label: 'Shadowed', organization_id: 'org_a' }],
        [METADATA_ACTIVATION_TABLE]: [{ metadata_type: 'queue', name: 'support_tier1', active: false }],
      },
    }));
    expect(await svc.resolveQueue('support_tier1', 'org_a')).toBeNull();
    expect(await svc.hasAnyQueue('org_a')).toBe(false);
  });

  it('neither a declared queue nor a row is no queue', async () => {
    const svc = service(makeEngine({ tables: { [METADATA_ACTIVATION_TABLE]: [] } }));
    expect(await svc.hasAnyQueue('org_a')).toBe(false);
  });

  it('a failed sys_queue read counts no authored queue — the same posture as resolveQueue', async () => {
    const svc = service(makeEngine({ tables: ROW_ONLY(), failOn: ['sys_queue'] }));
    expect(await svc.hasAnyQueue('org_a')).toBe(false);
    expect(await svc.resolveQueue('billing', 'org_a')).toBeNull();
  });
});

// ─── D3: the sitting-record access path ────────────────────────────────────

const TICKET_SCHEMA = {
  name: 'ticket',
  sharingModel: 'private',
  fields: { id: {}, subject: {}, owner_id: {}, queue: { ...QUEUE_FIELD_DEF } },
};
/** A declared `queue` that is the author's own field, not the platform's column. */
const AUTHOR_QUEUE_SCHEMA = {
  name: 'job',
  sharingModel: 'private',
  fields: { id: {}, owner_id: {}, queue: { type: 'text', label: 'Print queue' } },
};
const OPEN_SCHEMA = {
  name: 'idea',
  sharingModel: 'public_read_write',
  fields: { id: {}, owner_id: {}, queue: { ...QUEUE_FIELD_DEF } },
};

describe('[ADR-0142 D3] SharingService — a record sitting in a queue the caller belongs to', () => {
  let engine: ReturnType<typeof makeEngine>;
  let sharing: SharingService;
  const ctx = (userId: string, extra: Record<string, unknown> = {}) => ({ userId, tenantId: 'org_a', ...extra }) as any;

  beforeEach(() => {
    engine = makeEngine({
      declared: SUPPORT_DECLARED,
      tables: {
        ...BASE_TABLES(),
        ticket: [
          { id: 't1', owner_id: null, queue: 'support_tier1', organization_id: 'org_a' },
          { id: 't2', owner_id: 'u_z', queue: 'support_tier1', organization_id: 'org_a' },
          { id: 't3', owner_id: null, queue: 'support_tier1', organization_id: 'org_b' },
        ],
        job: [{ id: 'j1', owner_id: null, queue: 'support_tier1', organization_id: 'org_a' }],
        idea: [{ id: 'i1', owner_id: null, queue: 'support_tier1', organization_id: 'org_a' }],
        sys_record_share: [],
      },
      schemas: { ticket: TICKET_SCHEMA, job: AUTHOR_QUEUE_SCHEMA, idea: OPEN_SCHEMA, sys_record_share: { name: 'sys_record_share' } },
    });
    const queues = service(engine);
    sharing = new SharingService({ engine: engine as any, ownershipQueues: () => queues });
  });

  it('the read filter carries `owner_id IS NULL AND queue IN current_user.queues` beside the owner match', async () => {
    const filter = await sharing.buildReadFilter('ticket', ctx('u_a'));
    expect(JSON.stringify(filter)).toContain(JSON.stringify({ owner_id: null, queue: 'support_tier1' }));
  });

  it('a caller in no queue gets the owner match alone', async () => {
    const filter = await sharing.buildReadFilter('ticket', ctx('u_nobody'));
    expect(JSON.stringify(filter)).not.toContain('"queue"');
  });

  it('the guest never reaches a queue', async () => {
    const guest = { tenantId: 'org_a', principalKind: 'guest' } as any;
    expect(await sharing.callerQueues(guest)).toEqual([]);
    expect(await sharing.checkEdit('ticket', 't1', guest)).toBe('deny');
  });

  it('an author\'s own `queue` field is not the platform\'s column — no disjunct, no edit', async () => {
    const filter = await sharing.buildReadFilter('job', ctx('u_a'));
    expect(JSON.stringify(filter ?? {})).not.toContain('"queue"');
    expect(await sharing.checkEdit('job', 'j1', ctx('u_a'))).toBe('deny');
  });

  it('checkEdit allows a member on a sitting record and nobody else', async () => {
    expect(await sharing.checkEdit('ticket', 't1', ctx('u_a'))).toBe('allow');
    expect(await sharing.checkEdit('ticket', 't1', ctx('u_nobody'))).toBe('deny');
  });

  it('an owned record does not sit in its home queue — a member gets no edit through it', async () => {
    expect(await sharing.checkEdit('ticket', 't2', ctx('u_a'))).toBe('deny');
  });

  it('a record of another organization is never reached through this organization\'s queue', async () => {
    expect(await sharing.checkEdit('ticket', 't3', ctx('u_a'))).toBe('deny');
  });

  it('the basis never reaches delete', async () => {
    expect(await sharing.checkDelete('ticket', 't1', ctx('u_a'))).toBe('deny');
  });

  it('on an open OWD the basis answers allow ahead of the public abstain', async () => {
    expect(await sharing.checkEdit('idea', 'i1', ctx('u_a'))).toBe('allow');
    expect(await sharing.checkEdit('idea', 'i1', ctx('u_nobody'))).toBe('abstain');
  });

  it('with no queue service the basis fails closed', async () => {
    const bare = new SharingService({ engine: engine as any });
    expect(await bare.checkEdit('ticket', 't1', ctx('u_a'))).toBe('deny');
    expect(JSON.stringify(await bare.buildReadFilter('ticket', ctx('u_a')))).not.toContain('"queue"');
  });

  it('[#29604] control — a failed member read reaches nobody through the queue and refuses nothing: the access path keeps the default answer', async () => {
    const down = makeEngine({
      declared: SUPPORT_DECLARED,
      tables: engine._tables,
      schemas: { ticket: TICKET_SCHEMA, job: AUTHOR_QUEUE_SCHEMA, idea: OPEN_SCHEMA, sys_record_share: { name: 'sys_record_share' } },
      failOn: ['sys_team_member'],
    });
    const queues = service(down, { warn: vi.fn() });
    const s = new SharingService({ engine: down as any, ownershipQueues: () => queues });
    // u_d sits in support_tier1 only through team t_night, whose read fails: no access, and no throw.
    expect(await s.checkEdit('ticket', 't1', ctx('u_d'))).toBe('deny');
    expect(JSON.stringify(await s.buildReadFilter('ticket', ctx('u_d')) ?? {})).not.toContain('"queue"');
    // u_b sits in it through position support_agent, which reads.
    expect(await s.checkEdit('ticket', 't1', ctx('u_b'))).toBe('allow');
  });

  it('membership is resolved once per request context', async () => {
    const queuesOf = vi.fn(async () => ['support_tier1']);
    const s = new SharingService({ engine: engine as any, ownershipQueues: () => ({ queuesOf, isMember: async () => false }) });
    const c = ctx('u_a');
    await s.buildReadFilter('ticket', c);
    await s.buildReadFilter('ticket', c);
    expect(queuesOf).toHaveBeenCalledTimes(1);
  });
});

// ─── D1: the authored-table guards ─────────────────────────────────────────

describe('[ADR-0142 D1] sys_queue / sys_queue_member guards', () => {
  const engine = makeEngine();
  const queues = { isDeclaredQueueName: (n: string) => n === 'support_tier1' };
  bindQueueGuards(engine as any, queues);

  it('refuses a declared queue\'s name and a name that is not text; leaves a bad shape to the declared rule', async () => {
    // The shape is `sys_queue`'s `queue_name_shape` rule, worded in the
    // caller's locale after the hooks; `queue-name-shape.test.ts` pins it on a
    // real engine. The hook steps aside so it does not answer first in English.
    await expect(engine.fire('beforeInsert', 'sys_queue', { input: { data: { name: 'Billing Team' } } })).resolves.toBeUndefined();
    await expect(engine.fire('beforeInsert', 'sys_queue', { input: { data: { name: 42 } } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'name', code: 'invalid_format' }],
    });
    await expect(engine.fire('beforeInsert', 'sys_queue', { input: { data: { name: 'support_tier1' } } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'name', code: 'invalid_value' }],
    });
    await expect(engine.fire('beforeInsert', 'sys_queue', { input: { data: { name: 'billing' } } })).resolves.toBeUndefined();
  });

  it('an update that leaves the name alone is not re-judged', async () => {
    await expect(engine.fire('beforeUpdate', 'sys_queue', { input: { data: { label: 'X' } } })).resolves.toBeUndefined();
    await expect(engine.fire('beforeUpdate', 'sys_queue', { input: { data: { name: 'support_tier1' } } })).rejects.toBeInstanceOf(QueueValidationError);
  });

  it('a member row names its queue by machine name', async () => {
    await expect(engine.fire('beforeInsert', 'sys_queue_member', { input: { data: { queue: 'q1-id' } } })).rejects.toMatchObject({ fields: [{ field: 'queue' }] });
    await expect(engine.fire('beforeInsert', 'sys_queue_member', { input: { data: { queue: 'billing' } } })).resolves.toBeUndefined();
  });

  it('re-binding replaces, never stacks', () => {
    const before = engine.hooks.filter((h) => h.packageId === QUEUE_GUARD_PACKAGE).length;
    bindQueueGuards(engine as any, queues);
    expect(engine.hooks.filter((h) => h.packageId === QUEUE_GUARD_PACKAGE).length).toBe(before);
  });

  it('a boot report names every authored row a declaration now shadows', async () => {
    const e = makeEngine({ tables: { sys_queue: [{ name: 'support_tier1', organization_id: 'org_a' }, { name: 'billing', organization_id: 'org_a' }] } });
    const error = vi.fn();
    await reportShadowedAuthoredQueues(e as any, queues, { error } as any);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][1]).toEqual({ queue: 'support_tier1', organization: 'org_a' });
  });
});

// ─── D7: the queue-recipient recompute ─────────────────────────────────────

describe('[ADR-0142 D7] queue-recipient rules recompute on a queue-membership write', () => {
  function ruleService() {
    return {
      listEveryRule: vi.fn(async ({ recipientType, recipientIds }: RuleSelection) => [
        { id: 'r1', name: 'tier1_reads', recipient_type: 'queue', recipient_id: 'support_tier1' },
        { id: 'r2', name: 'billing_reads', recipient_type: 'queue', recipient_id: 'billing' },
        { id: 'r3', name: 'team_reads', recipient_type: 'team', recipient_id: 'support_tier1' },
      ].filter((r) => r.recipient_type === recipientType && (recipientIds?.has(r.recipient_id) ?? true)) as any[]),
      revokeRuleGrantsForRetiredRecipients: vi.fn(async () => 0),
      evaluateRule: vi.fn(async () => ({})),
    };
  }

  it('revokes synchronously and re-grants on the shared queue, for the queue-recipient rules naming the queue only', async () => {
    const svc = ruleService();
    await recomputeQueueRecipientRules(svc, new Set(['support_tier1']), undefined, { object: 'sys_queue_member', event: 'afterInsert' });
    expect(svc.revokeRuleGrantsForRetiredRecipients).toHaveBeenCalledTimes(1);
    expect((svc.revokeRuleGrantsForRetiredRecipients.mock.calls[0] as any[])[0]).toMatchObject({ id: 'r1' });
    await ruleRegrantQueue.whenIdle();
    expect(svc.evaluateRule).toHaveBeenCalledWith('r1', expect.anything());
    expect(svc.evaluateRule).toHaveBeenCalledTimes(1);
  });

  it('one queued pass serves two recomputes of a rule, and refuses an unreadable ledger when either asked it to', async () => {
    const svc = ruleService();
    const [rule] = await svc.listEveryRule({ recipientType: 'queue' });
    const source = { cause: 'test', object: 'sys_queue_member', event: 'afterInsert' };
    // Hold the shared queue, so both recomputes meet the same pending pass.
    let release!: () => void;
    ruleRegrantQueue.enqueue(() => new Promise<void>((resolve) => { release = resolve; }), () => {});
    await recomputeRuleRecipients(svc, [rule], undefined, source, { onFailedLedgerRead: 'refuse' });
    await recomputeRuleRecipients(svc, [rule], undefined, source);
    await recomputeRuleRecipients(svc, [rule], undefined, source, { onFailedLedgerRead: 'on' });
    release();
    await ruleRegrantQueue.whenIdle();
    expect(svc.evaluateRule).toHaveBeenCalledTimes(1);
    expect(svc.evaluateRule).toHaveBeenCalledWith('r1', expect.anything(), { onFailedLedgerRead: 'refuse' });
  });

  it('a member-row write recomputes the queue before and after the write', async () => {
    const engine = makeEngine();
    const svc = ruleService();
    bindQueueRecipientRecompute(engine as any, svc);
    await engine.fire('afterUpdate', 'sys_queue_member', {
      previous: { queue: 'support_tier1' },
      result: { queue: 'billing' },
      input: { data: { queue: 'billing' } },
    });
    const revoked = svc.revokeRuleGrantsForRetiredRecipients.mock.calls.map((c: any[]) => c[0].id).sort();
    expect(revoked).toEqual(['r1', 'r2']);
    await ruleRegrantQueue.whenIdle();
  });

  it('a failing recompute never fails the operator\'s write', async () => {
    const engine = makeEngine();
    const warn = vi.fn();
    bindQueueRecipientRecompute(engine as any, {
      listEveryRule: async () => { throw new Error('down'); },
      revokeRuleGrantsForRetiredRecipients: async () => 0,
      evaluateRule: async () => ({}),
    }, { warn });
    await expect(engine.fire('afterDelete', 'sys_queue', { previous: { name: 'billing' } })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('a declared queue switched in the activation ledger recomputes the rules naming it; other ledger rows do not', async () => {
    const engine = makeEngine();
    const svc = ruleService();
    bindQueueRecipientRecompute(engine as any, svc);
    // The update patch carries no type or name: they come from the pre-image.
    await engine.fire('afterUpdate', METADATA_ACTIVATION_TABLE, {
      previous: { id: 'a1', metadata_type: 'queue', name: 'support_tier1', active: true },
      result: { id: 'a1', active: false },
      input: { data: { active: false } },
    });
    expect(svc.revokeRuleGrantsForRetiredRecipients.mock.calls.map((c: any[]) => c[0].id)).toEqual(['r1']);
    await engine.fire('afterInsert', METADATA_ACTIVATION_TABLE, {
      result: { metadata_type: 'sharing_rule', name: 'support_tier1', active: false },
    });
    expect(svc.revokeRuleGrantsForRetiredRecipients).toHaveBeenCalledTimes(1);
    await ruleRegrantQueue.whenIdle();
  });
});

// ─── ADR-0142 D5: an organization's own assignment rules, judged on save ─────

describe('[ADR-0142 D5] the sys_assignment_rule save guard', () => {
  const DECLARED_RULES = [{ name: 'ticket_intake', object: 'ticket', entries: [] }];
  const SCHEMAS: Record<string, any> = {
    ticket: { name: 'ticket', fields: {} }, // an owned object: the platform injects the queue column
    catalog: { name: 'catalog', ownership: 'org', fields: {} }, // no owner, so no queue column
    sys_member: { name: 'sys_member', fields: {} },
    sys_user: { name: 'sys_user', fields: {} },
  };
  let engine: ReturnType<typeof makeEngine>;

  beforeEach(() => {
    engine = makeEngine({
      schemas: SCHEMAS,
      tables: {
        sys_member: [
          { id: 'm1', user_id: 'u_lead', organization_id: 'org_a' },
          { id: 'm2', user_id: 'u_banned', organization_id: 'org_a' },
          { id: 'm3', user_id: 'u_elsewhere', organization_id: 'org_b' },
        ],
        sys_user: [{ id: 'u_lead' }, { id: 'u_banned', banned: true }, { id: 'u_elsewhere' }],
      },
    });
    const listItems = engine.registry.listItems;
    engine.registry.listItems = (type: string) => (type === 'assignment_rule' ? DECLARED_RULES : listItems(type));
    bindAssignmentRuleGuards(engine as any);
  });

  const valid = (extra: Row = {}): Row => ({
    name: 'vip_tickets', label: 'VIP tickets', object_name: 'ticket', criteria: 'record.priority == "high"',
    recipient_type: 'queue', recipient_id: 'vip', ...extra,
  });
  const save = (data: Row, session: Row | null = { organizationId: 'org_a' }) =>
    engine.fire('beforeInsert', 'sys_assignment_rule', { input: { data }, ...(session ? { session } : {}) });
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (err) {
      return err as AssignmentRuleValidationError;
    }
    throw new Error('expected the save to be refused');
  };

  it('a well-formed rule saves, queue or member target, with or without a strategy', async () => {
    await expect(save(valid())).resolves.toBeUndefined();
    await expect(save(valid({ recipient_type: 'user', recipient_id: 'u_lead' }))).resolves.toBeUndefined();
    await expect(save(valid({ strategy: 'least_loaded', load: 'record.status != "closed"' }))).resolves.toBeUndefined();
    await expect(save(valid({ criteria: null, strategy: 'round_robin' }))).resolves.toBeUndefined();
  });

  it('refuses a declared rule\'s name — one name, one rule — and a name that is not a machine name', async () => {
    const taken = await refusal(save(valid({ name: 'ticket_intake' })));
    expect(taken).toBeInstanceOf(AssignmentRuleValidationError);
    expect(taken).toMatchObject({ code: 'VALIDATION_FAILED', name: 'ValidationError', fields: [{ field: 'name', code: 'invalid_value' }] });
    // A text name of the wrong shape is the declared `assignment_rule_name_shape`
    // rule's, worded in the caller's language after this hook (the real-engine
    // pins below); the hook refuses only a name that is not text.
    await expect(save(valid({ name: 'VIP Tickets' }))).resolves.toBeUndefined();
    expect((await refusal(save(valid({ name: 42 })))).fields).toEqual([expect.objectContaining({ field: 'name', code: 'invalid_format' })]);
  });

  it('refuses an object that does not exist, and one whose records have no owner to set', async () => {
    expect((await refusal(save(valid({ object_name: 'tickets' })))).fields).toEqual([expect.objectContaining({ field: 'object_name', code: 'reference_not_found' })]);
    expect((await refusal(save(valid({ object_name: 'catalog' })))).fields).toEqual([expect.objectContaining({ field: 'object_name', code: 'invalid_value' })]);
  });

  it('refuses the entry shapes the stack schema refuses for a declared entry', async () => {
    expect((await refusal(save(valid({ recipient_type: 'user', recipient_id: 'u_lead', strategy: 'round_robin' })))).fields)
      .toEqual([expect.objectContaining({ field: 'strategy' })]);
    expect((await refusal(save(valid({ strategy: 'least_loaded' })))).fields).toEqual([expect.objectContaining({ field: 'load' })]);
    expect((await refusal(save(valid({ load: 'record.status != "closed"' })))).fields).toEqual([expect.objectContaining({ field: 'load' })]);
    expect((await refusal(save(valid({ recipient_id: 'VIP Queue' })))).fields).toEqual([expect.objectContaining({ field: 'recipient_id' })]);
    expect((await refusal(save(valid({ recipient_type: 'team' })))).fields).toEqual([expect.objectContaining({ field: 'recipient_type' })]);
  });

  it('refuses a condition or an open-work expression the engine\'s CEL paths cannot compile', async () => {
    expect((await refusal(save(valid({ criteria: 'record.priority == (' })))).fields).toEqual([expect.objectContaining({ field: 'criteria', code: 'invalid_value' })]);
    expect((await refusal(save(valid({ strategy: 'least_loaded', load: 'size(record.subject) > 3' })))).fields)
      .toEqual([expect.objectContaining({ field: 'load', code: 'invalid_value' })]);
  });

  it('refuses a user target who is not an active member of the rule\'s organization', async () => {
    expect((await refusal(save(valid({ recipient_type: 'user', recipient_id: 'u_elsewhere' })))).fields)
      .toEqual([expect.objectContaining({ field: 'recipient_id', code: 'reference_not_found' })]);
    expect((await refusal(save(valid({ recipient_type: 'user', recipient_id: 'u_banned' })))).fields)
      .toEqual([expect.objectContaining({ field: 'recipient_id', code: 'reference_user_banned' })]);
    // The same user saves in the organization they are a member of.
    await expect(save(valid({ recipient_type: 'user', recipient_id: 'u_elsewhere' }), { organizationId: 'org_b' })).resolves.toBeUndefined();
  });

  it('refuses a rule that would land in no organization', async () => {
    expect((await refusal(save(valid(), null))).fields).toEqual([expect.objectContaining({ field: 'organization_id', code: 'required' })]);
    await expect(save(valid({ organization_id: 'org_a' }), null)).resolves.toBeUndefined();
  });

  it('names every field at fault in one refusal', async () => {
    const err = await refusal(save(valid({ name: 'ticket_intake', object_name: 'catalog', criteria: 'record.x == (' })));
    expect(err.fields.map((f) => f.field).sort()).toEqual(['criteria', 'name', 'object_name']);
  });

  it('an update is judged on the merged row when it touches a judged column, and not re-judged otherwise', async () => {
    const previous = { id: 'r1', organization_id: 'org_a', ...valid({ recipient_type: 'user', recipient_id: 'u_lead' }) };
    const update = (data: Row) => engine.fire('beforeUpdate', 'sys_assignment_rule', { input: { data }, previous, session: { organizationId: 'org_a' } });
    await expect(update({ label: 'Renamed', active: false, sort_order: 3 })).resolves.toBeUndefined();
    expect((await refusal(update({ recipient_id: 'u_elsewhere' }))).fields).toEqual([expect.objectContaining({ field: 'recipient_id' })]);
    // The merged row carries the pre-image's user target, so a strategy alone is refused.
    expect((await refusal(update({ strategy: 'round_robin' }))).fields).toEqual([expect.objectContaining({ field: 'strategy' })]);
  });

  it('a membership read that fails refuses the save, saying it could not judge — never a pass', async () => {
    const failing = makeEngine({ schemas: SCHEMAS, failOn: ['sys_member'] });
    bindAssignmentRuleGuards(failing as any);
    await expect(failing.fire('beforeInsert', 'sys_assignment_rule', {
      input: { data: valid({ recipient_type: 'user', recipient_id: 'u_lead' }) }, session: { organizationId: 'org_a' },
    })).rejects.toThrow(/could not be read, so the assignment rule cannot be judged and is not saved/);
  });

  it('re-binding replaces, never stacks', () => {
    const before = engine.hooks.filter((h) => h.packageId === ASSIGNMENT_RULE_GUARD_PACKAGE).length;
    expect(before).toBe(2);
    bindAssignmentRuleGuards(engine as any);
    expect(engine.hooks.filter((h) => h.packageId === ASSIGNMENT_RULE_GUARD_PACKAGE).length).toBe(before);
  });

  it('a boot report names every authored rule a declaration now shadows, at error', async () => {
    engine._tables.sys_assignment_rule = [
      { id: 'r1', name: 'ticket_intake', organization_id: 'org_a' },
      { id: 'r2', name: 'vip_tickets', organization_id: 'org_a' },
    ];
    const logger = { warn: vi.fn(), error: vi.fn() };
    await reportShadowedAuthoredAssignmentRules(engine as any, logger);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatch(/assignment rule 'ticket_intake' is shadowed/);
    expect(logger.error.mock.calls[0][1]).toEqual({ rule: 'ticket_intake', organization: 'org_a' });
  });
});

// ─── The assignment-rule name refused in the caller's language (real engine) ─

/**
 * The SHAPE of a `sys_assignment_rule` name is the declared
 * `assignment_rule_name_shape` rule, which the engine words in the caller's
 * locale from the bundle's `_validations` entry, as `sys_queue`'s
 * `queue_name_shape` is (`queue-name-shape.test.ts`). These pins run on a REAL
 * engine (ObjectQL + SqlDriver over in-memory SQLite) with the shipped object,
 * the shipped bundle and the real guard: a hook-only double cannot show which
 * of the two answers, and the hook answering first in English is the defect.
 */
describe('sys_assignment_rule: the name is refused in the caller\'s language (real engine)', () => {
  const ORG = 'org_qa';
  const SYS = { isSystem: true, userId: 'usr_admin' } as const;
  const Ticket = ObjectSchema.create({ name: 'ticket', label: 'Ticket', fields: { subject: Field.text({ label: 'Subject' }) } });
  const open: ObjectQL[] = [];
  afterEach(async () => {
    while (open.length) {
      try { await open.pop()?.destroy(); } catch { /* noop */ }
    }
  });

  async function boot(): Promise<ObjectQL> {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    const engine = new ObjectQL();
    open.push(engine);
    engine.registerDriver(driver as never, true);
    await engine.init();
    for (const def of [SysOrganization, SysAssignmentRule, Ticket]) {
      engine.registry.registerObject(def as never, 'plugin-sharing', 'sys');
    }
    await engine.syncSchemas();
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(SharingTranslations)) {
      i18n.loadTranslations(locale, data as Record<string, unknown>);
    }
    engine.setI18nService(i18n as never);
    bindAssignmentRuleGuards(engine as never);
    await engine.insert('sys_organization', { id: ORG, name: 'QA Org', slug: 'qa-org' }, { context: SYS } as never);
    return engine;
  }

  const create = (engine: ObjectQL, name: string, locale: string) =>
    engine.insert(
      'sys_assignment_rule',
      { organization_id: ORG, name, label: 'Web leads', object_name: 'ticket', recipient_type: 'queue', recipient_id: 'vip' },
      { context: { ...SYS, locale } } as never,
    );

  /** The `name` entry of a `VALIDATION_FAILED` refusal, which a door answers `400` (`validationFailureDetails`). */
  function nameFinding(err: any): { field: string; code: string; message: string } {
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(validationFailureDetails(err)?.code).toBe('VALIDATION_FAILED');
    const finding = (err.fields ?? []).find((f: any) => f.field === 'name');
    expect(finding).toBeDefined();
    return finding;
  }

  it('zh-CN: a name that is not a machine name answers in Chinese, and writes nothing', async () => {
    const engine = await boot();
    const finding = nameFinding(await create(engine, '网站线索', 'zh-CN').catch((e) => e));
    expect(finding.code).toBe('invalid_format');
    expect(finding.message.startsWith('名称须以小写字母开头')).toBe(true);
    expect(await engine.find('sys_assignment_rule', { where: {}, context: SYS } as never)).toEqual([]);
  });

  it('en: the same create answers in English', async () => {
    const engine = await boot();
    const finding = nameFinding(await create(engine, 'Web Leads', 'en').catch((e) => e));
    expect(finding.code).toBe('invalid_format');
    expect(finding.message.startsWith('The name must start with a lowercase letter')).toBe(true);
  });

  it('a machine name saves', async () => {
    const engine = await boot();
    await expect(create(engine, 'route_web_leads', 'zh-CN')).resolves.toMatchObject({ name: 'route_web_leads' });
  });
});

// ─── "Which objects use queues?" ─────────────────────────────────────────────

// [#34602] The per-object answer `/auth/me/permissions` carries as
// `objectsUsingQueues`: the objects an active assignment rule routes into a
// queue, over the objects that carry the queue column with storage behind it.
// [#40241, ruling 7667253987] Rules only: no object's records are read to ask
// whether one sits in a queue now (that half of #34602's union is gone).
describe('[#34602] OwnershipQueueService.objectsUsingQueues — the per-object queue answer', () => {
  /** `ownership` absent = the default `user` tier, which carries `owner_id` and `queue`. */
  const OBJECTS = [
    { name: 'crm_case', fields: {} },
    { name: 'crm_lead', fields: {} },
    { name: 'crm_opportunity', fields: {} },
    { name: 'crm_product', ownership: 'org', fields: {} },
  ];
  const RULE_SCHEMA = { sys_assignment_rule: { name: 'sys_assignment_rule' } };

  function engineWith(opts: {
    rows?: Record<string, Row[]>;
    declaredRules?: Row[];
    ruleRows?: Row[];
    ledger?: Row[];
    withRuleObject?: boolean;
    failOn?: string[];
    objects?: Row[];
  } = {}) {
    const engine = makeEngine({
      tables: {
        ...(opts.rows ?? {}),
        sys_assignment_rule: opts.ruleRows ?? [],
        [METADATA_ACTIVATION_TABLE]: opts.ledger ?? [],
      },
      schemas: opts.withRuleObject === false ? {} : RULE_SCHEMA,
      failOn: opts.failOn,
    });
    const listItems = engine.registry.listItems;
    const reads: string[] = [];
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      reads.push(object);
      return find(object, options);
    };
    return Object.assign(engine, {
      reads,
      registry: {
        ...engine.registry,
        listItems: (type: string) => (type === 'assignment_rule' ? (opts.declaredRules ?? []) : listItems(type)),
        getAllObjects: () => opts.objects ?? OBJECTS,
      },
    });
  }

  const QUEUE_RULE = (name: string, object: string) => ({ name, object, entries: [{ name: 'e', assignTo: { type: 'queue', value: 'q' } }] });
  const ORG_QUEUE_ROW = (name: string, object: string, organization_id = 'org_a') =>
    ({ id: `r_${name}`, name, object_name: object, recipient_type: 'queue', recipient_id: 'q', active: true, organization_id });

  it('no rule: no object uses queues, and no business object is read', async () => {
    const engine = engineWith();
    expect(await service(engine).objectsUsingQueues('org_a')).toEqual([]);
    expect(engine.reads).toEqual(['sys_assignment_rule']);
  });

  it('[ruling 7667253987] a record sitting in a queue with no rule behind it does not name its object, and the object is never read', async () => {
    // The accepted cost of rules only: a record moved into a queue by hand,
    // on an object no assignment rule routes into a queue, leaves the
    // object's "In a queue" filter hidden.
    const rows = { crm_case: [{ id: 'c1', owner_id: null, queue: 'case_intake', organization_id: 'org_a' }] };
    const engine = engineWith({ rows });
    expect(await service(engine).objectsUsingQueues('org_a')).toEqual([]);
    expect(engine.reads).not.toContain('crm_case');
  });

  it('a declared rule routing into a queue names its object; the ledger switching it off drops it', async () => {
    const declaredRules = [{
      name: 'lead_intake', object: 'crm_lead',
      entries: [{ name: 'all', assignTo: { type: 'queue', value: 'lead_desk' }, strategy: 'round_robin' }],
    }];
    const engine = engineWith({ declaredRules });
    expect(await service(engine).objectsUsingQueues('org_a')).toEqual(['crm_lead']);
    expect(engine.reads.sort()).toEqual([METADATA_ACTIVATION_TABLE, 'sys_assignment_rule'].sort());
    const off = engineWith({ declaredRules, ledger: [{ metadata_type: 'assignment_rule', name: 'lead_intake', active: false }] });
    expect(await service(off).objectsUsingQueues('org_a')).toEqual([]);
  });

  it('a declared rule that assigns to a user, or is `active: false`, routes nothing into a queue — and costs no ledger read', async () => {
    const declaredRules = [
      { name: 'to_user', object: 'crm_lead', entries: [{ name: 'e', assignTo: { type: 'user', value: 'u1' } }] },
      { name: 'paused', object: 'crm_case', active: false, entries: [{ name: 'e', assignTo: { type: 'queue', value: 'q' } }] },
    ];
    const engine = engineWith({ declaredRules });
    expect(await service(engine).objectsUsingQueues('org_a')).toEqual([]);
    expect(engine.reads).not.toContain(METADATA_ACTIVATION_TABLE);
  });

  it('an organization\'s own queue rule names its object for that organization only; an inactive or shadowed row does not', async () => {
    const ruleRows = [
      { id: 'r1', name: 'opp_desk', object_name: 'crm_opportunity', recipient_type: 'queue', recipient_id: 'q', active: true, organization_id: 'org_a' },
      { id: 'r2', name: 'case_off', object_name: 'crm_case', recipient_type: 'queue', recipient_id: 'q', active: false, organization_id: 'org_a' },
      { id: 'r3', name: 'lead_user', object_name: 'crm_lead', recipient_type: 'user', recipient_id: 'u1', active: true, organization_id: 'org_a' },
      { id: 'r4', name: 'lead_intake', object_name: 'crm_lead', recipient_type: 'queue', recipient_id: 'q', active: true, organization_id: 'org_a' },
    ];
    // `lead_intake` is a declared rule's name, here assigning to a user: one name is one rule, the declared one.
    const declaredRules = [{ name: 'lead_intake', object: 'crm_lead', entries: [{ name: 'e', assignTo: { type: 'user', value: 'u1' } }] }];
    expect(await service(engineWith({ ruleRows, declaredRules })).objectsUsingQueues('org_a')).toEqual(['crm_opportunity']);
    expect(await service(engineWith({ ruleRows, declaredRules })).objectsUsingQueues('org_b')).toEqual([]);
  });

  it('both halves together: a declared and an organization rule each name their object, ordered by name; a hand-parked object beside them does not', async () => {
    const declaredRules = [QUEUE_RULE('lead_intake', 'crm_lead')];
    const ruleRows = [ORG_QUEUE_ROW('opp_desk', 'crm_opportunity')];
    const rows = { crm_case: [{ id: 'c1', owner_id: '', queue: 'case_intake', organization_id: 'org_a' }] };
    expect(await service(engineWith({ rows, declaredRules, ruleRows })).objectsUsingQueues('org_a')).toEqual(['crm_lead', 'crm_opportunity']);
  });

  it('a rule naming an object without the queue column names nothing', async () => {
    const declaredRules = [QUEUE_RULE('products', 'crm_product')];
    expect(await service(engineWith({ declaredRules })).objectsUsingQueues('org_a')).toEqual([]);
  });

  it('a stack without sys_assignment_rule reads no organization rules', async () => {
    const engine = engineWith({ withRuleObject: false });
    expect(await service(engine).objectsUsingQueues('org_a')).toEqual([]);
    expect(engine.reads).toEqual([]);
  });

  it('a failed read of the organization\'s rules contributes no routed object, logged once', async () => {
    const warn = vi.fn();
    const ruleRows = [ORG_QUEUE_ROW('opp_desk', 'crm_opportunity')];
    const svc = service(engineWith({ ruleRows, failOn: ['sys_assignment_rule'] }), { warn });
    expect(await svc.objectsUsingQueues('org_a')).toEqual([]);
    expect(await svc.objectsUsingQueues('org_a')).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/sys_assignment_rule read failed/);
  });

  it('a failed ledger read reads the declared rule as switched on, logged once — the organization\'s rules still answer', async () => {
    const warn = vi.fn();
    const declaredRules = [QUEUE_RULE('lead_intake', 'crm_lead')];
    const ruleRows = [ORG_QUEUE_ROW('opp_desk', 'crm_opportunity')];
    const svc = service(engineWith({ declaredRules, ruleRows, failOn: [METADATA_ACTIVATION_TABLE] }), { warn });
    expect(await svc.objectsUsingQueues('org_a')).toEqual(['crm_lead', 'crm_opportunity']);
    expect(await svc.objectsUsingQueues('org_a')).toEqual(['crm_lead', 'crm_opportunity']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/read failed — 'assignment_rule' items treated as switched ON/);
  });

  it('no engine: no object', async () => {
    expect(await new OwnershipQueueService({ engine: () => null }).objectsUsingQueues('org_a')).toEqual([]);
  });

  // [#40241] `/auth/me/permissions` waits on this answer, and the console's
  // first screen waits on that body. The #39930 method: every read is held a
  // fixed delay, and a round opens when a read starts with no other read in
  // flight. Before ruling 7667253987 the answer read every object carrying the
  // queue column, eight at a time, so rounds grew as ceil(N / 8); now the
  // ledger read and the organization's rule read share one round whatever N
  // is. Exact on purpose: a read that serializes, or one per object, turns
  // this red.
  describe('[#40241] store rounds', () => {
    function roundCounter(engine: { find: (object: string, options?: any) => Promise<any> }) {
      const rounds: string[][] = [];
      let inFlight = 0;
      const find = engine.find;
      engine.find = async (object: string, options?: any) => {
        if (inFlight === 0) rounds.push([]);
        rounds[rounds.length - 1].push(object);
        inFlight += 1;
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return await find(object, options);
        } finally {
          inFlight -= 1;
        }
      };
      return rounds;
    }

    it('1, 20 and 80 queue objects: the same one round of the same two reads, the same answer shape', async () => {
      const seen: Array<{ objects: number; rounds: string[][]; answer: string[] }> = [];
      for (const n of [1, 20, 80]) {
        const objects = Array.from({ length: n }, (_, i) => ({ name: `obj_${String(i).padStart(2, '0')}`, fields: {} }));
        const last = objects[n - 1].name;
        // A record sits in a queue on every object: none of them is read for it.
        const rows = Object.fromEntries(objects.map((o) => [o.name, [{ id: `${o.name}_1`, owner_id: null, queue: 'q', organization_id: 'org_a' }]]));
        const engine = engineWith({
          objects, rows,
          declaredRules: [QUEUE_RULE('declared_desk', 'obj_00')],
          ruleRows: [ORG_QUEUE_ROW('org_desk', last)],
        });
        const rounds = roundCounter(engine);
        seen.push({ objects: n, rounds, answer: await service(engine).objectsUsingQueues('org_a') });
      }
      // Rounds and reads per N, side by side: flat, not ceil(N / 8).
      expect(seen.map(({ objects, rounds }) => ({ objects, rounds: rounds.length, reads: rounds.flat().length }))).toEqual([
        { objects: 1, rounds: 1, reads: 2 },
        { objects: 20, rounds: 1, reads: 2 },
        { objects: 80, rounds: 1, reads: 2 },
      ]);
      for (const { objects, rounds, answer } of seen) {
        expect({ objects, rounds: rounds.map((r) => [...r].sort()) }).toEqual({
          objects, rounds: [[METADATA_ACTIVATION_TABLE, 'sys_assignment_rule'].sort()],
        });
        expect(answer).toEqual([...new Set(['obj_00', `obj_${String(objects - 1).padStart(2, '0')}`])]);
      }
    });
  });
});

// ─── [#44539] The recompute reads the stored row (real engine) ───────────────

describe('[#44539] queue-recipient recompute acts on the stored rows, whatever an app\'s hook answers (real engine)', () => {
  const open: ObjectQL[] = [];
  afterEach(async () => {
    while (open.length) await open.pop()?.destroy();
  });

  it.each([1, 100, 1_000_000])('member rows and activation-ledger rows, at priority %s', async (priority) => {
    const engine = new ObjectQL();
    open.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true);
    await engine.init();
    const plain = (name: string, fields: Record<string, unknown>) => ({ name, label: name, tenancy: { enabled: false }, fields });
    const text = { type: 'text' };
    engine.registry.registerObject(plain('sys_queue_member', { queue: text }) as never, 'test');
    engine.registry.registerObject(plain(METADATA_ACTIVATION_TABLE, { metadata_type: text, name: text, active: { type: 'boolean' } }) as never, 'test');
    await engine.syncSchemas();

    const asked: string[][] = [];
    bindQueueRecipientRecompute(engine as never, {
      listEveryRule: async ({ recipientIds }: RuleSelection) => { asked.push([...(recipientIds ?? [])].sort()); return []; },
      revokeRuleGrantsForRetiredRecipients: async () => 0,
      evaluateRule: async () => ({}),
    } as never);
    const hook = (c: any): void => {
      const said = { queue: 'answer', name: 'answer', metadata_type: 'answer' };
      if (c.event !== 'afterDelete') c.result = { ...c.result, ...said };
      if (c.previous) Object.assign(c.previous, said);
    };
    for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
      for (const object of ['sys_queue_member', METADATA_ACTIVATION_TABLE]) engine.registerHook(event, hook, { object, priority });
    }

    await engine.insert('sys_queue_member', { id: 'm', queue: 'tier1' });
    await engine.update('sys_queue_member', { id: 'm', queue: 'tier2' });
    await engine.delete('sys_queue_member', { where: { id: 'm' } });
    expect(asked.splice(0)).toEqual([['tier1'], ['tier1', 'tier2'], ['tier2']]);

    await engine.insert(METADATA_ACTIVATION_TABLE, { id: 'a', metadata_type: 'queue', name: 'tier1', active: true });
    await engine.update(METADATA_ACTIVATION_TABLE, { id: 'a', active: false });
    await engine.delete(METADATA_ACTIVATION_TABLE, { where: { id: 'a' } });
    expect(asked).toEqual([['tier1'], ['tier1'], ['tier1']]);
  });
});
