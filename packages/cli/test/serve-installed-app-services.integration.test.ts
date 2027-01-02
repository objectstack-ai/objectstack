// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48202] A start mounts the flow, trigger and approval services an INSTALLED
 * app requires (ruling 8302147803) — asserted over the real `os serve` process,
 * because the choice is made in the command body, before any kernel stands.
 *
 * Two boots of one host app that declares none of them:
 *
 *   - with an installed app that requires `automation`, `triggers`, `approvals`
 *     and `webhooks`, on a server that cannot resolve the approvals package. The first
 *     two are mounted, the third is one warning with the app and the service and
 *     the server still gets to its ready banner, and the fourth, which a start
 *     never turns on, is not mounted;
 *   - CONTROL: the same host with no installed app mounts none of them and says
 *     nothing of it.
 *
 * Which apps count and how a failure is held are unit-level, in
 * `src/utils/installed-app-capabilities.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runServe, type ServeRun } from './helpers/serve-process.js';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';

const APP = 'com.example.needs';
const STACK = `{
  manifest: { id: 'com.example.plainhost', namespace: 'plh', version: '1.0.0', name: 'Plain Host', type: 'app' },
  objects: [
    { name: 'plh_note', label: 'Note', pluralLabel: 'Notes', fields: { title: { type: 'text', label: 'Title' } } },
  ],
}`;
const WITHHOLD_APPROVALS = `
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier !== '@objectstack/plugin-approvals') return next(specifier, context);
  throw Object.assign(new Error("Cannot find package '@objectstack/plugin-approvals'"), { code: 'ERR_MODULE_NOT_FOUND' });
} });
`;

const dirs: string[] = [];
async function boot(withApp: boolean): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'os-installed-app-services-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'plain-host-fixture', private: true, type: 'module' }));
  writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSourceFromLiteral(STACK));
  linkSpec(dir);
  const home = join(dir, 'home');
  const ledger = join(home, 'installed-packages');
  mkdirSync(ledger, { recursive: true });
  const preload = join(dir, 'withhold.mjs');
  writeFileSync(preload, WITHHOLD_APPROVALS);
  if (withApp) {
    writeFileSync(join(ledger, `${APP}.json`), JSON.stringify({
      packageId: APP, versionId: 'v', manifestId: APP, version: '1.0.0', installedAt: '2027-01-01T00:00:00.000Z', installedBy: null,
      manifest: {
        id: APP, namespace: 'needs', version: '1.0.0', type: 'app', name: 'Needs',
        requires: ['automation', 'triggers', 'approvals', 'webhooks'],
      },
    }));
  }
  const run: ServeRun = await runServe(dir, [], {
    waitFor: /Press Ctrl\+C to stop/,
    timeoutMs: 90_000,
    env: { OS_HOME: home, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` },
  });
  expect(run.port, `${run.stdout}\n${run.stderr}`).toBeTypeOf('number');
  return `${run.stdout}\n${run.stderr}`;
}

let needed = '';
let plain = '';
beforeAll(async () => {
  [needed, plain] = await Promise.all([boot(true), boot(false)]);
}, 120_000);
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** The ready banner's list of what this boot mounted. */
const mounted = (out: string) => /Plugins: +\d+ loaded\s+(.+)/.exec(out)?.[1]?.split(', ') ?? [];

describe('os serve mounts what an installed app requires, of three services', () => {
  it('the flow and trigger services run', () => {
    expect(mounted(needed)).toEqual(expect.arrayContaining(['AutomationServicePlugin', 'RecordChangeTriggerPlugin', 'ScheduleTriggerPlugin']));
  });

  it('the one that cannot be loaded is one warning, and the server is up', () => {
    expect(needed.split(`The installed app "${APP}" requires "approvals", which could not be loaded`)).toHaveLength(2);
    expect(needed).toContain('The server starts without it, and what needs it does not work.');
  });

  it('a fourth service is not turned on', () => {
    expect(mounted(needed).join()).not.toMatch(/webhook/i);
    expect(needed).toContain(`"${APP}" requires "webhooks", which this server does not run`);
  });

  it('CONTROL: with no installed app the same host mounts none of them and says nothing', () => {
    expect(mounted(plain).length).toBeGreaterThan(0);
    expect(mounted(plain).join()).not.toMatch(/Automation|RecordChange|ScheduleTrigger|Approval/);
    expect(plain).not.toMatch(/installed app|could not be loaded: /);
    expect(mounted(needed).filter((name) => !mounted(plain).includes(name)).join()).toMatch(/Automation/);
  });
});
