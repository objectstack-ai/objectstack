// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A pass that wrote grants reads the rule, its people and its records again,
 * and withdraws what the rule no longer gives; and a change that ends access,
 * made inside a transaction, withdraws again after its commit.
 *
 * Real `ObjectQL`, real `SqlDriver`, the plugin's own hooks
 * (`__tests__/rule-pass.testkit.ts`). The SQLite cells always run, on a database file so
 * that a second server can open it. The PostgreSQL cells need
 * `OS_TEST_POSTGRES_URL`; the cells where a transaction is open on one
 * connection while another writes run there alone. CI sets it in the `Temporal
 * Conformance (live PG + MySQL)` job; without it they are named skips.
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScopedContext, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import {
  DEAL, IN_ORG, ORG, ORG_B, POSITION, SYSTEM, bootServer, deferred, freshModules, type Server, type SharingModules,
} from './__tests__/rule-pass.testkit.js';

const PG = process.env.OS_TEST_POSTGRES_URL;
/** This file's own schema on the shared live server. */
const SCHEMA = `os_lv_${createHash('sha256').update(String(expect.getState().testPath)).digest('hex').slice(0, 24)}`;

const RULE = 'srule_won';
const PERSON = 'u_ann';
const ASSIGNMENT = 'up_ann';
const DECLARED: DeclaredSharingRule = {
  name: 'declared_won', label: 'Won', description: null, object: DEAL, criteria: { stage: 'won' },
  recipientType: 'position', recipientId: POSITION, accessLevel: 'read', active: true,
} as DeclaredSharingRule;

const open: SqlDriver[] = [];
const dirs: string[] = [];
/** Lets a transaction a test holds open end. */
const held: Array<() => void> = [];
afterEach(async () => {
  while (held.length) held.pop()!();
  while (open.length) await open.pop()?.disconnect?.();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const own: SharingModules = await freshModules();
/** A second copy of the plugin's modules, so a second re-grant queue. */
const second = async (): Promise<SharingModules> => {
  vi.resetModules();
  return freshModules();
};

type Options = { declared?: DeclaredSharingRule[]; organizations?: string[]; rule?: Record<string, unknown> | null };

/** One database holding two won deals, one rule for the position, and one holder of it. */
async function world(live: boolean, options: Options = {}) {
  let config: Record<string, unknown>;
  if (live) {
    const admin = new SqlDriver({ client: 'pg', connection: PG } as never);
    await admin.execute(`drop schema if exists "${SCHEMA}" cascade`);
    await admin.execute(`create schema "${SCHEMA}"`);
    await admin.disconnect();
    config = { client: 'pg', connection: PG, searchPath: [SCHEMA], pool: { min: 0, max: 8 } };
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'os-rule-pass-'));
    dirs.push(dir);
    config = { client: 'better-sqlite3', connection: { filename: join(dir, 'app.db') }, useNullAsDefault: true };
  }
  const server = async (modules: SharingModules): Promise<Server> => {
    const s = await bootServer(config, modules, options);
    open.push(s.driver);
    return s;
  };
  const a = await server(own);
  const seed = (object: string, row: Record<string, unknown>) => a.driver.create(object, { organization_id: ORG, ...row } as never);
  for (const id of ['d1', 'd2']) await seed(DEAL, { id, stage: 'won', owner_id: 'u_owner', helper: PERSON });
  if (options.rule !== null) {
    await seed('sys_sharing_rule', {
      id: RULE, name: 'won', label: 'Won', object_name: DEAL, criteria_json: JSON.stringify({ stage: 'won' }),
      recipient_type: 'position', recipient_id: POSITION, access_level: 'edit', active: true, managed_by: 'admin',
      customized: false, ...options.rule,
    });
  }
  await seed('sys_user_position', { id: ASSIGNMENT, user_id: PERSON, position: POSITION });
  /** `record:person:level` of every rule grant, sorted. */
  const grants = async (): Promise<string[]> =>
    ((await a.driver.find('sys_record_share', {} as never)) as Array<Record<string, unknown>>)
      .filter((r) => r.source === 'rule')
      .map((r) => `${r.record_id}:${r.recipient_id}:${r.access_level}`)
      .sort();
  a.reads.length = 0;
  return { a, seed, grants, otherServer: async () => server(await second()) };
}
type World = Awaited<ReturnType<typeof world>>;

const unassign = (s: Server) => s.ql.delete('sys_user_position', { where: { id: ASSIGNMENT }, context: IN_ORG } as never);
const editDeal = (s: Server, id: string, stage = 'lost') => s.ql.update(DEAL, { id, stage }, { context: IN_ORG } as never);
const editRule = (s: Server, patch: Record<string, unknown>) =>
  s.ql.update('sys_sharing_rule', { id: RULE, ...patch }, { context: IN_ORG } as never);
const deleteRule = (s: Server) => s.ql.delete('sys_sharing_rule', { where: { id: RULE }, context: IN_ORG } as never);
const switchOff = (s: Server, type: string, name: string) =>
  s.ql.insert('sys_metadata_activation', { metadata_type: type, name, active: false }, { context: SYSTEM } as never);

/** The two passes, each started by what starts it in the plugin. */
const wholeRule = (s: Server) => s.rules.evaluateRule(RULE, SYSTEM);
const perRecord = (s: Server) => s.ql.insert(DEAL, { id: 'd3', stage: 'won', owner_id: 'u_owner', organization_id: ORG }, { context: IN_ORG } as never);

const settled = async (...servers: Server[]) => { for (const s of servers) await s.drained(); };

for (const live of [false, true]) {
  describe.skipIf(live && !PG)(`the grants of a rule are the ones it gives: ${live ? 'live postgres' : 'sqlite'}`, { timeout: 60_000 }, () => {
    describe('an assignment removed', () => {
      it('the whole-rule pass keeps none of its grants', async () => {
        const w = await world(live);
        w.a.atFirstGrant(() => unassign(w.a));
        const answer = await wholeRule(w.a);
        await settled(w.a);
        expect(await w.grants()).toEqual([]);
        expect(answer).toMatchObject({ grantsCreated: 0, grantsRevoked: 2, expandedUsers: 0 });
      });

      it('the pass of a record write keeps none', async () => {
        const w = await world(live);
        w.a.atFirstGrant(() => unassign(w.a));
        await perRecord(w.a);
        await settled(w.a);
        expect(await w.grants()).toEqual([]);
      });

      it('the queued whole-rule pass keeps none', async () => {
        const w = await world(live);
        w.a.atFirstGrant(() => unassign(w.a));
        w.a.modules.ruleRegrantQueue.enqueue(async () => { await wholeRule(w.a); });
        await settled(w.a);
        expect(await w.grants()).toEqual([]);
      });

      it.each([['the whole-rule pass', wholeRule], ['the pass of a record write', perRecord]] as const)(
        'on another server: %s keeps none', async (_name, pass) => {
          const w = await world(live);
          const b = await w.otherServer();
          w.a.atFirstGrant(() => unassign(b));
          await pass(w.a);
          await settled(w.a, b);
          expect(await w.grants()).toEqual([]);
        });

      it.each([['the same server', false], ['another server', true]] as const)(
        'with the recompute of a set of rules, on %s', async (_name, other) => {
          const w = await world(live);
          const c = other ? await w.otherServer() : w.a;
          w.a.atFirstGrant(async () => {
            await c.driver.delete('sys_user_position', ASSIGNMENT);
            const rules = await c.rules.listEveryRule({ activeOnly: true, recipientType: 'position' }, SYSTEM);
            await c.modules.recomputeRuleRecipients(c.rules, rules, undefined, { cause: 'test', object: 'test', event: 'test' });
            await settled(c);
          });
          await wholeRule(w.a);
          await settled(w.a, c);
          expect(await w.grants()).toEqual([]);
        });

      it('the pass of a new assignment keeps none', async () => {
        const w = await world(live);
        const gone = 'up_new';
        w.a.atFirstGrant(() => w.a.ql.delete('sys_user_position', { where: { id: gone }, context: IN_ORG } as never));
        await w.a.ql.insert('sys_user_position', { id: gone, user_id: 'u_new', position: POSITION, organization_id: ORG }, { context: IN_ORG } as never);
        await settled(w.a);
        expect((await w.grants()).filter((g) => g.includes('u_new'))).toEqual([]);
      });
    });

    it('a record edited out of the criteria keeps no grant; the other record keeps its own', async () => {
      const w = await world(live);
      w.a.atFirstGrant(() => editDeal(w.a, 'd1'));
      await wholeRule(w.a);
      await settled(w.a);
      expect(await w.grants()).toEqual([`d2:${PERSON}:edit`]);
    });

    it('a rule switched off keeps no grant', async () => {
      const w = await world(live);
      w.a.atFirstGrant(() => editRule(w.a, { active: false }));
      await wholeRule(w.a);
      await settled(w.a);
      expect(await w.grants()).toEqual([]);
    });

    it('a rule deleted keeps no grant', async () => {
      const w = await world(live);
      w.a.atFirstGrant(() => deleteRule(w.a));
      await wholeRule(w.a);
      await settled(w.a);
      expect(await w.grants()).toEqual([]);
    });

    it.each([['the whole-rule pass', wholeRule, 2], ['the pass of a record write', perRecord, 3]] as const)(
      'a level lowered is the level of every grant: %s', async (_name, pass, count) => {
        const w = await world(live);
        w.a.atFirstGrant(() => editRule(w.a, { access_level: 'read' }));
        await pass(w.a);
        await settled(w.a);
        const grants = await w.grants();
        expect(grants).toHaveLength(count);
        expect(grants.every((g) => g.endsWith(':read'))).toBe(true);
      });

    it('a record that names someone else shares with that person only', async () => {
      const w = await world(live, { rule: { recipient_type: 'field', recipient_id: 'helper' } });
      w.a.atFirstGrant(() => w.a.ql.update(DEAL, { id: 'd1', helper: 'u_bob' }, { context: IN_ORG } as never));
      await wholeRule(w.a);
      await settled(w.a);
      expect(await w.grants()).toEqual([`d1:u_bob:edit`, `d2:${PERSON}:edit`]);
    });

    describe('a declared rule served in two organizations', () => {
      const twoOrganizations = async () => {
        const w = await world(live, { declared: [DECLARED], organizations: [ORG, ORG_B], rule: null });
        await w.seed(DEAL, { id: 'b1', stage: 'won', owner_id: 'u_owner', organization_id: ORG_B });
        await w.seed('sys_user_position', { id: 'up_bea', user_id: 'u_bea', position: POSITION, organization_id: ORG_B });
        return w;
      };
      const passes: Array<[string, (s: Server) => Promise<unknown>]> = [
        ['evaluateRule', (s) => s.rules.evaluateRule(DECLARED.name, SYSTEM)],
        ['the grant half of the backfill', (s) => s.rules.reconcileDeclaredRule(DECLARED.name, { half: 'grant' })],
        ['the pass over the object', (s) => s.rules.evaluateAllRulesForObject(DEAL)],
        ['its switch', (s) => s.rules.reconcileDeclaredRuleActivation(DECLARED.name)],
      ];

      it.each(passes)('an assignment removed in one ends there and stands in the other: %s', async (_name, pass) => {
        const w = await twoOrganizations();
        w.a.atFirstGrant(() => unassign(w.a));
        await pass(w.a);
        await settled(w.a);
        expect(await w.grants()).toEqual(['b1:u_bea:read']);
      });

      it.each(passes)('switched off, it keeps no grant: %s', async (_name, pass) => {
        const w = await twoOrganizations();
        w.a.atFirstGrant(() => switchOff(w.a, 'sharing_rule', DECLARED.name));
        await pass(w.a);
        await settled(w.a);
        expect(await w.grants()).toEqual([]);
      });
    });

    describe('a second reading that fails confirms nothing', () => {
      const unreadable: Array<[string, string]> = [
        ['the rule', 'sys_sharing_rule'],
        ['the assignments', 'sys_user_position'],
        ['the activation ledger', 'sys_metadata_activation'],
        ['the records', DEAL],
        ['the grants', 'sys_record_share'],
      ];
      const failAfterFirstRun = (w: World, object: string) => {
        const { ql } = w.a;
        const confirm = ql.runAwaitedAfterOpenUnitsCommit.bind(ql);
        ql.runAwaitedAfterOpenUnitsCommit = (body) => {
          w.a.faults.read = (o) => o === object;
          return confirm(body);
        };
      };

      it.each(unreadable)('%s: the pass rejects, naming the rule and the remedy', async (_name, object) => {
        const w = await world(live);
        failAfterFirstRun(w, object);
        await expect(wholeRule(w.a)).rejects.toMatchObject({ name: 'RulePassUnconfirmedError', rule: 'won' });
        expect(w.a.log.filter((l) => l.level === 'error').map((l) => l.meta).join()).toContain('won');
        w.a.faults.read = undefined;
        // Nothing is withdrawn on the strength of a read that did not answer.
        expect(await w.grants()).toEqual([`d1:${PERSON}:edit`, `d2:${PERSON}:edit`]);
      });

      it.each(unreadable)('%s, after a commit: an error names the rule, and the write stands', async (_name, object) => {
        const w = await world(live);
        await w.a.ql.transaction(async () => {
          await perRecord(w.a);
          w.a.faults.read = (o) => o === object;
        }, SYSTEM);
        w.a.faults.read = undefined;
        expect(w.a.log.filter((l) => l.level === 'error').map((l) => l.meta).join()).toContain('won');
        expect(await w.grants()).toEqual([`d3:${PERSON}:edit`]);
      });

      it('a declared rule whose switch cannot be read is not taken for one that is on', async () => {
        const w = await world(live, { declared: [DECLARED], organizations: [ORG], rule: null });
        failAfterFirstRun(w, 'sys_metadata_activation');
        await expect(w.a.rules.evaluateRule(DECLARED.name, SYSTEM)).rejects.toMatchObject({ name: 'RulePassUnconfirmedError' });
      });

      it('a declared rule whose organizations became unknown is not taken for one that is served nowhere', async () => {
        const w = await world(live, { declared: [DECLARED], organizations: [ORG], rule: null });
        w.a.atFirstGrant(async () => w.a.rules.setDeclaredRuleScopesUnknown());
        await expect(w.a.rules.evaluateRule(DECLARED.name, SYSTEM)).rejects.toMatchObject({ name: 'RulePassUnconfirmedError' });
        expect(await w.grants()).toHaveLength(2);
      });

      it('a pass that throws leaves only what the rule gives, and its own error is the answer', async () => {
        const w = await world(live);
        w.a.atFirstGrant(() => unassign(w.a));
        const { ql } = w.a;
        const insert = ql.insert.bind(ql);
        let writes = 0;
        ql.insert = (async (target: string, ...rest: unknown[]) => {
          if (target === 'sys_record_share' && (writes += 1) === 2) throw new Error('the database went away');
          return (insert as (...args: unknown[]) => Promise<unknown>)(target, ...rest);
        }) as typeof ql.insert;
        await expect(wholeRule(w.a)).rejects.toThrow('the database went away');
        expect(await w.grants()).toEqual([]);
      });
    });

    describe('the last reading writes no grant', () => {
      // Every change is made under the hooks, so that no other pass answers for it.
      const assign = (w: World, user_id: string) => w.a.driver.create(
        'sys_user_position', { id: `up_${user_id}`, user_id, position: POSITION, organization_id: ORG } as never);
      /** Run `more`, so that the second reading has a grant to write, at the first reading's last grant, and `change` at the second's first. */
      const atGrants = (w: World, first: number, more: () => Promise<unknown>, change: () => Promise<unknown>) => {
        const arm = (left: number): void => w.a.atFirstGrant(async () => {
          if (left > 1) arm(left - 1);
          else {
            await more();
            w.a.atFirstGrant(change);
          }
        });
        arm(first);
      };
      const atTheSecondReadingsGrant = (w: World, change: () => Promise<unknown>) => atGrants(w, 2, () => assign(w, 'u_bob'), change);

      it('every assignment gone: no grant stands', async () => {
        const w = await world(live);
        atTheSecondReadingsGrant(w, () => w.a.driver.deleteMany!('sys_user_position', { where: { position: POSITION } } as never));
        const answer = await wholeRule(w.a);
        expect(await w.grants()).toEqual([]);
        expect(answer).toMatchObject({ grantsCreated: 0, grantsRevoked: 4 });
      });

      it('the level lowered: every grant stands at it, and the answer counts the records and people', async () => {
        const w = await world(live);
        atTheSecondReadingsGrant(w, () => w.a.driver.update('sys_sharing_rule', RULE, { access_level: 'read' } as never));
        const answer = await wholeRule(w.a);
        expect(await w.grants()).toEqual(['d1', 'd2'].flatMap((id) => [`${id}:${PERSON}:read`, `${id}:u_bob:read`]));
        expect(answer).toMatchObject({ matchedRecords: 2, expandedUsers: 2, grantsCreated: 4, grantsUpdated: 4, grantsRevoked: 0 });
      });

      // Ids below the seeded ones: a walk in id order has passed them.
      it.each<[string, (s: Server) => Promise<unknown>, Options]>([
        ['the whole-rule pass', wholeRule, {}],
        ['the pass of one person', async (s) => s.rules.reconcileRuleForUser((await s.rules.getRule(RULE, SYSTEM))!, PERSON), {}],
        ['the pass of a declared rule', (s) => s.rules.evaluateRule(DECLARED.name, SYSTEM),
          { declared: [DECLARED], organizations: [ORG, ORG_B], rule: null }],
      ])('a record that comes after the second reading is left to its own pass: %s', async (_name, pass, options) => {
        const w = await world(live, options);
        atGrants(w, 2, () => w.seed(DEAL, { id: 'c1', stage: 'won' }), () => w.seed(DEAL, { id: 'b1', stage: 'won' }));
        await pass(w.a);
        expect((await w.grants()).map((g) => g.split(':')[0])).toEqual(['c1', 'd1', 'd2']);
      });

      it('a person who comes after the second reading is left to their own pass: the pass of a record write', async () => {
        const w = await world(live);
        atGrants(w, 1, () => assign(w, 'u_bob'), () => assign(w, 'u_cleo'));
        await perRecord(w.a);
        expect(await w.grants()).toEqual([`d3:${PERSON}:edit`, 'd3:u_bob:edit']);
      });
    });

    it('the rows of one write share one repeat after its commit, and two writes have one each', async () => {
      const w = await world(live);
      const people = Array.from({ length: 6 }, (_, i) => `u_${i}`);
      for (const user_id of people) await w.seed('sys_user_position', { id: `up_${user_id}`, user_id, position: POSITION });
      await wholeRule(w.a);
      expect(await w.grants()).toHaveLength(2 * 7);
      const removeInTransaction = async (writes: string[][]) => {
        let committed = 0;
        await w.a.ql.transaction(async () => {
          for (const users of writes) {
            await w.a.ql.delete('sys_user_position', { where: { user_id: { $in: users } }, multi: true, context: IN_ORG } as never);
          }
          committed = w.a.reads.length;
        }, SYSTEM);
        return w.a.reads.slice(committed).filter((read) => read === 'find sys_sharing_rule').length;
      };
      const forOneRow = await removeInTransaction([people.slice(0, 1)]);
      expect(forOneRow).toBeGreaterThan(0);
      expect(await removeInTransaction([people.slice(1, 4)])).toBe(forOneRow);
      expect(await removeInTransaction([people.slice(4, 5), people.slice(5, 6)])).toBe(2 * forOneRow);
      expect(await w.grants()).toEqual([`d1:${PERSON}:edit`, `d2:${PERSON}:edit`]);
    });

    describe('what a pass reads', () => {
      const counted = async (w: World, pass: () => Promise<unknown>) => {
        w.a.reads.length = 0;
        await pass();
        await settled(w.a);
        return w.a.reads.length;
      };

      it('one that wrote nothing reads nothing again', async () => {
        const w = await world(live);
        const writing = await counted(w, () => wholeRule(w.a));
        const idle = await counted(w, () => wholeRule(w.a));
        const idleRecord = await counted(w, () => editDeal(w.a, 'd1', 'won'));
        expect({ idle, idleRecord }).toEqual({ idle: 14, idleRecord: 6 });
        expect(writing).toBeGreaterThan(idle);
      });
    });

    it('the transaction the engine opens around a write with an aborting hook is one too', async () => {
      const w = await world(live);
      await wholeRule(w.a);
      let inside = 0;
      bindHooksToEngine(w.a.ql, [{
        name: 'deal_check', object: DEAL, events: ['afterUpdate'], priority: 999, onError: 'abort',
        handler: async () => { inside = w.a.reads.length; },
      }] as never);
      await editDeal(w.a, 'd1', 'won');
      expect(w.a.reads.slice(inside)).toEqual(['find sys_record_share']);
    });

    it('a rule edited and then deleted in one transaction leaves no grant, and nothing is logged', async () => {
      const w = await world(live);
      await wholeRule(w.a);
      await w.a.ql.transaction(async () => {
        await editRule(w.a, { access_level: 'read' });
        await deleteRule(w.a);
      }, SYSTEM);
      await settled(w.a);
      expect(await w.grants()).toEqual([]);
      expect(w.a.log).toEqual([]);
    });

    it('a stored rule renamed and then deleted in one transaction gives its name back to the declared rule', async () => {
      const w = await world(live, { declared: [DECLARED], organizations: [ORG], rule: { name: DECLARED.name } });
      await wholeRule(w.a);
      await w.a.ql.transaction(async () => {
        await editRule(w.a, { name: 'renamed' });
        await deleteRule(w.a);
      }, SYSTEM);
      await settled(w.a);
      expect(await w.grants()).toEqual([`d1:${PERSON}:read`, `d2:${PERSON}:read`]);
      expect(w.a.log).toEqual([]);
    });

    it('a transaction that rolled back leaves no grant and is not read again', async () => {
      const w = await world(live);
      await expect(w.a.ql.transaction(async () => {
        await perRecord(w.a);
        w.a.reads.length = 0;
        throw new Error('no');
      }, SYSTEM)).rejects.toThrow('no');
      await settled(w.a);
      expect(await w.grants()).toEqual([]);
      expect(w.a.reads).toEqual([]);
    });
  });
}

describe('an update of more records than one write recomputes', () => {
  /** The rule hooks on an engine with one unit of work open, and what they asked of the service. */
  const updated = async () => {
    const handlers = new Map<string, (ctx: unknown) => Promise<void>>();
    const afterCommit: Array<() => Promise<void>> = [];
    const calls: string[] = [];
    const engine = {
      registerHook: (event: string, handler: (ctx: unknown) => Promise<void>) => { handlers.set(event, handler); },
      unregisterHooksByPackage: () => 0,
      txStore: { getStore: () => ({ transaction: {} }) },
      runAwaitedAfterOpenUnitsCommit: async (body: () => Promise<void>) => { afterCommit.push(body); },
    };
    own.bindRuleHooks(engine, {
      revokeRuleGrantsForObject: async () => { calls.push('revoke'); },
      evaluateAllRulesForObject: async () => { calls.push('re-grant'); return 0; },
    } as never, [{ object_name: DEAL, active: true }]);
    // No row set was resolved before the write, so it reads as unbounded.
    const scope = {};
    for (const index of [0, 1]) await handlers.get('afterUpdate')!({ dispatch: { mode: 'per-row', index, scope }, input: {} });
    await own.ruleRegrantQueue.whenIdle();
    return { calls, afterCommit };
  };

  it('leaves the grants to the state its transaction commits', async () => {
    const { calls, afterCommit } = await updated();
    expect(calls).toEqual(['revoke']);
    expect(afterCommit).toHaveLength(1);
    await afterCommit[0]!();
    await own.ruleRegrantQueue.whenIdle();
    expect(calls).toEqual(['revoke', 'revoke', 're-grant']);
  });
});

describe.skipIf(!PG)('the grants of a rule follow what is committed: live postgres', { timeout: 60_000 }, () => {
  const UNIT = 'bu_sales';
  const QUEUE = 'desk';
  type Change = [name: string, make: (s: Server) => Promise<unknown>, rule: Record<string, unknown>, left: string[]];
  const bothDeals = [`d1:${PERSON}:edit`, `d2:${PERSON}:edit`];
  const changes: Change[] = [
    ['an assignment removed', unassign, {}, []],
    ['an assignment given to someone else', (s) => s.ql.update('sys_user_position', { id: ASSIGNMENT, user_id: 'u_bob' }, { context: IN_ORG } as never),
      {}, ['d1:u_bob:edit', 'd2:u_bob:edit']],
    ['assignments removed by a filter', (s) => s.ql.delete('sys_user_position', { where: { position: POSITION }, multi: true, context: IN_ORG } as never), {}, []],
    ['the position switched off', (s) => switchOff(s, 'position', POSITION), {}, []],
    ['the rule switched off', (s) => editRule(s, { active: false }), {}, []],
    ['the rule deleted', deleteRule, {}, []],
    ['the level lowered', (s) => editRule(s, { access_level: 'read' }), {}, [`d1:${PERSON}:read`, `d2:${PERSON}:read`]],
    ['one record edited out of the criteria', (s) => editDeal(s, 'd1'), {}, [bothDeals[1]!]],
    ['records edited out of the criteria by a filter',
      (s) => s.ql.update(DEAL, { stage: 'lost' }, { where: { stage: 'won' }, multi: true, context: IN_ORG } as never), {}, []],
    ['a membership of the unit removed', (s) => s.ql.delete('sys_business_unit_member', { where: { id: 'bum_ann' }, context: IN_ORG } as never),
      { recipient_type: 'business_unit', recipient_id: UNIT }, []],
    ['a member of the queue removed', (s) => s.ql.delete('sys_queue_member', { where: { id: 'qm_ann' }, context: IN_ORG } as never),
      { recipient_type: 'queue', recipient_id: QUEUE }, []],
  ];
  const seeded = async (rule: Record<string, unknown>) => {
    const w = await world(true, { rule });
    await w.seed('sys_business_unit', { id: UNIT, name: 'Sales', active: true });
    await w.seed('sys_business_unit_member', { id: 'bum_ann', business_unit_id: UNIT, user_id: PERSON });
    await w.seed('sys_queue', { id: 'q_desk', name: QUEUE, label: 'Desk' });
    await w.seed('sys_queue_member', { id: 'qm_ann', queue: QUEUE, recipient_type: 'user', recipient_id: PERSON });
    return w;
  };

  /** Make the change and hold its transaction open until the returned `commit` is called. */
  const inOpenTransaction = async (s: Server, make: (s: Server) => Promise<unknown>) => {
    const made = deferred();
    const release = deferred();
    held.push(release.resolve);
    const done = s.ql.transaction(async () => {
      await make(s);
      made.resolve();
      await release.promise;
    }, SYSTEM);
    await Promise.race([made.promise, done]);
    return async () => { release.resolve(); await done; };
  };

  it.each(changes)('%s: only what the rule gives stands after the commit', async (_name, make, rule, left) => {
    const w = await seeded(rule);
    let commit!: () => Promise<void>;
    w.a.atFirstGrant(async () => { commit = await inOpenTransaction(w.a, make); });
    const pass = wholeRule(w.a);
    // A change that writes the same grants makes the pass wait for its commit; no other does.
    const ended = await Promise.race([pass.then(() => true), new Promise((r) => setTimeout(r, 1_000, false))]);
    // Not committed yet: the rule still gives both.
    if (ended) expect(await w.grants()).toEqual(bothDeals);
    await commit();
    await pass;
    // As soon as the transaction has answered, and still once every queued pass has run.
    expect(await w.grants()).toEqual(left);
    await settled(w.a);
    expect(await w.grants()).toEqual(left);
    expect(w.a.log.filter((l) => l.level === 'error')).toEqual([]);
  });

  it.each([['commits', true], ['rolls back', false]])('a membership of the unit added in a transaction that %s', async (_end, commits) => {
    const w = await seeded({ recipient_type: 'business_unit', recipient_id: UNIT });
    await wholeRule(w.a);
    const add = w.a.ql.transaction(async () => {
      await w.a.ql.insert('sys_business_unit_member', { id: 'bum_bob', business_unit_id: UNIT, user_id: 'u_bob', organization_id: ORG }, { context: IN_ORG } as never);
      // The re-grant waits for the commit, so it reads the committed tree.
      expect(w.a.modules.ruleRegrantQueue.pending).toBe(0);
      if (!commits) throw new Error('no');
    }, SYSTEM);
    if (commits) await add;
    else await expect(add).rejects.toThrow('no');
    expect(w.a.modules.ruleRegrantQueue.pending).toBe(commits ? 1 : 0);
    await settled(w.a);
    expect(await w.grants()).toEqual(commits ? [bothDeals[0], 'd1:u_bob:edit', bothDeals[1], 'd2:u_bob:edit'] : bothDeals);
  });

  it('a declared rule switched off keeps no grant once that is committed', async () => {
    const w = await world(true, { declared: [DECLARED], organizations: [ORG], rule: null });
    let commit!: () => Promise<void>;
    w.a.atFirstGrant(async () => { commit = await inOpenTransaction(w.a, (s) => switchOff(s, 'sharing_rule', DECLARED.name)); });
    await w.a.rules.evaluateRule(DECLARED.name, SYSTEM);
    await commit();
    await settled(w.a);
    expect(await w.grants()).toEqual([]);
  });

  it('a transaction the caller holds by its handle is one too', async () => {
    const w = await world(true);
    const api = new ScopedContext(IN_ORG, w.a.ql as never);
    let handle: unknown;
    w.a.atFirstGrant(async () => {
      const unit = (await api.beginTransaction())!;
      handle = unit.handle;
      held.push(() => void api.rollbackTransaction(handle).catch(() => {}));
      await unit.ctx.object('sys_user_position').delete({ where: { id: ASSIGNMENT } });
    });
    await wholeRule(w.a);
    expect(await w.grants()).toEqual(bothDeals);
    await api.commitTransaction(handle);
    await settled(w.a);
    expect(await w.grants()).toEqual([]);
  });

  it('a pass inside a transaction leaves only what the rule gives after its commit', async () => {
    const w = await world(true);
    const other = await w.otherServer();
    await w.a.ql.transaction(async () => {
      await perRecord(w.a);
      await unassign(other);
    }, SYSTEM);
    await settled(w.a, other);
    expect(await w.grants()).toEqual([]);
  });

  it('a transaction that rolled back withdraws nothing', async () => {
    const w = await world(true);
    await wholeRule(w.a);
    await expect(w.a.ql.transaction(async () => { await unassign(w.a); throw new Error('no'); }, SYSTEM)).rejects.toThrow('no');
    await settled(w.a);
    expect(await w.grants()).toEqual(bothDeals);
  });

  it('an update that ends nobody\'s access costs one read after its commit', async () => {
    const w = await world(true);
    await wholeRule(w.a);
    let after = 0;
    await w.a.ql.transaction(async () => {
      await editDeal(w.a, 'd1', 'won');
      after = w.a.reads.length;
    }, SYSTEM);
    await settled(w.a);
    expect(w.a.reads.slice(after)).toEqual(['find sys_record_share']);
  });

  it('a withdrawal that fails after the commit is an error, and the write stands', async () => {
    const w = await world(true);
    await wholeRule(w.a);
    await w.a.ql.transaction(async () => {
      await unassign(w.a);
      w.a.faults.read = (object) => object === 'sys_record_share';
    }, SYSTEM);
    w.a.faults.read = undefined;
    expect(w.a.log.filter((l) => l.level === 'error').length).toBeGreaterThan(0);
    expect((await w.a.driver.find('sys_user_position', {} as never))).toEqual([]);
  });
});
