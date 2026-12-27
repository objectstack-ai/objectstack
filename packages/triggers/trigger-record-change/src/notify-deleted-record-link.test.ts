// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39770] The link of a notification that a real delete sends.
 *
 * A `notify` step that names no link opens the record its run is about, except
 * the record a delete removed. The step reads that off the run's `event`, which
 * is what THIS trigger hands over: the flow's own trigger word. So the pair is
 * asserted together here, over a real kernel, SQLite and a real delete; the
 * step's own cases are in `service-automation`'s `notify-node.test.ts`.
 *
 * An array of trigger words is not a case: it is refused when the flow is bound
 * and starts no run (`array-form-refusal-end-to-end.test.ts`).
 *
 * `@objectstack/service-automation` resolves to its BUILT `dist/`, as in the
 * other end-to-end files of this package.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const sys = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as never;

const open: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (open.length) await open.pop()?.();
});

/** What the `notify` step handed to messaging, in order: its title and its click-through record. */
type Sent = Array<{ title: unknown; source: unknown }>;

async function boot(): Promise<{ ql: ObjectQL; automation: AutomationEngine; sent: Sent }> {
  const sent: Sent = [];
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.use(new RecordChangeTriggerPlugin());
  await kernel.use({
    name: 'test.recording-messaging',
    version: '1.0.0',
    init(ctx: { registerService(name: string, service: unknown): void }) {
      ctx.registerService('messaging', {
        async emit(n: { payload?: { title?: unknown }; source?: unknown }) {
          sent.push({ title: n.payload?.title, source: n.source });
          return { notificationId: `n_${sent.length}`, delivered: 1, failed: 0 };
        },
      });
    },
  } as never);
  await kernel.bootstrap();
  open.push(() => kernel.shutdown());

  const ql = kernel.getService<ObjectQL>('objectql');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(() => driver.disconnect());
  ql.registerDriver(driver as never, true);
  for (const name of ['ticket', 'ticket_task']) {
    ql.registry.registerObject({ name, label: name, fields: { title: { name: 'title', type: 'text' }, ticket: { name: 'ticket', type: 'text' } } } as never, 'test', 'test');
  }
  await installDefaultOrganization(ql as never);
  return { ql, automation: kernel.getService<AutomationEngine>('automation'), sent };
}

type Step = { id: string; type: string; config: Record<string, unknown> };

/**
 * start → each step in turn → end. With `triggerType` the flow starts on a
 * change of `ticket`, as the system: no person made the write. A flow it calls
 * may not run as the system then, and only notifies.
 */
function flow(name: string, steps: Step[], triggerType?: string) {
  const nodes = [
    { id: 'start', type: 'start', label: 'Start', ...(triggerType ? { config: { objectName: 'ticket', triggerType } } : {}) },
    ...steps.map((step) => ({ label: step.id, ...step })),
    { id: 'end', type: 'end', label: 'End' },
  ];
  return {
    name, label: name, type: 'autolaunched', status: 'active', ...(triggerType ? { runAs: 'system' } : {}),
    nodes, edges: nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: node.id })),
  } as never;
}

const notify = (title: string): Step => ({ id: 'tell', type: 'notify', config: { recipients: ['user_1'], title } });

describe('[#39770] a notification about a deleted record does not link to it', () => {
  it.each(['record-after-delete', 'record-before-delete'])('%s: sent, with no link', async (triggerType) => {
    const { ql, automation, sent } = await boot();
    automation.registerFlow('on_delete', flow('on_delete', [notify('Ticket removed')], triggerType));
    const { id } = (await ql.insert('ticket', { title: 'Pump' }, sys)) as { id: string };
    await ql.delete('ticket', { where: { id }, ...(sys as object) } as never);
    await expect.poll(() => sent).toEqual([{ title: 'Ticket removed', source: undefined }]);
  });

  it('record-after-update, the control: the link opens the record', async () => {
    const { ql, automation, sent } = await boot();
    automation.registerFlow('on_update', flow('on_update', [notify('Ticket changed')], 'record-after-update'));
    const { id } = (await ql.insert('ticket', { title: 'Pump' }, sys)) as { id: string };
    await ql.update('ticket', { id, title: 'Valve' }, sys);
    await expect.poll(() => sent).toEqual([{ title: 'Ticket changed', source: { object: 'ticket', id } }]);
  });

  it('a flow the delete flow calls has no link either, and one it starts per stored record links to that record', async () => {
    const { ql, automation, sent } = await boot();
    automation.registerFlow('called', flow('called', [notify('From the called flow')]));
    automation.registerFlow('per_task', flow('per_task', [notify('A task lost its ticket')]));
    automation.registerFlow('on_delete', flow('on_delete', [
      { id: 'call', type: 'subflow', config: { flowName: 'called' } },
      { id: 'tasks', type: 'get_record', config: { objectName: 'ticket_task', filter: { ticket: { dialect: 'cel', source: 'record.id' } }, limit: 10, outputVariable: 'tasks' } },
      { id: 'each', type: 'map', config: { collection: { dialect: 'cel', source: 'tasks' }, flowName: 'per_task', itemObject: 'ticket_task' } },
    ], 'record-after-delete'));
    const { id } = (await ql.insert('ticket', { title: 'Pump' }, sys)) as { id: string };
    const task = (await ql.insert('ticket_task', { title: 'Order a seal', ticket: id }, sys)) as { id: string };
    await ql.delete('ticket', { where: { id }, ...(sys as object) } as never);
    await expect.poll(() => sent).toEqual([
      { title: 'From the called flow', source: undefined },
      { title: 'A task lost its ticket', source: { object: 'ticket_task', id: task.id } },
    ]);
  });
});
