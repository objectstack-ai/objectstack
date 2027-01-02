// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48137] An upgrade script from its source file to the artifact: `os build`
 * writes the function as a `body` and states the platform release, and it and
 * `os validate` refuse a script the package cannot run.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import Compile from '../src/commands/compile';
import Validate from '../src/commands/validate';
import { linkSpec } from './helpers/define-stack-fixture.js';

// The dist-resolved deps the commands reach through dynamic `import()`s, paid
// for at module load (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';

const RUN_TIMEOUT = 60_000;
const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

async function run(command: { run: (argv: string[], options: { root: string }) => Promise<unknown> }, argv: string[]) {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
    return true;
  }) as never);
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
  } catch (error) {
    const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof exit !== 'number') throw error;
    code = exit;
  } finally {
    spy.mockRestore();
  }
  return { code, stdout: chunks.join('') };
}

/** The app of the design's example: it reads `state`, and writes `total` of one object. */
const logic = (fieldRead = 'state', context = 'UpgradeScriptContext'): string => `
import type { ${context} } from '@objectstack/spec/system';
const LIMIT = 200;
export async function fillTotal(ctx: ${context}) {
  const open = { total: { $null: true }, ${fieldRead}: 'open' };
  const bills = ctx.api.object('bnd_bill');
  const rows = await bills.find({ where: open, fields: ['id', 'amount'], orderBy: [{ field: 'id' }], limit: LIMIT });
  await bills.updateEach(rows.map((row) => ({ where: { id: row.id, ...open }, data: { total: row.amount } })));
  return { cursor: rows.at(-1)?.id ?? null, done: rows.length < LIMIT };
}
`;

let root = '';
const app = (label: string, { script = '', code = logic(), platform = '' } = {}): { config: string; out: string } => {
  const dir = join(root, label);
  mkdirSync(join(dir, 'src/logic'), { recursive: true });
  linkSpec(dir);
  writeFileSync(join(dir, 'src/logic/fill-total.ts'), code);
  writeFileSync(join(dir, 'objectstack.config.ts'), `import { defineStack, defineUpgradeScript } from '@objectstack/spec';
import { fillTotal } from './src/logic/fill-total.js';

export default defineStack({
  manifest: { id: 'com.example.bills', name: 'Bills', namespace: 'bnd', version: '1.1.0', type: 'app',
    engines: { protocol: '^${PROTOCOL_MAJOR}'${platform ? `, platform: '${platform}'` : ''} } },
  objects: [{
    name: 'bnd_bill', label: 'Bill', pluralLabel: 'Bills', sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name' }, state: { type: 'text', label: 'State' },
      amount: { type: 'number', label: 'Amount' }, total: { type: 'number', label: 'Total' } },
    listViews: { all: { type: 'grid', label: 'All', columns: ['name', 'state', 'amount', 'total'] } },
  }, {
    name: 'bnd_other', label: 'Other', pluralLabel: 'Others', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } },
  }],
  apps: [{ name: 'bnd_app', label: 'Bills',
    navigation: [{ id: 'nav_bills', type: 'object', objectName: 'bnd_bill', label: 'Bills' }] }],
  upgradeScripts: [defineUpgradeScript({
    name: 'fill_total', version: '1.1.0', description: 'Copies the amount of an open bill to its total.',
    objects: ['bnd_bill'], handler: fillTotal, capabilities: ['api.read', 'api.write'], timeoutMs: 20_000, memoryMb: 64,
    ...({ ${script} }),
  })],
});
`);
  return { config: join(dir, 'objectstack.config.ts'), out: join(dir, 'dist/objectstack.json') };
};
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'os-upgrade-scripts-')); });
afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });

describe('an upgrade script', () => {
  it('is a body in the artifact, which states the platform release it needs', async () => {
    const { config, out } = app('good');
    const { code, stdout } = await run(Compile, [config, '--output', out]);
    expect(stdout).toContain("manifest.engines.platform: '>=19.2.0'");
    expect(code).toBe(0);
    const artifact = JSON.parse(readFileSync(out, 'utf8'));
    expect(artifact.manifest.engines).toEqual({ protocol: `^${PROTOCOL_MAJOR}`, platform: '>=19.2.0' });
    const [script] = artifact.upgradeScripts;
    expect(script).toMatchObject({
      name: 'fill_total', version: '1.1.0', objects: ['bnd_bill'], timeoutMs: 20_000,
      body: { language: 'js', capabilities: ['api.read', 'api.write'], memoryMb: 64 },
    });
    expect(script.body).not.toHaveProperty('timeoutMs');
    expect(script).not.toHaveProperty('handler');
    expect(script.body.source).toContain('bnd_bill');
    expect((await run(Validate, [config])).code).toBe(0);
  }, RUN_TIMEOUT);

  it.each([
    ['above', { script: "version: '1.2.0'," }, /belongs to release 1\.2\.0/],
    ['mail', { script: "capabilities: ['email.send']," }, /cannot be granted 'email\.send'/],
    ['gone', { code: logic('old_state') }, /names the field 'old_state' of 'bnd_bill'/],
    ['unlisted', { script: "objects: ['bnd_other']," }, /`objects` does not list/],
    ['foreign', { script: "objects: ['bnd_bill', 'sys_user']," }, /lists 'sys_user', which this package neither declares nor extends/],
    ['ungranted', { script: "capabilities: ['api.read']," }, /api\.write/],
    ['range', { platform: '^18.0.0' }, /admits no platform release that runs upgrade scripts/],
    ['context', { code: logic().replace('limit: LIMIT });', 'limit: LIMIT }); ctx.email;') }, /email/],
  ])('is refused by `os build` and `os validate`: %s', async (label, parts, expected) => {
    const { config, out } = app(label, parts);
    for (const argv of [[Compile, [config, '--json', '--output', out]], [Validate, [config, '--json']]] as const) {
      const { code, stdout } = await run(argv[0], [...argv[1]]);
      expect(stdout).toMatch(expected);
      expect(code).toBe(1);
    }
    expect(existsSync(out)).toBe(false);
  }, RUN_TIMEOUT);
});
