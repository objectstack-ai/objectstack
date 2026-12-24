// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0150 D5, ADR-0130 D4, #44415] A flow a stack of several packages holds
// ITSELF is reached at the namespace the stack declares, on a real boot: the
// real engine, registry, `/automation` doors, self-hosted inbound hook and
// install door.
//
// The stack's own id has no package record, so no namespace address reached
// its flows (`404`; `409` where one of its packages shares the namespace), and
// the bare address is refused once a package of another namespace holds the
// name. The unit pins are in objectql's
// `manifest-service-residual-bare-name.test.ts` and runtime's
// `automation-stack-namespace-address.hono.integration.test.ts`; what only a
// boot shows is the real engine running the right package's flow from the
// address, and the address outliving the other package's install and a restart.

import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { ApiTriggerPlugin } from '@objectstack/trigger-api';
import { defineStack } from '@objectstack/spec';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';

const BOOT_TIMEOUT = 300_000;
const CASE_TIMEOUT = 120_000;

const SUITE = 'com.qa.suite44415';
const OTHER = 'com.qa.other44415';
const NAME = 'qa_suite_welcome';
const HOOK = 'qa_suite_hook';
/** Probe sentinels, not credentials. */
const SUITE_SECRET = 'pin-44415-suite-hook';
const OTHER_SECRET = 'pin-44415-other-hook';

const flow = (label: string) => ({
  name: NAME, label, type: 'autolaunched', status: 'active',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});
const hooked = (label: string, secret: string) => ({
  ...flow(label), name: HOOK, type: 'api',
  nodes: [{ id: 'start', type: 'start', label: 'Start', config: { hookId: 'h1', secret } }, { id: 'end', type: 'end', label: 'End' }],
});
const object = (name: string) => ({
  name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } },
});

/** Two packages of the stack, one in the stack's own namespace, and two flows no package declares. */
const suite = defineStack({
  manifest: { id: SUITE, namespace: 'suite', name: 'qa_suite', version: '1.0.0', type: 'app' },
  requires: ['automation', 'triggers'],
  packages: [
    { manifest: { id: `${SUITE}.core`, namespace: 'suite', name: 'qa_suite_core', version: '1.0.0', type: 'module', objects: [object('suite_item')] } },
    { manifest: { id: `${SUITE}.extra`, namespace: 'extra', name: 'qa_suite_extra', version: '1.0.0', type: 'module', objects: [object('extra_item')] } },
  ],
  flows: [flow('suite flow'), hooked('suite hook', SUITE_SECRET)],
} as never);

/** A package of another namespace that ships a flow under each of the two names. */
const other = {
  manifest: {
    id: OTHER, namespace: 'other', name: 'qa_other', version: '1.0.0', type: 'app', scope: 'project',
    engines: { protocol: `^${PROTOCOL_MAJOR}` },
    objects: [object('other_item')],
    flows: [flow('other flow'), hooked('other hook', OTHER_SECRET)],
  },
};

describe('a flow the stack itself holds, at the stack\'s namespace address, on a real boot (#44415)', () => {
  let stack: VerifyStack;
  let admin: string;
  let dir: string;
  let enqueued: string[] = [];

  /** The queue the hook enqueues to: records the name, runs nothing. */
  const queue = {
    name: 'com.objectstack.service.queue', type: 'standard', version: '1.0.0',
    async init(ctx: any) {
      ctx.registerService('queue', {
        publish: async (name: string) => { enqueued.push(name); return `msg_${enqueued.length}`; },
        subscribe: async () => {},
        unsubscribe: async () => {},
      });
    },
    async start() {},
  };
  const boot = async () => {
    stack = await bootStack(suite as never, {
      automation: true,
      extraPlugins: [
        queue as never,
        new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installs') }),
        new ApiTriggerPlugin() as never,
      ],
    });
    admin = await stack.signIn();
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  /** The label of the flow `path` reads, or `STATUS CODE`. */
  const read = async (path: string) => {
    const { status, body } = await call('GET', path);
    return status === 200 ? body?.data?.label : `${status} ${body?.error?.code}`;
  };
  const automation = () => (stack.kernel as any).getService('automation');
  /** How many runs the engine holds of `packageId`'s own flow. */
  const runsOf = async (packageId: string) => {
    const key = automation().flowSlotKey(packageId, NAME);
    return key === undefined ? 0 : (await automation().listRuns(key)).length;
  };
  /** Post a signed body to an inbound hook; the status, and the queue it reached. */
  const post = async (address: string, secret: string) => {
    enqueued = [];
    const body = '{}';
    const t = Math.floor(Date.now() / 1000);
    const signature = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`, 'utf8').digest('hex')}`;
    const res = await stack.api(`/automation/hooks/${address}/h1`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-objectstack-signature': signature }, body,
    });
    return [res.status, enqueued];
  };
  /** The namespace address reads, lists and runs the stack's own flow, and nobody else's. */
  const expectAddressReachesTheStack = async () => {
    expect(await read(`/automation/suite/${NAME}`)).toBe('suite flow');
    expect((await call('GET', `/automation/suite/${NAME}/runs`)).status).toBe(200);
    const before = [await runsOf(SUITE), await runsOf(OTHER)];
    for (const path of [`/automation/suite/${NAME}/trigger`, `/automation/trigger/suite/${NAME}`]) {
      const run = await call('POST', path, { params: {} });
      expect(run.status, JSON.stringify(run.body)).toBe(200);
    }
    expect([await runsOf(SUITE), await runsOf(OTHER)]).toEqual([before[0] + 2, before[1]]);
  };
  const expectBothHeld = async () => {
    await expectAddressReachesTheStack();
    expect(await read(`/automation/other/${NAME}`)).toBe('other flow');
    // The bare address and the environment's keep their refusals.
    expect(await read(`/automation/${NAME}`)).toBe('409 RESOURCE_CONFLICT');
    expect(await read(`/automation/_env/${NAME}`)).toBe('409 RESOURCE_CONFLICT');
    // Each namespace's hook verifies its own flow's secret and reaches its own flow's queue.
    expect(await post(`suite/${HOOK}`, SUITE_SECRET)).toEqual([202, [`flow-api:${SUITE}/${HOOK}`]]);
    expect(await post(`suite/${HOOK}`, OTHER_SECRET)).toEqual([401, []]);
    expect(await post(`other/${HOOK}`, OTHER_SECRET)).toEqual([202, [`flow-api:${OTHER}/${HOOK}`]]);
    expect(await post(HOOK, SUITE_SECRET)).toEqual([401, []]);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-44415-'));
    await boot();
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers while the stack alone holds the name, beside the bare address', async () => {
    await expectAddressReachesTheStack();
    expect(await read(`/automation/${NAME}`)).toBe('suite flow');
    // CONTROL: the namespace of the stack's other package holds no such flow.
    expect(await read(`/automation/extra/${NAME}`)).toBe('409 RESOURCE_CONFLICT');
    expect(await post(`suite/${HOOK}`, SUITE_SECRET)).toEqual([202, [`flow-api:${HOOK}`]]);
    expect(await post(HOOK, SUITE_SECRET)).toEqual([202, [`flow-api:${HOOK}`]]);
    expect(await post(`extra/${HOOK}`, SUITE_SECRET)).toEqual([401, []]);
  }, CASE_TIMEOUT);

  it('answers after a package of another namespace installs flows of the same names, and after a restart that finds both', async () => {
    const installed = await call('POST', '/marketplace/install-local', other);
    expect(installed.status, JSON.stringify(installed.body)).toBeLessThan(300);
    await expectBothHeld();

    await stack.stop();
    await boot();
    await expectBothHeld();
  }, BOOT_TIMEOUT);
});
