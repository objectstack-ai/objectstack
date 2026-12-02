// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { PackageServicePlugin } from './index.js';

/**
 * The boot's `no-range` line, per who wrote the package (maintainer ruling
 * 7350104973 on the v19 upgrade-docs card, option C).
 *
 * The ensure door (`ensurePairOnce`, `@objectstack/metadata-protocol`
 * `protocol-customization-package.ts`) writes a customization pair with no
 * `engines`, so every Studio-created pair used to WARN at every boot that it
 * "declares no engines.protocol range" — a warning about the platform's own
 * manifest that nothing in the project can act on. Such a pair now rehydrates
 * with an INFO line saying the platform created it. A package a user authored
 * that declares no range keeps the warning exactly as before.
 *
 * "Platform-created" is the App relation the door writes and judges an
 * existing pair by — the installed base, the base's pair namespace, a
 * dependency on the base — never the `.custom` id alone.
 */

/** A code-registered App, the read-only base a pair customizes. */
const APP = { id: 'crm', name: 'CRM', version: '2.3.0', type: 'app', namespace: 'crm', engines: { protocol: '^19' } };

/** The manifest exactly as the ensure door writes it for APP (no `engines`). */
const PAIR = {
  id: 'crm.custom',
  name: 'CRM (custom)',
  version: '0.1.0',
  type: 'module',
  namespace: 'crm_custom',
  dependencies: { crm: '^2' },
};

/** A package a user authored, declaring no range. */
const USER = { id: 'acme.tools', name: 'Acme tools', version: '1.0.0', type: 'module', namespace: 'acme' };

const NO_RANGE_WARNING = (id: string) =>
  `[protocol] package '${id}' declares no engines.protocol range; rehydrating without a compatibility check (ADR-0087).`;

function row(manifest: { id: string; version: string }) {
  return {
    id: manifest.id,
    version: manifest.version,
    manifest: JSON.stringify(manifest),
    metadata: '{}',
    hash: 'h',
    created_at: 't',
    updated_at: 't',
  };
}

/** A registry that holds what `installPackage` gives it, seeded with the code-registered packages. */
function makeRegistry(seeded: Array<Record<string, unknown>>) {
  const held = new Map<string, { manifest: Record<string, unknown> }>(
    seeded.map((m) => [String(m.id), { manifest: m }]),
  );
  return {
    installPackage: vi.fn((manifest: Record<string, unknown>) => {
      const rec = { manifest };
      held.set(String(manifest.id), rec);
      return rec;
    }),
    getPackage: vi.fn((id: string) => held.get(id)),
  };
}

async function boot(stored: Array<{ id: string; version: string }>, seeded: Array<Record<string, unknown>> = [APP]) {
  const registry = makeRegistry(seeded);
  const execute = vi.fn(async ({ sql }: { sql: string }) => {
    if (/SELECT \* FROM sys_packages/i.test(sql)) return { rows: stored.map(row) };
    return { rows: [] };
  });
  const services = new Map<string, unknown>([['objectql', { execute, registry }]]);
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ctx = {
    logger,
    getService: (n: string) => services.get(n),
    registerService: (n: string, s: unknown) => services.set(n, s),
  } as never;
  await new PackageServicePlugin().start(ctx);
  const said = (fn: ReturnType<typeof vi.fn>) =>
    fn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.startsWith('[protocol]'));
  return { registry, warns: said(logger.warn), infos: said(logger.info), errors: logger.error };
}

describe('boot rehydration: the no-range line of a platform-created customization pair (ruling 7350104973)', () => {
  it('a pair the ensure door created rehydrates with an info line naming the platform, and no warning', async () => {
    const { registry, warns, infos, errors } = await boot([PAIR]);

    expect(registry.installPackage).toHaveBeenCalledWith(expect.objectContaining({ id: 'crm.custom' }), 'authored');
    expect(errors).not.toHaveBeenCalled();
    expect(warns).toEqual([]);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toContain(`package 'crm.custom'`);
    expect(infos[0]).toContain(`the platform created for 'crm'`);
  });

  it('a pair whose App is itself a stored row hydrates after it and is still named platform-created', async () => {
    const storedApp = { ...APP, id: 'sales', namespace: 'sales' };
    const pair = { ...PAIR, id: 'sales.custom', namespace: 'sales_custom', dependencies: { sales: '^2' } };
    // Stored order puts the pair first; the dependency order hydrates the App before it.
    const { warns, infos } = await boot([pair, storedApp], []);

    expect(warns).toEqual([]);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toContain(`the platform created for 'sales'`);
  });
});

describe('boot rehydration: a package a user authored keeps the no-range warning (ruling 7350104973)', () => {
  it('a user package that declares no range warns exactly as before', async () => {
    const { warns, infos } = await boot([USER]);

    expect(warns).toEqual([NO_RANGE_WARNING('acme.tools')]);
    expect(infos).toEqual([]);
  });

  it('a pair-shaped id alone is not the marker: a `.custom` package without the pair namespace warns', async () => {
    const lookalike = { ...PAIR, namespace: 'crm_tools' };
    const { warns, infos } = await boot([lookalike]);

    expect(warns).toEqual([NO_RANGE_WARNING('crm.custom')]);
    expect(infos).toEqual([]);
  });

  it('a `.custom` package that declares no dependency on its base warns', async () => {
    const { dependencies: _dropped, ...noDependency } = PAIR;
    const { warns } = await boot([noDependency]);

    expect(warns).toEqual([NO_RANGE_WARNING('crm.custom')]);
  });

  it('a `.custom` package whose base is not installed warns', async () => {
    const { warns } = await boot([PAIR], []);

    expect(warns).toEqual([NO_RANGE_WARNING('crm.custom')]);
  });
});
