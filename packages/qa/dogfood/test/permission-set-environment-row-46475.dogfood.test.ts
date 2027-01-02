// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46475] A package's save of a permission set beside the environment's own
// set of that name has one answer, whatever another package has stored, and no
// grant reads another set for it.
//
// Over a booted server and a database file that is restarted: the unit suite
// (`protocol.permission-set-name-cross-package.test.ts`) pins the door's answer
// over a double; only a boot shows that the reading of a grant takes the same
// row for the environment's, before the save, after it and after a restart.
//
// The stored rows are written with the system context, as an older release
// left them: no door creates a row of no package today (ADR-0070 D1).

import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { securityCatalogReaderOf } from '@objectstack/core';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { context: { isSystem: true, positions: [], permissions: [] } } as const;
const BOOT_TIMEOUT = 300_000;
const SET = 'envrow_reader';

const baseApp = defineStack({
  manifest: { id: 'com.dogfood.envrow', namespace: 'envrow', version: '0.0.1', type: 'app', name: 'envrow', engines: { protocol: '^19' } },
  objects: [ObjectSchema.create({
    name: 'envrow_note', label: 'Note', pluralLabel: 'Notes', fields: { title: Field.text({ label: 'Title', maxLength: 80 }) },
  })],
} as any);

/** Each holder's set is told by its label. */
const bodyOf = (label: string) => ({ name: SET, label, objects: { envrow_note: { allowRead: true } } });

interface Engine {
  insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  find(object: string, options?: unknown): Promise<Array<Record<string, unknown>>>;
}
const engineOf = async (stack: VerifyStack) => (await stack.kernel.getServiceAsync('objectql')) as unknown as Engine;

async function seed(stack: VerifyStack, packageId: string | null): Promise<void> {
  const now = new Date().toISOString();
  await (await engineOf(stack)).insert('sys_metadata', {
    type: 'permission', name: SET, package_id: packageId, scope: 'platform', state: 'active', version: 1, checksum: null,
    created_at: now, updated_at: now, metadata: JSON.stringify(bodyOf(packageId ?? 'environment')),
  }, SYS);
}

/** What a grant of the set reads, by the package its column names (`null`: none). */
async function grantReads(stack: VerifyStack): Promise<Record<string, string>> {
  const catalog = securityCatalogReaderOf(await engineOf(stack))!;
  const read = async (packageId?: string): Promise<string> => {
    const answer = await catalog.resolveReference!('permission', SET, packageId === undefined ? undefined : { packageId });
    return answer.status === 'resolved' ? String(answer.entry.definition.label) : answer.status;
  };
  return { none: await read(), 'app.d': await read('app.d'), 'app.x': await read('app.x') };
}

const roots: string[] = [];

describe('#46475: a permission set saved into a package beside the environment\'s own set of the name', () => {
  let stack: VerifyStack | undefined;
  afterEach(async () => {
    await stack?.stop();
    stack = undefined;
  });
  afterAll(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** A restarted server holding the environment's row and one of each package in `stored`. */
  async function serverWith(stored: string[], disabled: boolean): Promise<{ token: string; restart: () => Promise<void> }> {
    const root = mkdtempSync(join(tmpdir(), 'envrow-46475-'));
    roots.push(root);
    const databaseFile = join(root, 'deployment.db');
    const restart = async () => {
      await stack?.stop();
      stack = await bootStack(baseApp, { databaseFile });
    };
    await restart();
    const token = await stack!.signIn();
    for (const [id, namespace] of [['app.d', 'dd'], ['app.x', 'xx'], ['app.y', 'yy']]) {
      const made = await stack!.apiAs(token, 'POST', '/packages', { manifest: { id, namespace, version: '1.0.0', name: id, type: 'app' } } as never);
      expect(made.status, await made.clone().text()).toBeLessThan(300);
    }
    await seed(stack!, null);
    for (const packageId of stored) await seed(stack!, packageId);
    // Said both ways: the host keeps the switch in a state file of its own, which the cases of this file share.
    expect((await stack!.apiAs(token, 'PATCH', `/packages/app.d/${disabled ? 'disable' : 'enable'}`, {} as never)).status).toBe(200);
    await restart();
    return { token: await stack!.signIn(), restart };
  }

  const save = async (token: string, packageId: string, mode: 'draft' | 'publish') => {
    const res = await stack!.apiAs(token, 'PUT', `/meta/permission/${SET}?package=${packageId}${mode === 'draft' ? '&mode=draft' : ''}`, bodyOf(packageId) as never);
    return { status: res.status, text: await res.text() };
  };

  for (const disabled of [false, true]) {
    for (const stored of [[], ['app.d'], ['app.d', 'app.y']]) {
      it(`app.x is refused a new set, app.d ${disabled ? 'disabled' : 'enabled'}, stored beside it: ${stored.join(', ') || 'nothing'}; no grant reads another set`, async () => {
        const { token, restart } = await serverWith(stored, disabled);
        const before = await grantReads(stack!);
        expect(before).toMatchObject({ none: 'environment', ...(stored.length === 0 ? {} : { 'app.d': disabled ? 'not-found' : 'app.d' }) });

        for (const mode of ['draft', 'publish'] as const) {
          const answer = await save(token, 'app.x', mode);
          expect(answer.status, answer.text).toBe(422);
          expect(answer.text).toContain('NAMESPACE_CONFLICT');
          expect(answer.text).toContain('held by the environment catalog');
        }

        expect(await grantReads(stack!)).toEqual(before);
        await restart();
        expect(await grantReads(stack!)).toEqual(before);
      }, BOOT_TIMEOUT);
    }
  }

  it('a package edits the set it has stored beside a third package\'s, and every grant reads the set it read', async () => {
    const { token, restart } = await serverWith(['app.d', 'app.x'], false);
    const before = await grantReads(stack!);
    expect(before).toEqual({ none: 'environment', 'app.d': 'app.d', 'app.x': 'app.x' });

    for (const packageId of ['app.d', 'app.x']) {
      const answer = await save(token, packageId, 'publish');
      expect(answer.status, answer.text).toBe(200);
    }

    expect(await grantReads(stack!)).toEqual(before);
    await restart();
    expect(await grantReads(stack!)).toEqual(before);
  }, BOOT_TIMEOUT);
});
