// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared sharing rule that shares with a queue another package declares, over starts
 * with and without that package, and with other members in a new release of it: what the
 * queue's members read, and what each start costs.
 * Every start is a new server over one real database, everything bound by the plugin's own
 * start (`declared-rule-backfill.ts`, "A queue that is not there" and "A queue whose declared members change").
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginContext } from '@objectstack/core';
import { canonicalHash, declaredRuleVersion, declaredRuleVersionWithMembers, isPersonRowVersion } from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { SharingRuleService } from './sharing-rule-service.js';
import { SharingServicePlugin } from './sharing-plugin.js';
import { startPlugin, type StartedPlugin } from './__tests__/plugin-start.testkit.js';
import { DEAL, ORG, POSITION, SYSTEM } from './__tests__/rule-pass.testkit.js';
import { bootUnitDatabase, DATABASES, type UnitDatabase, type UnitServer } from './__tests__/unit-rule-pass.testkit.js';

const PACKAGE = 'com.example.app';
const QUEUE_PACKAGE = 'com.example.desk';
const RULE = 'shipped';
const QUEUE = 'desk';
const MEMBER = 'u_member';
const OUTSIDER = 'u_outsider';
const HELPER = 'u_helper';
/** The position {@link HELPER} holds, which a new release of the package may declare in place of {@link POSITION}. */
const HELPING = 'helper';

const ORGANIZATIONS = {
  name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false }, fields: { name: { type: 'text', label: 'Name' } },
};
const TO_QUEUE = { type: 'queue', value: QUEUE };

/** What a start is given: the members the queue is declared with, or `null` for a start without its package. */
interface Start {
  readonly queue: readonly string[] | null;
  readonly sharedWith?: Record<string, unknown>;
  /** What the rule's package depends on: the queue's package, unless said. */
  readonly dependsOn?: Record<string, string>;
  /** `false`: the start ends before the server listens, so no background pass runs. */
  readonly listens?: boolean;
  /** `single`: the rule is served once for the whole deployment, and not once for each organization. */
  readonly posture?: 'single';
}

for (const database of DATABASES) {
  describe.skipIf(!database.url)(`a rule that shares with a queue of another package · ${database.id}`, { timeout: 60_000 }, () => {
    let t: UnitDatabase;
    let started: StartedPlugin[] = [];
    let server: UnitServer;
    /** Every statement the last start sent, its background passes included. */
    let sent: string[] = [];

    beforeEach(async () => {
      // The testkit starts the plugin without its `init`, where the queue service is made.
      const start = SharingServicePlugin.prototype.start;
      vi.spyOn(SharingServicePlugin.prototype, 'start').mockImplementation(async function (this: SharingServicePlugin, ctx: PluginContext) {
        if (!(this as unknown as { queues?: unknown }).queues) {
          const getService = (name: string) => (name === 'manifest' ? { register: () => {} } : ctx.getService(name));
          await this.init({ ...ctx, getService } as unknown as PluginContext);
        }
        return start.call(this, ctx);
      });
      t = await bootUnitDatabase(database, { unitRows: false, recordHooks: true });
      t.one.ql.registerObject(ORGANIZATIONS as never);
      await t.one.ql.syncObjectSchema(ORGANIZATIONS.name);
      await t.create(ORGANIZATIONS.name, { id: ORG, name: ORG });
      await t.create('sys_user_position', { id: 'up_1', user_id: MEMBER, position: POSITION, organization_id: ORG });
      await t.create('sys_user_position', { id: 'up_2', user_id: HELPER, position: HELPING, organization_id: ORG });
      for (const [id, stage] of [['d1', 'open'], ['d2', 'open'], ['d3', 'closed']]) {
        await t.create(DEAL, { id, stage, owner_id: 'u_owner', organization_id: ORG });
      }
    });
    afterEach(async () => {
      await stopped();
      vi.restoreAllMocks();
      await t?.close();
    });

    const stopped = async () => {
      for (const each of started) await each.plugin.destroy();
      started = [];
      await ruleRegrantQueue.whenIdle();
    };
    const start = async ({ queue, sharedWith = TO_QUEUE, dependsOn = { [QUEUE_PACKAGE]: '^1.0.0' }, listens = true, posture }: Start) => {
      await stopped();
      server = await t.boot();
      server.ql.registerObject(ORGANIZATIONS as never);
      const registry = server.ql.registry as any;
      registry.installPackage(
        { id: PACKAGE, name: PACKAGE, version: '1.0.0', type: 'app', dependencies: dependsOn }, 'marketplace',
      );
      registry.registerItem('sharing_rule', {
        name: RULE, label: 'Shipped', type: 'criteria', object: DEAL, condition: "record.stage == 'open'", accessLevel: 'read', active: true, sharedWith,
      }, 'name', PACKAGE);
      if (queue) {
        registry.installPackage({ id: QUEUE_PACKAGE, name: QUEUE_PACKAGE, version: '1.0.0', type: 'app' }, 'marketplace');
        registry.registerItem('queue', { name: QUEUE, label: 'Desk', members: queue.map((value) => ({ type: 'position', value })) }, 'name', QUEUE_PACKAGE);
      }
      sent = [];
      (server.driver as any).knex.on('query', ({ sql }: { sql: string }) => { sent.push(sql); });
      const plugin = await startPlugin(server, posture ? { services: { tenancy: { posture } } } : {});
      started.push(plugin);
      if (listens) await plugin.listening();
      await server.drained();
      return plugin;
    };
    const reads = async (userId: string) => {
      const context = { userId, tenantId: ORG, organizationId: ORG, positions: [], permissions: [] };
      return ((await server.ql.find(DEAL, { fields: ['id'] } as never, { context } as never)) as any[]).map((row) => row.id).sort();
    };
    const grants = async () => (await t.rowsOf(RULE)).map((row) => `${row.record_id}:${row.recipient_id}:${row.access_level}`).sort();
    const recorded = async () => (await t.read('sys_sharing_rule_backfill', { rule: RULE })).map((row) => row.version);
    /** Reads of the rule's records, which a whole pass makes and a check of its recipients does not. */
    const recordReads = () => sent.filter((sql) => /^select/i.test(sql) && new RegExp(`from .?${DEAL}\\b`, 'i').test(sql)).length;
    const theirs = [`d1:${MEMBER}:read`, `d2:${MEMBER}:read`];

    /** What the engine sends to put a table's times into its own form, at every start. */
    const NORMALISES = /set .?(created|updated|completed)_at.? = \(?(case|date)/i;
    /** The reads of the records at a start that runs no pass: the sweep of the grants whose record is gone. */
    const NO_PASS = { recordReads: 1, versionWrites: 0 };
    /** What the last start cost, its background passes included. */
    const cost = () => ({
      statements: sent.length,
      recordReads: recordReads(),
      versionWrites: sent.filter((sql) => /^(insert into|update|delete from) .?sys_sharing_rule_backfill\b/i.test(sql) && !NORMALISES.test(sql)).length,
    });
    /** The start as it was before the version said whether the queue is there, and with which members. */
    const asBefore = async (options: Start) => {
      const spy = vi.spyOn(SharingRuleService.prototype, 'recipientQueueGone').mockReturnValue(false);
      const release = await startAsLastRelease(options);
      spy.mockRestore();
      return release;
    };
    /** The start of the release before this one: the version says whether the queue is there, and no members. */
    const startAsLastRelease = async (options: Start) => {
      const spy = vi.spyOn(SharingRuleService.prototype, 'recipientQueueMembers').mockReturnValue(null);
      try {
        return await start(options);
      } finally {
        spy.mockRestore();
      }
    };
    const switchQueue = async (active: boolean) => {
      const [row] = await t.read('sys_metadata_activation', { metadata_type: 'queue', name: QUEUE });
      const context = { context: SYSTEM } as never;
      if (row) await server.ql.update('sys_metadata_activation', { id: row.id, active } as never, context);
      else await server.ql.insert('sys_metadata_activation', { metadata_type: 'queue', name: QUEUE, active } as never, context);
      await server.drained();
      await ruleRegrantQueue.whenIdle();
    };

    it('gives the members their grants once the queue is there, where the first start had none', async () => {
      await start({ queue: null });
      expect(await grants()).toEqual([]);
      expect(await recorded()).toHaveLength(1);

      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);
      expect(await reads(MEMBER)).toEqual(['d1', 'd2']);
      expect(await reads(OUTSIDER)).toEqual([]);
    });

    it('gives them back after one start without the queue, which withdrew them before it listened', async () => {
      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);

      await start({ queue: null, listens: false });
      expect(await grants()).toEqual([]);
      expect(await reads(MEMBER)).toEqual([]);
      await started[0]!.listening();
      expect(await grants()).toEqual([]);
      expect(await reads(MEMBER)).toEqual([]);

      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);
      expect(await reads(MEMBER)).toEqual(['d1', 'd2']);
      expect(await reads(OUTSIDER)).toEqual([]);
    });

    it('gives them back where the start without the queue ended before its background pass', async () => {
      await start({ queue: [POSITION] });
      await start({ queue: null, listens: false });
      expect(await recorded()).toEqual([]);
      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);
    });

    it('withdraws in the background what a failed check of the recipients left', async () => {
      await start({ queue: [POSITION] });
      vi.spyOn(SharingRuleService.prototype, 'declaredRuleRecipientChecks').mockResolvedValueOnce(async () => { throw new Error('unreadable in this test'); });
      const plugin = await start({ queue: null, listens: false });
      expect(plugin.said('error')).toEqual([expect.stringContaining(`'${RULE}' failed`)]);
      await plugin.listening();
      expect(await grants()).toEqual([]);
      expect(await reads(MEMBER)).toEqual([]);
    });

    it('costs a start nothing while the queue is there and its members are as they were', async () => {
      await asBefore({ queue: [POSITION, HELPING] });
      await asBefore({ queue: [POSITION, HELPING] });
      const before = cost();
      expect(before).toMatchObject(NO_PASS);
      await start({ queue: [POSITION, HELPING] });
      const [version] = await recorded();
      // In another order, and one of them twice: the same members.
      await start({ queue: [HELPING, POSITION, HELPING] });
      expect(cost()).toEqual(before);
      expect(await recorded()).toEqual([version]);
    });

    it('takes the version of the last release for its own by one look at who holds the grants, and computes no rule', async () => {
      await startAsLastRelease({ queue: [POSITION] });
      const [earlier] = await recorded();
      await start({ queue: [POSITION] });
      expect(cost()).toMatchObject({ ...NO_PASS, versionWrites: 1 });
      const [version] = await recorded();
      expect(version).not.toBe(earlier);
      expect(version).toHaveLength(64);
      expect(await grants()).toEqual(theirs);
    });

    it('runs one pass when the queue has gone, and none at the starts that follow', async () => {
      await start({ queue: [POSITION] });
      const [there] = await recorded();
      await start({ queue: null });
      const [gone] = await recorded();
      expect(gone).not.toBe(there);
      await start({ queue: null });
      const again = cost();
      expect(await recorded()).toEqual([gone]);
      await asBefore({ queue: null });
      const [back] = await recorded();
      expect(back).not.toBe(gone);
      await asBefore({ queue: null });
      expect(again).toEqual(cost());
      expect(again).toMatchObject({ recordReads: 0, versionWrites: 0 });
    });

    it.each([undefined, 'single'] as const)('shares with an organization\'s own queue of the name while no package declares it (posture %s)', async (posture) => {
      await start({ queue: [POSITION], posture });
      await stopped();
      // Written straight to the store, as before the package first came.
      await t.create('sys_queue', { id: 'q_own', name: QUEUE, label: 'Own', organization_id: ORG });
      await t.create('sys_queue_member', { id: 'qm_own', queue: QUEUE, recipient_type: 'user', recipient_id: HELPER, organization_id: ORG });
      await start({ queue: null, posture });
      expect(await reads(HELPER)).toEqual(['d1', 'd2']);
      expect(await reads(MEMBER)).toEqual([]);
    });

    it('follows a queue an administrator switched off and on again, over starts with and without its package', async () => {
      await start({ queue: [POSITION] });
      await switchQueue(false);
      for (const queue of [[POSITION], null, [POSITION]]) {
        await start({ queue });
        expect(await reads(MEMBER)).toEqual([]);
      }
      await switchQueue(true);
      expect(await reads(MEMBER)).toEqual(['d1', 'd2']);
      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);
    });

    describe('when a new release of the package declares other members', () => {
      const helpers = [`d1:${HELPER}:read`, `d2:${HELPER}:read`];
      /** The rule's grants, and what each person reads. */
      const given = async () => ({ grants: await grants(), member: await reads(MEMBER), helper: await reads(HELPER), outsider: await reads(OUTSIDER) });
      const toHelpers = { grants: helpers, member: [], helper: ['d1', 'd2'], outsider: [] };
      const toNobody = { grants: [], member: [], helper: [], outsider: [] };

      it.each([
        ['this release', 'one for each organization', {}, false],
        ['this release', 'one for the deployment', { posture: 'single' }, false],
        ['the last release', 'one for each organization', {}, true],
        ['the last release', 'one for the deployment', { posture: 'single' }, true],
      ] as const)('takes the grants before it listens and gives them to the new ones after: version of %s, served as %s', async (_by, _as, options, last) => {
        await (last ? startAsLastRelease : start)({ queue: [POSITION], ...options });
        expect(await grants()).toEqual(theirs);
        const plugin = await start({ queue: [HELPING], listens: false, ...options });
        expect(await given()).toEqual(toNobody);
        await plugin.listening();
        expect(await given()).toEqual(toHelpers);
        expect(plugin.said('error')).toEqual([]);
        await start({ queue: [HELPING], ...options });
        expect(cost()).toMatchObject(NO_PASS);
        expect(await given()).toEqual(toHelpers);
      });

      it.each([['this release', false], ['the last release', true]] as const)('gives them at the next start where one ended half way: version of %s', async (_by, last) => {
        await (last ? startAsLastRelease : start)({ queue: [POSITION] });
        await start({ queue: [HELPING], listens: false });
        expect(await recorded()).toEqual([]);
        // What the server wrote before it stopped: a record saved meanwhile gives its people its grants.
        await server.ql.update(DEAL, { id: 'd1', stage: 'open' } as never, { context: SYSTEM } as never);
        expect(await grants()).toEqual(helpers.slice(0, 1));
        await start({ queue: [HELPING] });
        expect(await given()).toEqual(toHelpers);
      });

      it('adds a member without taking anything from the others', async () => {
        await start({ queue: [POSITION] });
        await start({ queue: [POSITION, HELPING], listens: false });
        expect(await grants()).toEqual(theirs);
        await started[0]!.listening();
        expect(await grants()).toEqual([...theirs, ...helpers].sort());
      });

      it('finds a member an earlier upgrade left with the records saved since', async () => {
        await startAsLastRelease({ queue: [POSITION] });
        await startAsLastRelease({ queue: [POSITION, HELPING] });
        await server.ql.update(DEAL, { id: 'd2', stage: 'open' } as never, { context: SYSTEM } as never);
        expect(await grants()).toEqual([...theirs, `d2:${HELPER}:read`].sort());
        await start({ queue: [POSITION, HELPING] });
        expect(await grants()).toEqual([...theirs, ...helpers].sort());
      });

      it('gives them from the first record, where a pass for the old members stopped half way', async () => {
        await start({ queue: [POSITION] });
        const [pass] = await t.read('sys_sharing_rule_pass', { rule: RULE });
        await stopped();
        await t.one.driver.update('sys_sharing_rule_pass', pass!.id, { owed: true, settled_through: 'd1' } as never);
        await t.one.driver.delete('sys_sharing_rule_backfill', (await t.read('sys_sharing_rule_backfill', { rule: RULE }))[0]!.id);
        await start({ queue: [HELPING] });
        expect(await given()).toEqual(toHelpers);
      });

      it('gives them where the queue was away for a start between', async () => {
        await start({ queue: [POSITION] });
        await start({ queue: null });
        expect(await given()).toEqual(toNobody);
        await start({ queue: [HELPING] });
        expect(await given()).toEqual(toHelpers);
      });

      it('gives them once where several servers start together', async () => {
        await startAsLastRelease({ queue: [POSITION] });
        const first = await start({ queue: [HELPING], listens: false });
        const between = server;
        started = [];
        const second = await start({ queue: [HELPING], listens: false });
        started.push(first);
        await Promise.all([first.listening(), second.listening()]);
        await between.drained();
        expect(await given()).toEqual(toHelpers);
        expect(await recorded()).toHaveLength(1);
      });

      it('runs the pass where it cannot read who is owed', async () => {
        await startAsLastRelease({ queue: [POSITION] });
        vi.spyOn(SharingRuleService.prototype, 'declaredRuleOwesRecipients').mockRejectedValueOnce(new Error('unreadable in this test'));
        const plugin = await start({ queue: [HELPING], listens: false });
        expect(plugin.said('warn')).toContainEqual(expect.stringContaining('could not read whether the members'));
        expect(await given()).toEqual(toNobody);
        await plugin.listening();
        expect(await given()).toEqual(toHelpers);
      });

      it('leaves the members an administrator added, by the write that added them', async () => {
        await start({ queue: [POSITION] });
        const own = { queue: QUEUE, recipient_type: 'user', recipient_id: OUTSIDER, organization_id: ORG };
        await server.ql.insert('sys_queue_member', own as never, { context: SYSTEM } as never);
        await server.drained();
        await ruleRegrantQueue.whenIdle();
        expect(await reads(OUTSIDER)).toEqual(['d1', 'd2']);
        const version = await recorded();
        await start({ queue: [POSITION] });
        expect(cost()).toMatchObject(NO_PASS);
        expect(await recorded()).toEqual(version);
        await start({ queue: [HELPING] });
        expect([await reads(MEMBER), await reads(HELPER), await reads(OUTSIDER)]).toEqual([[], ['d1', 'd2'], ['d1', 'd2']]);
      });
    });

    it('records nothing while its package may not use the queue of that name', async () => {
      await start({ queue: [POSITION], dependsOn: {} });
      expect(await grants()).toEqual([]);
      expect(await recorded()).toEqual([]);
      await start({ queue: [POSITION] });
      expect(await grants()).toEqual(theirs);
    });

    it('is no question for a rule that shares with a position: its people keep what they have, and it its version', async () => {
      const sharedWith = { type: 'position', value: POSITION };
      await start({ queue: null, sharedWith });
      const version = await recorded();
      for (const queue of [[POSITION], null]) {
        await start({ queue, sharedWith });
        expect(cost()).toMatchObject({ versionWrites: 0 });
        expect(await grants()).toEqual(theirs);
        expect(await recorded()).toEqual(version);
      }
    });
  });
}

describe('the version of a rule that shares with a queue', () => {
  const rule = {
    name: RULE, label: 'Shipped', description: null, object: DEAL, criteria: { stage: 'open' },
    recipientType: 'queue', recipientId: QUEUE, accessLevel: 'read', active: true,
  } as DeclaredSharingRule;

  it('is the one of earlier releases while the queue is there, and another one while it is gone', () => {
    const { object, criteria, recipientType, recipientId, accessLevel, active } = rule;
    expect(declaredRuleVersion(rule)).toBe(canonicalHash({ object, criteria, recipientType, recipientId, accessLevel, active }));
    expect(declaredRuleVersion(rule, false, true)).not.toBe(declaredRuleVersion(rule));
  });

  it('says who the members are, and the rule apart from them', () => {
    const ofRule = (version: string) => version.split('.')[0];
    const version = declaredRuleVersionWithMembers(rule, [POSITION]);
    expect(declaredRuleVersionWithMembers(rule, [HELPING])).not.toBe(version);
    expect(ofRule(declaredRuleVersionWithMembers(rule, [HELPING]))).toBe(ofRule(version));
    expect(ofRule(declaredRuleVersionWithMembers({ ...rule, accessLevel: 'edit' }, [POSITION]))).not.toBe(ofRule(version));
  });

  it('is known as one for grants that name people, whichever release recorded it', () => {
    const own = [
      declaredRuleVersion(rule), declaredRuleVersion(rule, false, true), declaredRuleVersionWithMembers(rule, [POSITION]), declaredRuleVersionWithMembers(rule, []),
    ];
    expect(own.map((version) => isPersonRowVersion(rule, version))).toEqual([true, true, true, true]);
    const others = [declaredRuleVersion(rule, true), declaredRuleVersionWithMembers({ ...rule, accessLevel: 'edit' }, [POSITION])];
    expect(others.map((version) => isPersonRowVersion(rule, version))).toEqual([false, false]);
  });
});
