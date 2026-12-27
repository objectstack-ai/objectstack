// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 60 — four in-process boots over a SQLite file, each composing what `os serve` mounts around a host config (plugin-auth among it, imported cold on the first)

/**
 * A host plugin whose `dependencies` name the sign-in plugin, on the boot the
 * `os migrate` and `os audit` commands share (#45349). `os serve` mounts that
 * plugin and starts such a host; this boot refused it: "Dependency
 * 'com.objectstack.auth' not found for plugin …".
 *
 * Pinned: the host boots, its objects are planned, and it loads after the
 * identity objects; a plugin whose `init()` needs the `auth` SERVICE ends the
 * boot with a sentence that says sign-in does not run here, or is left out and
 * named where the caller asks for that; a dependency nothing supplies is still
 * the kernel's own refusal.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Paid at collection, not in a case's clocked window: the modules the source
// under test loads with `await import(…)` (check:test-source-alias).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-auth';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';
import { bootSchemaStack } from './schema-migrate.js';
import { SignInNotRunError } from './sign-in-dependency.js';

const NAME = 'com.example.os45349.ledger';
const OBJECT = 'os45349_ledger';
const dirs: string[] = [];
const saved = { artifact: process.env.OS_ARTIFACT_PATH, secret: process.env.OS_AUTH_SECRET, node: process.env.NODE_ENV };
const restore = (key: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
};

const boot = (body: string, options: { needs?: string; requiresServices?: string; leaveOut?: boolean } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'os-45349-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'objectstack.config.ts'), `
export default {
  manifest: { id: 'com.example.os45349', name: 'os45349', version: '1.0.0', type: 'app', namespace: 'os45349' },
  objects: [{ name: 'os45349_note', label: 'Note', fields: { title: { type: 'text' } } }],
  plugins: [{
    name: '${NAME}', version: '1.0.0', type: 'standard',
    dependencies: ['com.objectstack.engine.objectql', '${options.needs ?? 'com.objectstack.auth'}'],
    ${options.requiresServices ? `requiresServices: ['${options.requiresServices}'],` : ''}
    async init(ctx) {
      ${body}
      ctx.getService('manifest').register({
        id: '${NAME}', name: 'Ledger', version: '1.0.0', type: 'plugin', scope: 'system',
        objects: [{ name: '${OBJECT}', label: 'Ledger', fields: { title: { type: 'text' } } }],
      });
    },
    async start() {},
  }],
};
`);
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  return bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${join(dir, 'main.db')}`, projectRoot: dir,
    // `os migrate plan`'s boot.
    composeHostStack: true, composeServedPlatform: true, deferSchemaDdl: true, readOnlyProbe: true,
    ...(options.leaveOut ? { leaveOutUncomposable: true } : {}),
  });
};
const planned = (stack: Awaited<ReturnType<typeof boot>>) => stack.pendingSchemaWork.map((work) => work.table);

beforeAll(() => {
  process.env.OS_AUTH_SECRET = '4534'.repeat(16);
  delete process.env.NODE_ENV;
});
afterAll(() => {
  restore('OS_ARTIFACT_PATH', saved.artifact);
  restore('OS_AUTH_SECRET', saved.secret);
  restore('NODE_ENV', saved.node);
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('a host plugin that depends on the sign-in plugin (#45349)', () => {
  it('boots, after the identity objects, and its objects are planned beside theirs', async () => {
    const stack = await boot("if (!ctx.getService('objectql').getObject('sys_user')) throw new Error('loaded before the identity objects');");
    try {
      expect(planned(stack)).toEqual(expect.arrayContaining([OBJECT, 'sys_user']));
      expect(stack.composition.notes.join('\n')).toContain(`'${NAME}' depend(s) on the sign-in plugin`);
    } finally {
      await stack.shutdown();
    }
  }, 60_000);

  it.each([
    ['asks for it in init()', "ctx.getService('auth');", undefined],
    ['declares it in requiresServices', '', 'auth'],
  ])('one that needs the auth service (%s) ends the boot, saying that sign-in does not run here', async (_, body, requiresServices) => {
    await expect(boot(body, { ...(requiresServices ? { requiresServices } : {}) }).then((stack) => stack.shutdown()))
      .rejects.toThrow(new SignInNotRunError(NAME).message);
  }, 60_000);

  it('where the caller leaves such a plugin out, it is named and the rest is composed', async () => {
    const stack = await boot("ctx.getService('auth');", { leaveOut: true });
    try {
      expect(stack.composition.notComposed).toEqual([expect.stringContaining(`'${NAME}'`)]);
      expect(planned(stack)).toContain('os45349_note');
    } finally {
      await stack.shutdown();
    }
  }, 60_000);

  it('any other missing dependency is refused as before', async () => {
    await expect(boot('', { needs: 'com.example.absent' }).then((stack) => stack.shutdown())).rejects.toThrow("'com.example.absent'");
  }, 60_000);
});
