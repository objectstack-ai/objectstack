// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45058] Three packages of three namespaces hold an object hook of ONE name,
// on a real boot: one shipped in code, two saved through the metadata door.
// Each hook watches its own package's object and one object of the shipping
// package, and writes its mark into the record, so a record's `trail` names
// the hooks that ran on it, how often, and in what order.
//
// FROM (measured on main b799800d over these doors): the saved hooks never ran
// beside the shipped one; of two saved ones alone, one ran. TO: every hook runs,
// once per write, live, after a restart and after an edit; and when one is
// deleted, or its package is disabled or uninstalled, the others go on.
//
// The order is each hook's `priority`, lower first, whichever package holds it.
// A hook of a DISABLED package is not judged here: only that the others run.
//
// Which saved rows are bound beside a shipped hook is
// `packages/objectql/src/authored-hook-selection-45058.test.ts`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 120_000;
const ACME = 'com.dogfood.acme45058';
const OTHER = 'com.dogfood.other45058';
const THIRD = 'com.dogfood.third45058';
const NAME = 'stamp_trail';

const ping = (whose: string) => ({
  name: `${whose}_ping`, label: 'Ping', nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' }, trail: { type: 'text', label: 'Trail' } },
});
const hook = (whose: string, priority: number, mark = whose) => ({
  name: NAME, label: `${whose} hook`, object: [...new Set([`${whose}_ping`, 'acme_ping'])], events: ['beforeInsert'], priority,
  body: { language: 'js', source: `ctx.input.trail = (ctx.input.trail || '') + '${mark};';` },
});
const app = {
  manifest: { id: ACME, name: 'acme', namespace: 'acme', version: '1.0.0', type: 'app' },
  objects: [ping('acme')],
  hooks: [hook('acme', 100)],
};

describe('object hooks of one name in several packages (#45058)', () => {
  let dir: string;
  let stack: VerifyStack | undefined;
  let admin: string;

  /** Boot the app over the one database; called again, it is a restart. */
  async function boot(): Promise<void> {
    await stack?.stop();
    stack = await bootStack(app as never, { databaseFile: join(dir, 'verify.db') } as never);
    admin = await stack.signIn();
  }
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-45058-'));
    await boot();
  }, CASE_LIMIT);
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  }, CASE_LIMIT);

  const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await stack!.apiAs(admin, method, path, body as never);
    const answer = (await res.json().catch(() => ({}))) as any;
    expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
    return answer.data ?? answer;
  };
  const save = (type: string, packageId: string, item: { name: string }) =>
    ok('PUT', `/meta/${type}/${item.name}?package=${packageId}`, item);
  /** The marks the hooks left on one new record of `<whose>_ping`. */
  const trail = async (whose: string): Promise<string | null> => {
    const created = await ok('POST', `/data/${whose}_ping`, { title: 'by hand' });
    return (created.record ?? created).trail ?? null;
  };
  /** The re-bind a hook's save or delete raises is not awaited by its door. */
  const settles = (whose: string) => expect.poll(() => trail(whose), { timeout: 10_000 });

  it('each runs once on its own writes, and each goes on when another is edited, deleted, disabled or uninstalled', async () => {
    expect(await trail('acme'), 'the shipped hook alone').toBe('acme;');
    for (const [id, whose, priority] of [[OTHER, 'other', 50], [THIRD, 'third', 200]] as const) {
      await ok('POST', '/packages', { id, name: whose, namespace: whose, version: '1.0.0', type: 'app' });
      await save('object', id, ping(whose));
      await save('hook', id, hook(whose, priority));
    }
    const everyOneRuns = async (other: string, when: string) => {
      await settles('acme').toBe(`${other};acme;third;`);
      expect([await trail('other'), await trail('third')], when).toEqual([`${other};`, 'third;']);
    };
    await everyOneRuns('other', 'live');

    await boot();
    await everyOneRuns('other', 'restarted');

    await save('hook', OTHER, hook('other', 50, 'edited'));
    await everyOneRuns('edited', 'one of them edited');

    await ok('PATCH', `/packages/${OTHER}/disable`);
    expect(await trail('acme'), 'the others beside a disabled package').toContain('acme;third;');
    expect(await trail('third')).toBe('third;');
    await ok('PATCH', `/packages/${OTHER}/enable`);
    await everyOneRuns('edited', 'enabled again');

    await ok('DELETE', `/meta/hook/${NAME}?package=${OTHER}`);
    await settles('acme').toBe('acme;third;');
    expect([await trail('other'), await trail('third')], 'one of them deleted').toEqual([null, 'third;']);

    await ok('DELETE', `/packages/${THIRD}`);
    await settles('acme').toBe('acme;');
  }, CASE_LIMIT);
});
