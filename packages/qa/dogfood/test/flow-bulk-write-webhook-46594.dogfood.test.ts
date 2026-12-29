// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A bulk update or delete made by a `runAs: 'system'` flow reaches the webhooks
// of the organization the flow ran in, whoever started the flow, on `isolated`
// and on `single`, and it reaches the same rows it always did.
//
// Real boot, real flow engine, real launch door. The realtime service is a
// hand-written bus so the published event can be read; the deliveries are the
// outbox rows (`sys_http_delivery`) the webhook plugin writes.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { defineWebhook } from '@objectstack/spec/automation';

const SYS = { isSystem: true, positions: [], permissions: [] };
const Task = ObjectSchema.create({
  name: 'fbw_task', sharingModel: 'public_read_write', label: 'Task', pluralLabel: 'Tasks',
  fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
});
const declaredHook = defineWebhook({
  name: 'fbw_declared', label: 'Declared', object: 'fbw_task', triggers: ['bulk_update', 'bulk_delete'],
  url: 'https://hooks.example/declared', isActive: true,
});
const flow = (name: string, node: Record<string, unknown>) => ({
  name, label: name, type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'write', label: 'Write', ...node },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
});
const stackDef = defineStack({
  manifest: { id: 'com.dogfood.fbw', namespace: 'fbw', version: '0.0.0', type: 'app', name: 'Flow bulk write', description: 'x' },
  objects: [Task], webhooks: [declaredHook],
  flows: [
    flow('fbw_bulk_update', { type: 'update_record', config: { objectName: 'fbw_task', filter: { stage: 'open' }, multi: true, fields: { stage: 'done' } } }),
    flow('fbw_bulk_delete', { type: 'delete_record', config: { objectName: 'fbw_task', filter: { stage: 'done' }, multi: true } }),
  ],
} as never, { strict: false });

function realtimePlugin() {
  const subs = new Map<string, { handler: (e: any) => unknown; opts?: { object?: string } }>();
  let n = 0;
  const bus = {
    events: [] as any[],
    async publish(event: any) {
      if (String(event.type).startsWith('data.records.')) bus.events.push(event);
      for (const s of subs.values()) if (!s.opts?.object || s.opts.object === event.object) await s.handler(event);
    },
    async subscribe(_c: string, handler: any, opts?: any) { const id = `s-${++n}`; subs.set(id, { handler, opts }); return id; },
    async unsubscribe(id: string) { subs.delete(id); },
  };
  return { bus, plugin: { name: 'dogfood.hand-realtime', version: '0.0.0', init: async (ctx: any) => { ctx.registerService('realtime', bus); } } };
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 15)); };

type Row = Record<string, any>;

for (const posture of ['isolated', 'single'] as const) {
  describe(`a system flow's bulk write and its organization's webhooks, ${posture}`, () => {
    let stack: VerifyStack;
    let ql: any;
    const rt = realtimePlugin();
    const token: Record<string, string> = {};
    let orgA: string;
    let orgB: string | undefined;
    const previous = process.env.OS_TENANCY_POSTURE;
    const userId = async (email: string) => String((await ql.find('sys_user', { where: { email }, limit: 1, context: SYS }))[0]?.id);
    const allTasks = async (): Promise<Row[]> => ql.find('fbw_task', { limit: 500, context: SYS });
    const deliveries = async (): Promise<Row[]> => ql.find('sys_http_delivery', { limit: 500, context: SYS });
    const storeWebhook = (name: string, organization: string) =>
      ql.insert('sys_webhook', {
        name, object_name: 'fbw_task', triggers: ['bulk_update', 'bulk_delete'], url: 'https://hooks.example/stored',
        method: 'post', active: true, organization_id: organization,
      }, { context: { ...SYS, tenantId: organization } });

    beforeAll(async () => {
      process.env.OS_TENANCY_POSTURE = posture;
      stack = await bootStack(stackDef as never, {
        automation: true,
        ...(posture === 'isolated' ? { multiTenant: 'posture-only' as const } : { orgContext: true }),
        extraPlugins: [rt.plugin, new MessagingServicePlugin(), new WebhookOutboxPlugin()],
      });
      ql = await stack.kernel.getServiceAsync('objectql');
      token.operator = await stack.signIn();
      token.admin = await stack.signUp('fbw-admin@x.test');
      token.member = await stack.signUp('fbw-member@x.test');
      if (posture === 'isolated') {
        const createOrganization = async (as: string, slug: string) => {
          const made = await stack.apiAs(as, 'POST', '/auth/organization/create', { name: slug, slug });
          expect(made.status, await made.clone().text()).toBe(200);
          return String(((await made.json()) as { id: string }).id);
        };
        orgA = await createOrganization(token.admin, 'fbw-a');
        orgB = await createOrganization(await stack.signUp('fbw-other@x.test'), 'fbw-b');
        for (const email of ['admin@objectos.ai', 'fbw-member@x.test']) {
          await ql.insert('sys_member', { user_id: await userId(email), organization_id: orgA, role: 'member' }, { context: { ...SYS, tenantId: orgA } });
        }
        for (const t of Object.values(token)) {
          const active = await stack.apiAs(t, 'POST', '/auth/organization/set-active', { organizationId: orgA });
          expect(active.status, await active.clone().text()).toBe(200);
        }
        await storeWebhook('fbw_stored_b', orgB);
      } else {
        orgA = String((await ql.find('sys_organization', { context: SYS }))[0].id);
        const membership = (await ql.find('sys_member', { where: { user_id: await userId('fbw-admin@x.test') }, context: SYS }))[0];
        expect(membership).toBeDefined();
        await ql.update('sys_member', { id: membership.id, role: 'admin' }, { context: SYS });
      }
      await storeWebhook('fbw_stored_a', orgA);
      await settle();
    }, 180_000);

    afterAll(async () => {
      await stack?.stop?.();
      if (previous === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = previous;
    }, 120_000);

    /** Two open tasks in each organization, and no other task. */
    const seedTasks = async (...organizations: string[]) => {
      const left = await allTasks();
      if (left.length > 0) await ql.delete('fbw_task', { multi: true, where: {}, context: SYS });
      for (const organization of organizations) {
        for (const name of ['1', '2']) await ql.insert('fbw_task', { name, stage: 'open' }, { context: { ...SYS, tenantId: organization } });
      }
    };
    const stagesOf = async (organization: string) =>
      (await allTasks()).filter((r) => String(r.organization_id) === organization).map((r) => r.stage).sort();

    /**
     * Run one flow; answer the bulk events of the object and the outbox rows it caused, as `[webhook, organization]`.
     * `held` are the rows that say a change naming no organization was not sent.
     */
    const run = async (start: () => Promise<unknown>) => {
      const before = new Set((await deliveries()).map((r) => r.id));
      rt.bus.events.length = 0;
      await start();
      await settle();
      const caused = (await deliveries()).filter((r) => !before.has(r.id));
      const isHeld = (r: Row) => String(r.error ?? '').startsWith('Not sent: a bulk change');
      const rows = caused.filter((r) => !isHeld(r));
      return {
        events: rt.bus.events.filter((e) => e.object === 'fbw_task').map((e) => e.payload as Row),
        delivered: rows.map((r) => [String(r.ref_id).startsWith('declared') ? 'declared' : 'stored', r.organization_id ?? null]).sort(),
        held: caused.filter(isHeld),
      };
    };
    const startedBy = (who: string, flowName: string) => async () => {
      const res = await stack.apiAs(token[who], 'POST', `/automation/${flowName}/trigger`, {});
      const text = await res.text();
      expect(res.status, text).toBe(200);
      expect(text).toContain('"success":true');
    };

    const expectDeliveredTo = (seen: Awaited<ReturnType<typeof run>>, type: string) => {
      expect(seen.events).toHaveLength(1);
      expect(seen.events[0]).toMatchObject({ type, matched: 2, organizationId: orgA });
      expect(seen.delivered).toEqual([['declared', orgA], ['stored', orgA]]);
    };

    for (const [who, label] of [
      ['operator', 'the platform administrator'],
      ['admin', 'an organization administrator'],
      ['member', 'an ordinary member'],
    ] as const) {
      it(`started by ${label}: the same rows, one event of the organization, delivered to its webhooks and no other's`, async () => {
        await seedTasks(...[orgA, orgB].filter((id): id is string => !!id));

        expectDeliveredTo(await run(startedBy(who, 'fbw_bulk_update')), 'data.records.updated');
        expect(await stagesOf(orgA)).toEqual(['done', 'done']);
        if (orgB) expect(await stagesOf(orgB)).toEqual(['open', 'open']);

        // The other organization's rows match the delete's filter too, and stay.
        if (orgB) await ql.update('fbw_task', { stage: 'done' }, { multi: true, where: { organization_id: orgB }, context: SYS });
        expectDeliveredTo(await run(startedBy(who, 'fbw_bulk_delete')), 'data.records.deleted');
        expect(await stagesOf(orgA)).toEqual([]);
        if (orgB) expect(await stagesOf(orgB)).toEqual(['done', 'done']);
      });
    }

    if (posture === 'isolated') {
      it('a run for no caller that declares its organization, as a schedule does, is delivered to that one and no other', async () => {
        await seedTasks(orgA, orgB!);
        const automation: any = await stack.kernel.getServiceAsync('automation');

        for (const [flowName, type] of [['fbw_bulk_update', 'data.records.updated'], ['fbw_bulk_delete', 'data.records.deleted']] as const) {
          const seen = await run(async () => {
            const result = await automation.execute(flowName, { event: 'schedule', startedBySystem: true, tenantId: orgA });
            expect(result?.success, JSON.stringify(result)).toBe(true);
          });
          expectDeliveredTo(seen, type);
          expect(await stagesOf(orgB!)).toEqual(['open', 'open']);
        }
        expect(await stagesOf(orgA)).toEqual([]);
      });

      it('a before-hook that changes the rows’ organization: the write is stored as before, and the event names none', async () => {
        await seedTasks(orgA, orgB!);
        const automation: any = await stack.kernel.getServiceAsync('automation');
        let moving = true;
        ql.registerHook('beforeUpdate', (ctx: any) => {
          if (moving) ctx.input.data.organization_id = orgB;
        }, { object: 'fbw_task' });

        const seen = await run(async () => {
          const result = await automation.execute('fbw_bulk_update', { event: 'schedule', startedBySystem: true, tenantId: orgA });
          expect(result?.success, JSON.stringify(result)).toBe(true);
        });
        moving = false;

        expect(await stagesOf(orgA)).toEqual([]);
        expect(await stagesOf(orgB!)).toEqual(['done', 'done', 'open', 'open']);
        expect(seen.events).toHaveLength(1);
        expect(seen.events[0]).not.toHaveProperty('organizationId');
        expect(seen.delivered).toEqual([]);
      });
    } else {
      it('a second organization in the install: the event names none, and an organization\'s webhook does not receive it', async () => {
        const second = await ql.insert('sys_organization', { name: 'fbw-second', slug: 'fbw-second' }, { context: SYS });
        await seedTasks(orgA, String(second.id));

        const seen = await run(startedBy('admin', 'fbw_bulk_update'));

        // `single` has no wall between them: the rows reached are the ones reached before.
        expect(await stagesOf(orgA)).toEqual(['done', 'done']);
        expect(await stagesOf(String(second.id))).toEqual(['done', 'done']);
        expect(seen.events).toHaveLength(1);
        expect(seen.events[0].matched).toBe(4);
        expect(seen.events[0]).not.toHaveProperty('organizationId');
        expect(seen.delivered.filter(([hook]) => hook === 'stored')).toEqual([]);

        // Its administrator finds a row that says so, and not how many records or by whom.
        expect(seen.held).toHaveLength(1);
        const [row] = seen.held;
        expect(row).toMatchObject({ organization_id: orgA, status: 'dead', attempts: 0, label: 'data.records.updated' });
        const payload = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
        expect(Object.keys(payload).sort()).toEqual(['action', 'object', 'timestamp']);

        // A second change within the hour leaves no second row.
        expect((await run(startedBy('admin', 'fbw_bulk_delete'))).held).toEqual([]);
      });
    }
  });
}
