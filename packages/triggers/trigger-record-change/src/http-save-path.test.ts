// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46238] A record save does not wait for the outside service that a flow's
 * durable `http` step calls, when no messaging HTTP outbox is wired.
 *
 * The step tells such a run by its `event`, which is what THIS trigger hands
 * over: the flow's own trigger word (`record-after-update`), not the name of
 * the hook. So the pair is asserted together here, over a real kernel, SQLite,
 * real writes and a real server that answers late; the step's own cases are in
 * `service-automation`'s `http-nodes.test.ts`.
 *
 * `@objectstack/service-automation` resolves to its BUILT `dist/`, as in the
 * other end-to-end files of this package.
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const sys = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as never;

/** Far longer than a save takes here. A save that waits for the answer sees it given. */
const LATE_MS = 3000;

const open: Array<() => unknown> = [];
afterEach(async () => {
  while (open.length) await open.pop()?.();
  vi.unstubAllEnvs();
});

/** A server that answers each request with `status` after `delayMs`, and counts both. */
async function serve(delayMs: number, status = 200) {
  const seen = { received: 0, answered: 0, url: '' };
  const server = createServer((_req, res) => {
    seen.received++;
    setTimeout(() => {
      seen.answered++;
      res.writeHead(status).end('{}');
    }, delayMs).unref();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  open.push(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  seen.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  return seen;
}

async function boot(): Promise<{ ql: ObjectQL; automation: AutomationEngine; errors: () => string[] }> {
  vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(() => driver.disconnect());
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  let logged: unknown[][] = [];
  await kernel.use({
    name: 'test.error-log',
    version: '1.0.0',
    init(ctx: { logger: { error: (...args: unknown[]) => void } }) {
      logged = vi.spyOn(ctx.logger, 'error').mock.calls;
    },
  } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.use(new RecordChangeTriggerPlugin());
  await kernel.bootstrap();
  open.push(() => kernel.shutdown());

  const ql = kernel.getService<ObjectQL>('objectql');
  ql.registerDriver(driver as never, true);
  ql.registry.registerObject({ name: 'ticket', label: 'Ticket', fields: { title: { name: 'title', type: 'text' } } } as never, 'test', 'test');
  await installDefaultOrganization(ql as never);
  return { ql, automation: kernel.getService<AutomationEngine>('automation'), errors: () => logged.map((args) => String(args[0])) };
}

type Step = { id: string; type: string; config: Record<string, unknown> };

/**
 * start → each step in turn → end. With `triggerType` the flow starts on a
 * change of `ticket`, as the system: no person made the write.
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

const send = (url: string): Step => ({ id: 'send', type: 'http', config: { url, method: 'POST', durable: true } });

const writes = {
  insert: (ql: ObjectQL) => ql.insert('ticket', { title: 'Pump' }, sys),
  update: (ql: ObjectQL, id: string) => ql.update('ticket', { id, title: 'Valve' }, sys),
  delete: (ql: ObjectQL, id: string) => ql.delete('ticket', { where: { id }, ...(sys as object) } as never),
};

/** A stored ticket, then `register`, then `write`: what the write alone sets off. */
async function saveAfter(ql: ObjectQL, register: () => void, write: keyof typeof writes): Promise<void> {
  const { id } = (await ql.insert('ticket', { title: 'Before the flow' }, sys)) as { id: string };
  register();
  await writes[write](ql, id);
}

describe('[#46238] a save and a durable http step with no outbox', () => {
  it.each<[string, keyof typeof writes]>([
    ['record-after-create', 'insert'],
    ['record-after-insert', 'insert'],
    ['record-after-update', 'update'],
    ['record-after-delete', 'delete'],
    ['record-after-write', 'insert'],
    ['record-after-write', 'update'],
  ])('%s: the %s returns before the server answers, and sends one request', async (triggerType, write) => {
    const server = await serve(LATE_MS);
    const { ql, automation } = await boot();
    await saveAfter(ql, () => automation.registerFlow('call_out', flow('call_out', [send(server.url)], triggerType)), write);
    expect(server.answered, 'the save did not wait for the answer').toBe(0);
    await expect.poll(() => server.received).toBe(1);
  }, 20_000);

  it('a request that fails is logged as an error, and is not sent again', async () => {
    const server = await serve(0, 500);
    const { ql, automation, errors } = await boot();
    await saveAfter(ql, () => automation.registerFlow('call_out', flow('call_out', [send(server.url)], 'record-after-update')), 'update');
    await expect.poll(() => errors().filter((line) => line.includes('failed and is lost'))).toHaveLength(1);
    expect(server.received).toBe(1);
  });

  it('a flow the run calls, and one it starts per item, do not hold the save either', async () => {
    const server = await serve(LATE_MS);
    const { ql, automation } = await boot();
    await saveAfter(ql, () => {
      automation.registerFlow('called', flow('called', [send(server.url)]));
      automation.registerFlow('call_out', flow('call_out', [
        { id: 'call', type: 'subflow', config: { flowName: 'called' } },
        { id: 'each', type: 'map', config: { collection: { dialect: 'cel', source: '["a", "b"]' }, flowName: 'called' } },
      ], 'record-after-update'));
    }, 'update');
    expect(server.answered, 'the save did not wait for the answers').toBe(0);
    await expect.poll(() => server.received).toBe(3);
  }, 20_000);

  it('CONTROL: a run before the write waits for the answer', async () => {
    const server = await serve(50);
    const { ql, automation } = await boot();
    await saveAfter(ql, () => automation.registerFlow('call_out', flow('call_out', [send(server.url)], 'record-before-update')), 'update');
    expect(server).toMatchObject({ received: 1, answered: 1 });
  });

  it('a run that goes on after a pause waits for the answer, and fails with it', async () => {
    const server = await serve(50, 500);
    const { ql, automation, errors } = await boot();
    await saveAfter(ql, () => automation.registerFlow('call_out', flow('call_out', [
      { id: 'hold', type: 'wait', config: { eventType: 'signal', signalName: 'go' } },
      send(server.url),
    ], 'record-after-update')), 'update');
    expect(server.received, 'the run is parked before the step').toBe(0);

    const [parked] = await automation.listRuns('call_out');
    const result = await automation.resume(parked!.id, { correlation: 'go' } as never);
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('500') });
    expect(server).toMatchObject({ received: 1, answered: 1 });
    expect(errors().filter((line) => line.includes('failed and is lost'))).toEqual([]);
  });
});
