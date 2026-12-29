// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] An object gets the field that names its business unit from an
 * `object_extension`, saved on a running server: a sharing rule by that field follows the
 * saves of its records from then on, on that server and on a peer that hears of the save.
 *
 * Two kernels over one SQLite file, each with its own engine, metadata protocol and sharing
 * plugin, and the real cluster bridge between them. The extension goes through the
 * protocol's own save door, which announces it under its own type and never as an object.
 *
 * One of the two servers writes at a time, so neither waits for the other's hold of the file.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { MetadataClusterBridgePlugin } from '@objectstack/service-cluster';
import type { IPubSub, PubSubHandler } from '@objectstack/spec/contracts';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const APP = 'com.pin.unitext';
const PAIR = `${APP}.custom`;
const ORDER = 'unitext_order';
const FIELD = 'unit__c';
const RULE = 'srule_unitext';
const SYSTEM = { context: { isSystem: true, tenantId: 'org_a' } } as never;

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

/** Every publish reaches every server, the sender included. */
function sharedBus(): IPubSub {
  const heard = new Map<string, Set<PubSubHandler<unknown>>>();
  return {
    async publish(channel, payload) {
      for (const handler of [...(heard.get(channel) ?? [])]) await handler({ channel, payload, publishedAt: Date.now() } as never);
    },
    subscribe(channel, handler) {
      const handlers = heard.get(channel) ?? new Set();
      heard.set(channel, handlers);
      handlers.add(handler as PubSubHandler<unknown>);
      return () => handlers.delete(handler as PubSubHandler<unknown>);
    },
    async close() {},
  };
}

async function server(filename: string, nodeId: string, pubsub: IPubSub) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename } }));
  await kernel.use({
    name: `test.cluster.${nodeId}`, type: 'standard' as const, version: '1.0.0',
    async init(ctx: any) { ctx.registerService('cluster', { nodeId, driver: 'test-bus', pubsub, lock: {}, kv: {}, counter: {}, async close() {} }); },
    async start() {},
  } as never);
  await kernel.use(new MetadataClusterBridgePlugin());
  await kernel.use(new AppPlugin({
    manifest: { id: APP, name: 'Unit by extension', version: '1.0.0', namespace: 'unitext' },
    objects: [{ name: ORDER, label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
  }));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  cleanup.push(() => kernel.shutdown());
  return { engine: await kernel.getServiceAsync<any>('objectql'), protocol: await kernel.getServiceAsync<any>('protocol') };
}

describe('[ADR-0172] a business unit field that an extension adds while the servers run', () => {
  it('has the saves on the server that stored it, and on its peer, move the grant with the unit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-46294-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const bus = sharedBus();
    const one = await server(join(dir, 'shared.sqlite'), 'one', bus);
    const peer = await server(join(dir, 'shared.sqlite'), 'peer', bus);
    for (const { protocol } of [one, peer]) {
      await protocol.installPackage({
        manifest: { id: PAIR, name: 'unitext_custom', version: '1.0.0', type: 'app', namespace: 'unitext_custom', dependencies: { [APP]: '^1' } }, overwrite: true,
      });
    }
    for (const id of ['bu_east', 'bu_south']) await one.engine.insert('sys_business_unit', { id, name: id, kind: 'department', active: true }, SYSTEM);

    const heard: string[] = [];
    peer.protocol.onMetadataMutation(({ type }: { type: string }) => { heard.push(type); });
    await one.protocol.saveMetaItem({
      type: 'object_extension', name: ORDER, packageId: PAIR,
      item: { extend: ORDER, fields: { [FIELD]: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' } } },
    });
    await vi.waitFor(() => { expect(heard).toEqual(['object_extension']); });
    await one.engine.insert('sys_sharing_rule', {
      id: RULE, name: 'orders_by_unit', label: 'Orders by unit', object_name: ORDER, criteria_json: '{"name":"open"}',
      recipient_type: 'field', recipient_id: FIELD, recipient_expand_as: 'business_unit', access_level: 'read', active: true,
    }, SYSTEM);

    for (const [name, { engine }] of Object.entries({ one, peer })) {
      const units = async () => (await engine.find('sys_record_share', { where: { source_id: RULE, record_id: name }, ...(SYSTEM as object) }))
        .map((row: { recipient_id: string }) => row.recipient_id);
      await engine.insert(ORDER, { id: name, name: 'open', [FIELD]: 'bu_east' }, SYSTEM);
      expect(await units(), name).toEqual(['bu_east']);
      await engine.update(ORDER, { id: name, [FIELD]: 'bu_south' }, SYSTEM);
      expect(await units(), name).toEqual(['bu_south']);
    }
  }, 120_000);
});
