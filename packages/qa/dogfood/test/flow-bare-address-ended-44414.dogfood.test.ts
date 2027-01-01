// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The write that ends a flow's bare address says so in its answer
// (`flow-bare-address-ended` on `advisories`), at every door of a booted
// server: a live save, a publish, and an install. Two packages
// of two namespaces may each hold a flow of one name; from then on a call that
// names neither is refused `409`, and each flow answers at its namespace
// address. Each case calls the flow by its bare address before and after the
// write, and by the two addresses the line names: what the line says is what a
// caller meets.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';

import { ensurePair } from './customization-pair.js';

const BASE = 'com.dogfood.flow-address';
const PAIR = `${BASE}.custom`;
const RULE = 'flow-bare-address-ended';
/** One shipped flow per door, so each case ends an address of its own. */
const DOORS = ['saved', 'published', 'managed', 'copied', 'paired'] as const;
const nameOf = (door: string) => `take_${door}`;

const flow = (name: string, label: string) => ({
  name, label, type: 'autolaunched' as const, status: 'active' as const, version: 1,
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

const stackDef = defineStack({
  manifest: { id: BASE, namespace: 'fad', version: '0.0.0', type: 'app', name: 'Flow address' },
  requires: ['automation'],
  flows: DOORS.map((door) => flow(nameOf(door), `Shipped ${door}`)),
});

describe('dogfood: the write that ends a flow\'s bare address says so', () => {
  let stack: VerifyStack;
  let token: string;
  let dir: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    return { status: res.status, text, json: (text ? JSON.parse(text) : {}) as any };
  };
  const ok = async (method: string, path: string, body?: unknown) => {
    const answer = await call(method, path, body);
    expect(answer.status, `${method} ${path}: ${answer.text}`).toBeLessThan(300);
    return answer.json;
  };
  const trigger = async (address: string) => (await call('POST', `/automation/${address}/trigger`, {})).status;
  const install = (body: Record<string, unknown>) => ok('POST', '/marketplace/install-local', body);
  const ended = (answer: any): any[] => ((answer?.data?.advisories ?? answer?.advisories ?? []) as any[]).filter((a) => a.rule === RULE);

  /** `write` ends the bare address of `door`'s flow, and answers one line whose addresses both run. */
  const endsAddress = async (door: string, namespace: string, write: () => Promise<any>) => {
    const name = nameOf(door);
    expect(await trigger(name)).toBe(200);
    const lines = ended(await write());
    expect(await trigger(name)).toBe(409);
    expect(lines.map((line) => line.where)).toEqual([`flow "${name}"`]);
    for (const address of [`fad/${name}`, `${namespace}/${name}`]) {
      expect(lines[0].hint).toContain(`/api/v1/automation/${address}/trigger`);
      expect(await trigger(address), address).toBe(200);
    }
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-flow-address-'));
    stack = await bootStack(stackDef, {
      databaseFile: join(dir, 'app.db'),
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
    });
    token = await stack.signIn();
    await ok('POST', '/packages', { manifest: { id: 'com.dogfood.desk', name: 'Desk', version: '1.0.0', type: 'app', namespace: 'desk' } });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const DESK = 'package=com.dogfood.desk';

  it('a save that is live at once, and not the next save', async () => {
    const save = () => ok('PUT', `/meta/flow/${nameOf('saved')}?${DESK}`, flow(nameOf('saved'), 'Desk saved'));
    await endsAddress('saved', 'desk', save);
    expect(ended(await save())).toEqual([]);
  });

  it('the publish of a draft, and not its save', async () => {
    const name = nameOf('published');
    expect(ended(await ok('PUT', `/meta/flow/${name}?${DESK}&mode=draft`, flow(name, 'Desk published')))).toEqual([]);
    await endsAddress('published', 'desk', () => ok('POST', `/meta/flow/${name}/publish?${DESK}`, {}));
  });

  const file = (id: string, namespace: string, door: string, more: Record<string, unknown> = {}) =>
    ({ id, name: namespace, namespace, version: '1.0.0', type: 'app', flows: [flow(nameOf(door), `${namespace} ${door}`)], ...more });

  it('a managed install, and not its upgrade', async () => {
    const at = (version: string) => install({ manifest: { ...file('com.dogfood.depot', 'depot', 'managed'), version } });
    await endsAddress('managed', 'depot', () => at('1.0.0'));
    expect(ended(await at('1.1.0'))).toEqual([]);
  });

  it('an unmanaged copy, which takes no name that is held: refused, and nothing ends', async () => {
    const answer = await call('POST', '/marketplace/install-local', {
      manifest: file('com.dogfood.kiosk', 'kiosk', 'copied', { installModes: ['managed', 'unmanaged'] }), installMode: 'unmanaged',
    });
    expect(answer.status, answer.text).toBe(409);
    expect(await trigger(nameOf('copied'))).toBe(200);
  });

  it('a base\'s own customization package: its flow of the base\'s name is the base\'s, so nothing ends', async () => {
    await ensurePair(stack, token, BASE);
    const name = nameOf('paired');
    const answer = await install({
      manifest: {
        id: PAIR, name: 'Customization', version: '0.1.0', namespace: 'fad_custom', dependencies: { [BASE]: '^0' },
        flows: [{ ...flow(name, 'Ours'), overrides: { package: BASE, basedOn: '0.0.0' } }],
      },
    });
    expect(ended(answer)).toEqual([]);
    expect(await trigger(name)).toBe(200);
  });

  it('a flow of that customization package\'s own, of a name a third package holds', async () => {
    const name = 'take_third';
    await ok('PUT', `/meta/flow/${name}?${DESK}`, flow(name, 'Desk third'));
    expect(await trigger(name)).toBe(200);
    const lines = ended(await install({
      manifest: { id: PAIR, name: 'Customization', version: '0.2.0', namespace: 'fad_custom', dependencies: { [BASE]: '^0' }, flows: [flow(name, 'Ours')] },
    }));
    expect(await trigger(name)).toBe(409);
    expect(lines.map((line) => line.where)).toEqual([`flow "${name}"`]);
  });
});
