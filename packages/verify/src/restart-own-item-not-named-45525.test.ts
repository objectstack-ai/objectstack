// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45525] After a restart, the start log does not tell an operator to delete
 * or rename an item that works.
 *
 * One app ships an item of each type. A package made at run time saves its own
 * item of the same name. Both are served at their own package's address, and
 * both flows run. FROM: the second boot named the saved items as served by no
 * read, and the saved flow as one that never runs. TO: it names neither.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
// The harness loads this on first use; loaded here, no case's time limit pays for it.
import '@objectstack/service-automation';
import { bootStack, type VerifyStack } from './index.js';

const CASE_LIMIT = 240_000;
const ACME = 'com.verify.acme45525';
const OTHER = 'com.verify.other45525';

const object = (name: string) => ({
  name, label: name, nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' } },
});
const items = (whose: string) => ({
  hook: {
    name: 'shared_hook', label: `${whose} hook`, object: [`${whose}_ping`], events: ['beforeInsert'],
    body: { language: 'js', source: `ctx.input.title = ctx.input.title + ' by ${whose}';` },
  },
  page: { name: 'shared_page', label: `${whose} page`, type: 'app', regions: [] },
  action: { name: 'shared_action', label: `${whose} action`, objectName: `${whose}_ping`, type: 'url', target: '/x', locations: ['record_page'] },
  flow: {
    name: 'shared_flow', label: `${whose} flow`, type: 'record_change', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: `${whose}_ping`, triggerType: 'record-after-create' } },
      { id: 'write', type: 'create_record', label: 'Write', config: { objectName: `${whose}_log`, fields: { title: `${whose} ran` } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
  },
});
const shipped = items('acme');
const app = {
  manifest: { id: ACME, name: 'acme', namespace: 'acme', version: '1.0.0', type: 'app' },
  requires: ['automation', 'triggers'],
  objects: [object('acme_ping'), object('acme_log')],
  hooks: [shipped.hook], pages: [shipped.page], actions: [shipped.action], flows: [shipped.flow],
};

describe('[#45525] the second boot, over items a run-time package saved under shipped names', () => {
  let dir: string;
  let stack: VerifyStack | undefined;
  let admin: string;
  const said: string[] = [];

  async function boot(): Promise<void> {
    await stack?.stop();
    stack = await bootStack(app as never, { databaseFile: join(dir, 'verify.db') } as never);
    admin = await stack.signIn();
  }
  const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await stack!.apiAs(admin, method, path, body as never);
    const answer = (await res.json().catch(() => ({}))) as any;
    expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
    return answer.data ?? answer;
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'verify-45525-'));
    await boot();
    await ok('POST', '/packages', { id: OTHER, name: 'other', namespace: 'other', version: '1.0.0', type: 'app' });
    for (const name of ['other_ping', 'other_log']) await ok('PUT', `/meta/object/${name}?package=${OTHER}`, object(name));
    for (const [type, item] of Object.entries(items('other'))) await ok('PUT', `/meta/${type}/${item.name}?package=${OTHER}`, item);
    for (const level of ['warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { said.push(args.map(String).join(' ')); });
    }
    await boot();
  }, CASE_LIMIT);
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  }, CASE_LIMIT);

  it('serves and runs the items of both packages, and names none of them as unserved', async () => {
    for (const [whose, id] of [['acme', ACME], ['other', OTHER]] as const) {
      for (const [type, item] of Object.entries(items(whose))) {
        const served = await ok('GET', `/meta/${type}/${item.name}?package=${id}`);
        expect((served.item ?? served).label, `${type} of ${whose}`).toBe(item.label);
      }
      const ping = await ok('POST', `/data/${whose}_ping`, { title: 'made' });
      expect((ping.record ?? ping).title, `the hook of ${whose}`).toBe(`made by ${whose}`);
      await expect.poll(async () => (await ok('GET', `/data/${whose}_log`)).records.map((r: { title: string }) => r.title),
        { timeout: 20_000, message: `the flow of ${whose}` }).toEqual([`${whose} ran`]);
    }
    // The upgrade impact report runs after the boot; its finding would be said by now.
    expect(said.filter((line) => line.includes('[metadata_sealed_overlay_unserved]'))).toEqual([]);
    expect(said.filter((line) => line.includes('the stored one never does'))).toEqual([]);
  }, CASE_LIMIT);
});
