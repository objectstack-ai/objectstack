// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D1] A stored or installed private object whose owner the platform
 * cannot read yet is loaded and named once at boot, at `warn`.
 */

import { describe, expect, it, vi } from 'vitest';
import type { PluginContext } from '@objectstack/core';
import { reportPrivateObjectsWithoutReadableOwner } from './private-object-owner-report.js';
import { SharingServicePlugin } from './sharing-plugin.js';

const object = (name: string, extra: Record<string, unknown>) => ({ name, fields: { name: { type: 'text' } }, ...extra });
const engineOf = (...objects: unknown[]) => ({ registry: { getAllObjects: () => objects } });

const ASSET = object('crm_asset', { sharingModel: 'private', ownership: 'business_unit' });
const BUDGET = object('crm_budget', { ownership: 'business_unit' });
const CLEAN = [
  object('crm_deal', { sharingModel: 'private' }),
  object('crm_stock', { sharingModel: 'public_read', ownership: 'business_unit' }),
  object('crm_link', { sharingModel: 'public_read', ownership: 'none' }),
  object('sys_asset', { sharingModel: 'private', ownership: 'none' }),
];
const LINK = object('crm_link', { sharingModel: 'private', ownership: 'none' });
const PULLED = object('erp_order', { sharingModel: 'private', managedBy: 'synced' });

describe('[ADR-0117 D1] the load finding of a private object with no readable owner', () => {
  it('names every such object in one warning, with the rule and what to change', () => {
    const log = { warn: vi.fn() };
    expect(reportPrivateObjectsWithoutReadableOwner(engineOf(BUDGET, ...CLEAN, ASSET), log)).toEqual(['crm_asset', 'crm_budget']);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const [message, meta] = log.warn.mock.calls[0];
    expect(message).toContain("'crm_asset', 'crm_budget'");
    expect(message).toContain('security-private-no-readable-owner');
    expect(message).toContain("Declare ownership: 'user'");
    for (const { name } of CLEAN) expect(message).not.toContain(name);
    expect(meta).toEqual({ objects: ['crm_asset', 'crm_budget'] });
  });

  it('names an object whose records have no owner, each beside the change that clears it', () => {
    const log = { warn: vi.fn() };
    expect(reportPrivateObjectsWithoutReadableOwner(engineOf(PULLED, LINK, ASSET, ...CLEAN), log))
      .toEqual(['crm_asset', 'crm_link', 'erp_order']);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const message = String(log.warn.mock.calls[0][0]);
    expect(message).toMatch(/For 'crm_asset', 'crm_link': Declare ownership: 'user'/);
    expect(message).toMatch(/For 'erp_order': .*'owner_id' field of its own/);
  });

  it('says nothing when no object is in the shape, or there is no registry to read', () => {
    const log = { warn: vi.fn() };
    expect(reportPrivateObjectsWithoutReadableOwner(engineOf(...CLEAN), log)).toEqual([]);
    expect(reportPrivateObjectsWithoutReadableOwner({}, log)).toEqual([]);
    expect(reportPrivateObjectsWithoutReadableOwner(undefined, log)).toEqual([]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('the plugin says it at kernel:bootstrapped and the boot goes on', async () => {
    const hooks: Record<string, Array<() => Promise<void> | void>> = {};
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const engine = {
      ...engineOf(ASSET),
      find: async () => [],
      getSchema: () => ASSET, registerMiddleware: vi.fn(), registerHook: vi.fn(),
    };
    const ctx = {
      logger,
      hook: (event: string, handler: () => Promise<void> | void) => { (hooks[event] ??= []).push(handler); },
      getService: (name: string) => { if (name === 'objectql') return engine; throw new Error(`no ${name}`); },
      registerService: vi.fn(),
      getKernel: () => ({ getService: () => { throw new Error('none'); } }),
    };
    await new SharingServicePlugin().start(ctx as unknown as PluginContext);
    for (const event of ['kernel:ready', 'kernel:bootstrapped']) for (const handler of hooks[event] ?? []) await handler();
    const said = logger.warn.mock.calls.filter(([m]) => String(m).includes('security-private-no-readable-owner'));
    expect(said).toHaveLength(1);
    expect(said[0][1]).toEqual({ objects: ['crm_asset'] });
  });
});
