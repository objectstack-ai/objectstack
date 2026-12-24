// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44079] A stack of several packages holds a flow, an inbound hook and a
// connector ITSELF, and a writable package of another namespace saves an item
// under each of the names, through the metadata door, on a real boot.
//
// Pinned, live and after a restart:
//   - the namespace address of each serves its own item: `suite/NAME` the
//     stack's, `other/NAME` the package's. This is where a caller of the bare
//     address moves to;
//   - the bare address refuses, `409` naming both, and `401` for the inbound
//     hook, which takes no request signed with either secret;
//   - an inbound hook takes a request signed with its own flow's secret only.
//
// And of items saved BEFORE the stack shipped the names: after the upgrade that
// brings them, the package's flow and inbound hook run and its connector is
// reached, beside the stack's. FROM: they stopped with that upgrade, and the
// bare address reached the stack's item in their place.
//
// An outgoing webhook of each package is sent once both are saved. After a
// restart the saved one is not, beside a stack's item and beside a package's
// alike, so nothing is pinned of it there.
//
// The metadata doors of all sixteen types are runtime's
// `meta-own-item-beside-stack-item-44079.integration.test.ts`; the address of a
// stack's own flow alone is `stack-flow-namespace-address-44415.dogfood.test.ts`.
// Every value is a probe sentinel, not a credential, and nothing here dials out.

import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { bootStack, type VerifyStack } from '@objectstack/verify';

/** Up to three boots, and every post waits for the run it starts. */
const CASE_LIMIT = 240_000;
/** The stop waits for the delivery in flight, which waits for `hooks.example` to fail to resolve. */
const STOP_LIMIT = 120_000;
const SUITE = 'com.dogfood.suite44079';
const OTHER = 'com.dogfood.other44079';
const FLOW = 'shared_welcome';
const HOOK = 'shared_inbound';
const CONNECTOR = 'shared_api';
const WEBHOOK = 'shared_webhook';
const SECRETS = { suite: 'pin-44079-suite', other: 'pin-44079-other' };
type Whose = keyof typeof SECRETS;
const SYSTEM = { isSystem: true } as const;

const ping = (whose: Whose) => ({
  name: `${whose}_ping`, label: 'Ping', nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' } },
});
/** A flow whose run writes one record titled `<whose> <name>` in its own package's object. */
const flow = (whose: Whose, name: string, start: Record<string, unknown> = {}) => ({
  name, label: `${whose} flow`, type: name === HOOK ? 'api' : 'autolaunched', status: 'active',
  // An inbound hook has no caller to run as.
  ...(name === HOOK ? { runAs: 'system' } : {}),
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: start },
    { id: 'mark', type: 'create_record', label: 'Mark', config: { objectName: `${whose}_ping`, fields: { title: `${whose} ${name}` } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'mark' }, { id: 'e2', source: 'mark', target: 'end' }],
});
const inbound = (whose: Whose) => flow(whose, HOOK, { hookId: 'h1', secret: SECRETS[whose] });
/** An instance an administrator connects. Nothing dials these hosts before a connect is completed. */
const connector = (whose: Whose) => ({
  name: CONNECTOR, label: `${whose} connector`, type: 'api', description: whose,
  provider: 'rest', providerConfig: { baseUrl: 'https://vendor.example.com' },
  auth: {
    type: 'oauth2', grant: 'authorization_code', clientSource: 'installer', scopes: [`${whose}.read`],
    authorizationUrl: 'https://idp.example.com/authorize', tokenUrl: 'https://idp.example.com/token',
  },
});
const webhook = (whose: Whose) => ({
  name: WEBHOOK, label: `${whose} webhook`, object: `${whose}_ping`, triggers: ['create'], url: `https://hooks.example/${whose}`,
});

/** A release of the stack; one of its packages is in the stack's own namespace. */
const suite = (version: string, own: Record<string, unknown>) => ({
  manifest: { id: SUITE, name: 'suite', namespace: 'suite', version, type: 'app' },
  requires: ['automation', 'triggers', 'queue', 'job'],
  objects: [],
  packages: [{ manifest: { id: `${SUITE}.core`, name: 'suite_core', namespace: 'suite', version, type: 'module', objects: [ping('suite')] } }],
  ...own,
});
const OWN = { flows: [flow('suite', FLOW), inbound('suite')], connectors: [connector('suite')], webhooks: [webhook('suite')] };

/** The realtime service the engine publishes to and the webhook dispatcher subscribes through. */
function realtimePlugin() {
  const subs = new Map<string, { handler: (event: any) => unknown; object?: string }>();
  let n = 0;
  const bus = {
    async publish(event: any) {
      for (const s of subs.values()) if (!s.object || s.object === event.object) await s.handler(event);
    },
    async subscribe(_channel: string, handler: (event: any) => unknown, opts?: { object?: string }) {
      subs.set(`s-${++n}`, { handler, ...(opts?.object ? { object: opts.object } : {}) });
      return `s-${n}`;
    },
    async unsubscribe(id: string) { subs.delete(id); },
  };
  return { name: 'dogfood.hand-realtime', version: '0.0.0', init: async (ctx: any) => { ctx.registerService('realtime', bus); } };
}

describe('a stack\'s own item beside one another package saved under its name, on a real boot (#44079)', () => {
  let dir: string | undefined;
  let stack: VerifyStack | undefined;
  let admin: string;
  const origin = process.env.OS_BASE_URL;

  // The redirect URI of a connect is the deployment's fixed origin, never the request's (ADR-0143 D5).
  beforeAll(() => { process.env.OS_BASE_URL ??= 'https://dogfood.example.com'; });
  afterAll(() => { if (origin === undefined) delete process.env.OS_BASE_URL; });
  afterEach(async () => {
    await stack?.stop();
    stack = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  }, STOP_LIMIT);

  /** Boot `release` over the case's one database; called again, it is a restart. */
  async function boot(release: unknown): Promise<void> {
    await stack?.stop();
    dir ??= mkdtempSync(join(tmpdir(), 'dogfood-44079-'));
    stack = await bootStack(release as never, {
      databaseFile: join(dir, 'verify.db'),
      extraPlugins: [realtimePlugin(), new MessagingServicePlugin(), new WebhookOutboxPlugin(), new ConnectorRestPlugin()],
    } as never);
    admin = await stack.signIn();
  }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack!.apiAs(admin, method, path, body as never);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answered = await call(method, path, body);
    expect(answered.status, `${method} ${path}: ${JSON.stringify(answered.body)}`).toBeLessThan(300);
    return answered.body.data ?? answered.body;
  };
  const at = (type: string, name: string, packageId = OTHER) => `/meta/${type}/${name}?package=${packageId}`;
  /** The writable package, with an item under each name the stack uses or will use. */
  async function saveTheOthers(): Promise<void> {
    await ok('POST', '/packages', { id: OTHER, name: 'Other', namespace: 'other', version: '1.0.0', type: 'app' });
    await ok('PUT', at('object', 'other_ping'), ping('other'));
    await ok('PUT', at('flow', FLOW), flow('other', FLOW));
    await ok('PUT', at('flow', HOOK), inbound('other'));
    await ok('PUT', at('connector', CONNECTOR), connector('other'));
    await ok('PUT', at('webhook', WEBHOOK), webhook('other'));
    // The re-arm a metadata write raises is not awaited by the door.
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const engine = () => stack!.kernel.getServiceAsync('objectql') as Promise<any>;
  /** The titles of the records the runs wrote, in both packages. */
  async function written(): Promise<string[]> {
    const ql = await engine();
    const out: string[] = [];
    for (const object of ['suite_ping', 'other_ping']) {
      if (!ql.registry.getObject(object)) continue;
      const found = await ql.find(object, { context: SYSTEM });
      out.push(...(Array.isArray(found) ? found : found.records).map((row: { title: string }) => row.title));
    }
    return out;
  }
  const since = async (before: readonly string[]) => {
    const rest = await written();
    for (const title of before) rest.splice(rest.indexOf(title), 1);
    return rest;
  };
  /** Trigger the flow at `address`: what ran, or `STATUS CODE`. */
  async function trigger(address: string): Promise<string> {
    const before = await written();
    const { status, body } = await call('POST', `/automation/${address}/trigger`, { params: {} });
    if (status !== 200) return `${status} ${body?.error?.code}`;
    await expect.poll(() => since(before), { timeout: 10_000 }).toHaveLength(1);
    return (await since(before))[0]!;
  }
  /** One post signed with each secret and one unsigned: the ones accepted, and the flow each ran. Every other answer is 401. */
  async function accepts(address: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const secret of [...Object.keys(SECRETS) as Whose[], undefined]) {
      const before = await written();
      const body = JSON.stringify({ probe: secret ?? 'unsigned' });
      const t = Math.floor(Date.now() / 1000);
      const signature = secret && `t=${t},v1=` + createHmac('sha256', SECRETS[secret]).update(`${t}.${body}`, 'utf8').digest('hex');
      const res = await stack!.raw(`/api/v1/automation/hooks/${address}/h1`, {
        method: 'POST', body, headers: { 'Content-Type': 'application/json', ...(signature ? { 'x-objectstack-signature': signature } : {}) },
      });
      if (res.status === 401) {
        expect(await since(before), `${address}, ${secret ?? 'unsigned'}`).toEqual([]);
        continue;
      }
      expect(res.status, `${address}, ${secret ?? 'unsigned'}: ${await res.text()}`).toBe(202);
      await expect.poll(() => since(before), { timeout: 10_000 }).toHaveLength(1);
      out[secret ?? 'unsigned'] = (await since(before))[0]!;
    }
    return out;
  }
  /** The scope the connector at `address` asks its vendor for when a connect is begun, or `STATUS CODE`. A begin stores and dials nothing. */
  async function connection(address: string): Promise<string> {
    const { status, body } = await call('POST', `/automation/connectors/${address}/connection`, { clientId: 'pin-client', clientSecret: 'pin-client-secret' });
    if (status !== 200) return `${status} ${body?.error?.code}`;
    return new URL(body?.data?.authorizationUrl).searchParams.get('scope') ?? 'no scope';
  }
  /** The label of the flow the metadata doors read, or `STATUS CODE`; `/layers` answers it as its `effective` layer, and `/published` takes no package. */
  async function metadata(packageId?: string): Promise<string[]> {
    const out: string[] = [];
    for (const door of ['', '/layers', ...(packageId === undefined ? ['/published'] : [])]) {
      const { status, body } = await call('GET', `/meta/flow/${FLOW}${door}${packageId === undefined ? '' : `?package=${packageId}`}`);
      const data = body?.data ?? body;
      out.push(status === 200 ? (data?.effective ?? data?.item ?? data)?.label : `${status} ${body?.error?.code ?? body?.code}`);
    }
    return out;
  }
  /** What the three addresses of each item answer. */
  const addresses = async () => ({
    metadata: { suite: await metadata(SUITE), other: await metadata(OTHER), bare: await metadata() },
    flow: { suite: await trigger(`suite/${FLOW}`), other: await trigger(`other/${FLOW}`), bare: await trigger(FLOW) },
    hook: { suite: await accepts(`suite/${HOOK}`), other: await accepts(`other/${HOOK}`), bare: await accepts(HOOK) },
    connector: { suite: await connection(`suite/${CONNECTOR}`), other: await connection(`other/${CONNECTOR}`), bare: await connection(CONNECTOR) },
  });
  /** The declared webhooks a record of `whose` enqueues a delivery for. */
  async function sentFor(whose: Whose): Promise<string[]> {
    // The dispatcher reads its subscriptions once a minute; read them now.
    await ((await stack!.kernel.getServiceAsync('webhook.autoEnqueuer')) as any).refresh();
    const ql = await engine();
    const read = async (): Promise<any[]> => ql.find('sys_http_delivery', { where: { source: 'webhook' }, limit: 500, context: SYSTEM });
    const before = new Set((await read()).map((d) => d.id));
    await ok('POST', `/data/${whose}_ping`, { title: 'by hand' });
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return (await read()).filter((d) => !before.has(d.id)).map((d) => String(d.ref_id)).sort();
  }

  const BOTH = {
    metadata: {
      suite: ['suite flow', 'suite flow'], other: ['other flow', 'other flow'],
      bare: ['409 RESOURCE_CONFLICT', '409 RESOURCE_CONFLICT', '409 RESOURCE_CONFLICT'],
    },
    flow: { suite: `suite ${FLOW}`, other: `other ${FLOW}`, bare: '409 RESOURCE_CONFLICT' },
    hook: { suite: { suite: `suite ${HOOK}` }, other: { other: `other ${HOOK}` }, bare: {} },
    connector: { suite: 'suite.read', other: 'other.read', bare: '409 RESOURCE_CONFLICT' },
  };

  it('saved beside the stack\'s: each namespace address serves its own, the bare one refuses, live and after a restart', async () => {
    await boot(suite('1.0.0', OWN));
    const alone = await addresses();
    expect({ flow: alone.flow.bare, hook: alone.hook.bare, connector: alone.connector.bare }, 'the stack alone holds the names').toEqual({
      flow: `suite ${FLOW}`, hook: { suite: `suite ${HOOK}` }, connector: 'suite.read',
    });
    expect([alone.flow.suite, alone.hook.suite, alone.connector.suite]).toEqual([BOTH.flow.suite, BOTH.hook.suite, BOTH.connector.suite]);

    await saveTheOthers();
    expect(await addresses(), 'live').toEqual(BOTH);
    expect([await sentFor('suite'), await sentFor('other')]).toEqual([[`declared:${SUITE}/${WEBHOOK}`], [`declared:${OTHER}/${WEBHOOK}`]]);

    await boot(suite('1.0.0', OWN));
    expect(await addresses(), 'restarted').toEqual(BOTH);
  }, CASE_LIMIT);

  it('saved before the stack shipped the names: both run after the upgrade that brings them, each at its namespace address', async () => {
    await boot(suite('1.0.0', {}));
    await saveTheOthers();
    const before = await addresses();
    expect({ flow: before.flow.bare, hook: before.hook.bare, connector: before.connector.bare }, 'the package alone holds the names').toEqual({
      flow: `other ${FLOW}`, hook: { other: `other ${HOOK}` }, connector: 'other.read',
    });

    await boot(suite('1.1.0', OWN));
    expect(await addresses(), 'upgraded').toEqual(BOTH);
  }, CASE_LIMIT);
});
