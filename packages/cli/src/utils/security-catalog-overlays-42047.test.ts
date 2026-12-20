// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42047, ADR-0048 N.3, ADR-0150 D2, ADR-0146] `os migrate
 * security-catalog-overlays` lists a stored permission set bound to a
 * shipper's customization pair exactly when the cold boot refuses it, in both
 * registration orders of two shippers of one name.
 *
 * Packages alpha (namespace `alpha`) and beta (namespace `beta`) both ship the
 * permission set X in code. The customer customized X in the pair of one of
 * them (`<base>.custom`, the row bound to the pair). The cold boot hydrates
 * that row: the artifact lookup scoped to the pair id falls back to the
 * shipper registered FIRST, and the row wears that envelope only when the
 * pair is that shipper's (`ownPermissionEnvelope`, metadata-protocol). So the
 * boot holds the row against its base where the base registered first, and
 * against nobody where it registered second. The step, which hydrates
 * nothing, judges the row by the same reading
 * (`findStoredSecurityCatalogRowHolders`), so its list is the boot's
 * refusal in all four cells.
 *
 * The boot's verdict is measured, never written down: the same database
 * booted with `sys_metadata` hydration on, the engine's catalog check
 * (`environmentHeldSecurityCatalogConflicts`). Each cell also pins the
 * verdict the card measured, so a cell where both sides moved together
 * still reddens.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { listSecurityCatalogOverlayRows } from './security-catalog-overlays.js';

const CASE_TIMEOUT_MS = 180_000;
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
const NAMESPACE: Record<string, string> = { [ALPHA]: 'alpha', [BETA]: 'beta' };
const pairOf = (base: string) => `${base}.custom`;
const X = 'qa_shared_x';
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const permissionBody = (label: string) => ({ ...((getMetadataCreateSeed('permission') as object | undefined) ?? {}), objects: {}, name: X, label });

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-42047-'));
});
afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

/**
 * One process over `dbDir`: the engine, the package service (which brings the
 * installed packages back from `sys_packages`) and the protocol. The two
 * shippers' set X is registered in code in `order`; on first boot the two
 * shippers and their pairs (as `ensureCustomizationPackage` writes them: the
 * pair's namespace and its dependency on the base) are installed. `hydrate`
 * is the cold boot's `sys_metadata` load.
 */
async function boot(dbDir: string, order: readonly string[], opts: { hydrate?: boolean; installed?: boolean } = {}) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dbDir, 'data.sqlite') }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, 'env_qa', 'package-author');
  services.set('protocol', protocol);
  for (const base of order) {
    if (opts.installed !== true) {
      await protocol.installPackage({ manifest: { id: base, name: NAMESPACE[base], version: '1.0.0', type: 'app', namespace: NAMESPACE[base] } } as any);
    }
    engine.registry.registerItem('permission' as any, permissionBody(`Shipped by ${base}`) as any, 'name' as any, base);
  }
  if (opts.installed !== true) {
    for (const base of order) {
      await protocol.installPackage({
        manifest: {
          id: pairOf(base), name: `${NAMESPACE[base]}_custom`, version: '1.0.0', type: 'module',
          namespace: `${NAMESPACE[base]}_custom`, dependencies: { [base]: '^1' },
        },
      } as any);
    }
  }
  if (opts.hydrate) await (protocol as any).loadMetaFromDb();
  return {
    engine,
    kernel: { getService: (n: string) => (n === 'objectql' ? engine : n === 'protocol' ? protocol : undefined) },
    destroy: () => engine.destroy(),
  };
}

/** THE COLD BOOT over `dbDir`: hydration on, the engine's catalog check, the conflicts over X as `permission/X holder`. */
async function coldBootConflicts(dbDir: string, order: readonly string[]): Promise<string[]> {
  const p = await boot(dbDir, order, { hydrate: true, installed: true });
  try {
    return (p.engine.registry as any)['environmentHeldSecurityCatalogConflicts']()
      .filter((c: any) => c.name === X)
      .map((c: any) => `${c.catalogType}/${c.name} ${c.incomingPackageId}`).sort();
  } finally {
    await p.destroy();
  }
}

interface Cell {
  /** The registration order of the two shippers. */
  readonly order: readonly [string, string];
  /** The base whose pair the stored row is bound to. */
  readonly customized: string;
  /** The cold boot's verdict the card measured (`[]`: not refused). */
  readonly refused: readonly string[];
}
const CELLS: Array<[string, Cell]> = [
  ['alpha, beta; row bound to the pair of beta (registered second)', { order: [ALPHA, BETA], customized: BETA, refused: [] }],
  ['beta, alpha; row bound to the pair of alpha (registered second)', { order: [BETA, ALPHA], customized: ALPHA, refused: [] }],
  ['CONTROL alpha, beta; row bound to the pair of alpha (registered first)', { order: [ALPHA, BETA], customized: ALPHA, refused: [`permission/${X} ${ALPHA}`] }],
  ['CONTROL beta, alpha; row bound to the pair of beta (registered first)', { order: [BETA, ALPHA], customized: BETA, refused: [`permission/${X} ${BETA}`] }],
];

describe('os migrate security-catalog-overlays — a customization pair\'s permission set of a name two namespaces ship (#42047)', () => {
  it.each(CELLS)('%s: the step lists exactly the cold boot\'s refusal', async (_label, { order, customized, refused }) => {
    const dbDir = mkdtempSync(join(dir, 'db-'));
    {
      const p = await boot(dbDir, order);
      try {
        await (p.engine as any).insert('sys_metadata', {
          type: 'permission', name: X, package_id: pairOf(customized),
          metadata: JSON.stringify(permissionBody('customized')), state: 'active', version: 1,
        }, { context: { isSystem: true } });
      } finally {
        await p.destroy();
      }
    }

    const boot_ = await coldBootConflicts(dbDir, order);
    expect(boot_).toEqual(refused);

    const p = await boot(dbDir, order, { installed: true });
    try {
      const listed = await listSecurityCatalogOverlayRows(p.kernel);
      expect([...new Set(listed.flatMap((r) => r.heldBy.map((h) => `${r.catalogType}/${r.name} ${h}`)))].sort()).toEqual(boot_);
      expect(listed.map((r) => r.packageId)).toEqual(boot_.length === 0 ? [] : [pairOf(customized)]);
    } finally {
      await p.destroy();
    }
  }, CASE_TIMEOUT_MS);
});
