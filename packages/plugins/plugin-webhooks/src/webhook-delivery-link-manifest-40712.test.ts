// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40712] The delivery → webhook lookup rides this plugin's manifest as an
// extension of messaging's `sys_http_delivery`, so it exists exactly where
// `sys_webhook` does. Declared on messaging's own object (mounted for every
// app), it pointed at an object apps without this plugin never register, and
// the audit plugin's activity-text guard then refused even the platform admin
// every activity query naming no parent (dogfood `activity-text-predicate`).

import { describe, expect, it } from 'vitest';
import { HttpDelivery } from '@objectstack/service-messaging';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';
import { SysHttpDeliveryWebhookLink, SysWebhook } from './sys-webhook.object.js';

type AnyRec = Record<string, any>;

async function manifestsRegisteredBy(plugin: { init(ctx: any): Promise<void> | void }): Promise<AnyRec[]> {
  const manifests: AnyRec[] = [];
  const ctx = {
    getService: (name: string) => (name === 'manifest' ? { register: (m: AnyRec) => manifests.push(m) } : undefined),
    registerService: () => {},
    registerServiceFactory: () => {},
    replaceService: () => {},
    getServiceScoped: async () => undefined,
    getServices: () => new Map(),
    hook: () => {},
    trigger: async () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    getKernel: () => undefined,
  };
  await plugin.init(ctx);
  return manifests;
}

describe('#40712 — the webhook manifest contributes the delivery lookup', () => {
  it('registers sys_webhook and extends sys_http_delivery with webhook_id, in one manifest', async () => {
    const manifests = await manifestsRegisteredBy(new WebhookOutboxPlugin({ autoEnqueue: false }));
    const schema = manifests.find((m) => (m.objects ?? []).some((o: AnyRec) => o?.name === SysWebhook.name));
    expect(schema?.objectExtensions).toEqual([SysHttpDeliveryWebhookLink]);
    expect(SysHttpDeliveryWebhookLink).toMatchObject({
      extend: HttpDelivery.name,
      fields: { webhook_id: { type: 'lookup', reference: SysWebhook.name } },
    });
  });

  it('messaging\'s own object names no reference into sys_webhook', () => {
    const refs = (Object.values((HttpDelivery as AnyRec).fields ?? {}) as AnyRec[])
      .filter((f: AnyRec) => f?.type === 'lookup' || f?.type === 'master_detail')
      .map((f: AnyRec) => f.reference);
    expect(refs).not.toContain(SysWebhook.name);
  });
});
