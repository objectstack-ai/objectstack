// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0048 — end-to-end verification that the platform apps now live in their
 * own one-app packages and register under DISTINCT package ids.
 *
 * Boots a real ObjectQL engine, runs each app package's plugin `start()` against
 * a manifest service backed by `engine.registerApp` (exactly what the kernel
 * wires — see objectql plugin.ts: `register(m) => ql.registerApp(m)`), and
 * asserts each app resolves under `com.objectstack.{setup,account}` and that
 * they coexist (the multi-app-package ambiguity is gone).
 *
 * Studio is one of the same one-app packages but is no longer default-loaded
 * (it now lives in the console at `/_console/studio/...`), so cli/plugin-dev no
 * longer depend on `@objectstack/studio`. Setup + Account exercise the identical
 * app-split code path; asserting them keeps this regression intact without cli
 * re-taking a dependency purely for the test.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { createSetupAppPlugin } from '@objectstack/setup';
import { createAccountAppPlugin } from '@objectstack/account';
import { createWorkbenchAppPlugin } from '@objectstack/workbench';
import { isWritablePackage } from '@objectstack/metadata-protocol';

function makeCtx(engine: ObjectQL) {
  return {
    getService: (name: string) =>
      name === 'manifest' ? { register: (m: any) => engine.registerApp(m) } : undefined,
    registerService: () => {},
    getServices: () => new Map(),
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    hook: () => {},
  } as any;
}

describe('ADR-0048 — platform apps as one-app packages', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registry.logLevel = 'silent';
    const ctx = makeCtx(engine);
    for (const plugin of [createSetupAppPlugin(), createAccountAppPlugin(), createWorkbenchAppPlugin()]) {
      await plugin.init?.(ctx);
      await plugin.start(ctx);
    }
  });

  it('registers each app under its OWN package id', () => {
    expect(engine.registry.getItem<any>('app', 'setup', 'com.objectstack.setup')?._packageId).toBe(
      'com.objectstack.setup',
    );
    expect(engine.registry.getItem<any>('app', 'account', 'com.objectstack.account')?._packageId).toBe(
      'com.objectstack.account',
    );
    expect(engine.registry.getItem<any>('app', 'workbench', 'com.objectstack.workbench')?._packageId).toBe(
      'com.objectstack.workbench',
    );
  });

  it('the apps coexist and resolve by name (getApp)', () => {
    expect(engine.registry.getApp('setup')?.name).toBe('setup');
    expect(engine.registry.getApp('account')?.name).toBe('account');
    expect(engine.registry.getApp('workbench')?.name).toBe('workbench');
  });

  it('each app package owns a distinct namespace (no install-gate conflict)', () => {
    expect(engine.registry.getNamespaceOwners('setup')).toEqual(['com.objectstack.setup']);
    expect(engine.registry.getNamespaceOwners('account')).toEqual(['com.objectstack.account']);
    expect(engine.registry.getNamespaceOwners('workbench')).toEqual(['com.objectstack.workbench']);
  });

  it('records the app packages as installed', () => {
    const ids = engine.registry.getAllPackages().map((p: any) => p.manifest.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'com.objectstack.setup',
        'com.objectstack.account',
        'com.objectstack.workbench',
      ]),
    );
  });
});

// The built-in Workbench (工作台) is an ordinary platform app every environment
// receives at boot, NOT a kernel package: project scope and no lock, so an
// administrator may customize it through its `.custom` pair.
describe('the built-in Workbench app package', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registry.logLevel = 'silent';
    const plugin = createWorkbenchAppPlugin();
    await plugin.init?.(makeCtx(engine));
    await plugin.start(makeCtx(engine));
  });

  it('is a project-scope package (not a kernel one), read-only only as a booted code package', () => {
    expect(engine.registry.getPackage('com.objectstack.workbench')?.manifest?.scope).toBe('project');
    // ADR-0070: a booted code package is never a writable base, whatever its scope.
    expect(isWritablePackage(engine, 'com.objectstack.workbench')).toBe(false);
  });

  it('carries no lock and no capability gate', () => {
    const app = engine.registry.getApp('workbench') as any;
    expect(app?.protection).toBeUndefined();
    expect(app?._lock).toBeUndefined();
    expect(app?.requiredPermissions ?? []).toEqual([]);
  });

  it('presents its menu: home, approvals, tasks, notes, people', () => {
    const app = engine.registry.getApp('workbench') as any;
    expect((app?.navigation ?? []).map((item: any) => [item.id, item.type, item.componentRef ?? item.objectName])).toEqual([
      ['nav_workbench_home', 'component', 'workbench:home'],
      ['nav_workbench_approvals', 'component', 'approvals:inbox'],
      ['nav_workbench_tasks', 'object', 'sys_task'],
      ['nav_workbench_notes', 'object', 'sys_note'],
      ['nav_workbench_people', 'component', 'workbench:people'],
    ]);
  });
});
