// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45730] The manager follows the package registry's uninstall notice: the
 * package's items leave its in-memory registry and the node-local memory store,
 * for every type; no `datasource:` loader is asked to delete, and the items of
 * no package and of another package stay. The kernel-level pin, on both
 * kernels, is the `[#45730]` describe of
 * `packages/runtime/src/form-sealed-row-one-answer-43916.integration.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { MetadataManager } from './metadata-manager.js';
import { MemoryLoader } from './loaders/memory-loader.js';
import { handOverEndpointPackageRegistry } from './package-endpoints.js';
import type { MetadataLoader } from './loaders/loader-interface.js';
import type { MetadataLoaderContract, MetadataLoadResult, MetadataSaveResult, MetadataStats } from '@objectstack/spec/system';

const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';

/** A writable store of rows: the uninstall notice must never delete from it. */
class RowStore implements MetadataLoader {
  readonly contract: MetadataLoaderContract = { name: 'rows', protocol: 'datasource:', capabilities: { read: true, write: true, watch: false, list: true } };
  readonly storage = new Map<string, Map<string, unknown>>();
  readonly delete = vi.fn(async (type: string, name: string) => { this.storage.get(type)?.delete(name); });
  async load(type: string, name: string): Promise<MetadataLoadResult> {
    const data = this.storage.get(type)?.get(name);
    return data ? { data, source: 'rows', format: 'json', loadTime: 0 } : { data: null };
  }
  async loadMany<T = unknown>(type: string): Promise<T[]> { return [...(this.storage.get(type) ?? new Map()).values()] as T[]; }
  async exists(type: string, name: string): Promise<boolean> { return this.storage.get(type)?.has(name) ?? false; }
  async stat(): Promise<MetadataStats | null> { return null; }
  async list(type: string): Promise<string[]> { return [...(this.storage.get(type) ?? new Map()).keys()]; }
  async save(type: string, name: string, data: unknown): Promise<MetadataSaveResult> {
    if (!this.storage.has(type)) this.storage.set(type, new Map());
    this.storage.get(type)!.set(name, data);
    return { success: true, path: `${type}/${name}` };
  }
}

function rig(withRegistry = true) {
  const memory = new MemoryLoader();
  const rows = new RowStore();
  const manager = new MetadataManager({ formats: ['json'], loaders: [memory, rows] } as never);
  const listeners: Array<(id: string) => void> = [];
  const registry = { revision: 0, getAllPackages: () => [], isPackageDisabled: () => false, onPackageUninstalled: vi.fn((l: (id: string) => void) => { listeners.push(l); return () => listeners.splice(listeners.indexOf(l), 1); }) };
  handOverEndpointPackageRegistry(manager, () => (withRegistry ? registry : undefined));
  const uninstall = (id: string) => { for (const l of [...listeners]) l(id); };
  const held = (type: string) => [...((manager as unknown as { registry: Map<string, Map<string, unknown>> }).registry.get(type)?.keys() ?? [])].sort();
  return { manager, memory, rows, registry, uninstall, held };
}

describe('[#45730] MetadataManager follows the package registry\'s uninstall notice', () => {
  it('withdraws the package\'s items of every type from memory, keeps the others, and deletes no stored row', async () => {
    const { manager, memory, rows, registry, uninstall, held } = rig();
    const items: Array<[string, Record<string, unknown>]> = [
      ['page', { name: 'alpha_page', _packageId: ALPHA }],
      ['dashboard', { name: 'alpha_board', _packageId: ALPHA }],
      ['page', { name: 'beta_page', _packageId: BETA }],
      ['page', { name: 'own_page' }],
    ];
    // The registry, and the artifact door's memory store beside it.
    for (const [type, item] of items) {
      await manager.register(type, String(item.name), item);
      await memory.save(type, String(item.name), item);
    }
    expect(registry.onPackageUninstalled).toHaveBeenCalledTimes(1);

    const deleted: string[] = [];
    manager.subscribe('page', (event) => { if (event.type === 'deleted') deleted.push(String(event.name)); });
    uninstall(ALPHA);

    expect({ page: held('page'), dashboard: held('dashboard') }).toEqual({ page: ['beta_page', 'own_page'], dashboard: [] });
    expect({ page: await memory.list('page'), dashboard: await memory.list('dashboard') }).toEqual({ page: ['beta_page', 'own_page'], dashboard: [] });
    expect(rows.delete).not.toHaveBeenCalled();
    expect(await rows.list('page')).toEqual(['alpha_page', 'beta_page', 'own_page']);
    expect(deleted).toEqual(['alpha_page']);
  });

  it('subscribes at a later write of a package\'s item when the registry was not up at the first', async () => {
    let up = false;
    const { manager, registry, uninstall, held } = rig();
    handOverEndpointPackageRegistry(manager, () => (up ? registry : undefined));
    await manager.register('page', 'alpha_page', { name: 'alpha_page', _packageId: ALPHA });
    expect(registry.onPackageUninstalled).not.toHaveBeenCalled();
    up = true;
    await manager.register('page', 'alpha_other', { name: 'alpha_other', _packageId: ALPHA });
    uninstall(ALPHA);
    expect(held('page')).toEqual([]);
  });
});
