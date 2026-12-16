// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import '@objectstack/metadata-core';
import { describe, it, expect, vi } from 'vitest';
import { PackageServicePlugin } from './index.js';

/**
 * [#40601] The install doors refuse a package carrying a platform-reserved
 * marker (namespace `base`/`system`/`sys`, `scope: 'system'`, an id under
 * `com.objectstack.`). A `sys_packages` row installed before they did is data
 * at rest: the boot hydrates it as stored and reports it, one warning per row
 * naming its markers. A platform base's customization pair (ADR-0146 D3),
 * which the doors admit, is not reported.
 */

const ENGINES = { protocol: '^19' };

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

/** A registry that holds what `installPackage` gives it, seeded with code-registered packages. */
function makeRegistry(seeded: Array<Record<string, unknown>>) {
  const held = new Map<string, { manifest: Record<string, unknown>; source: string }>(
    seeded.map((m) => [String(m.id), { manifest: m, source: 'code' }]),
  );
  return {
    installPackage: vi.fn((manifest: Record<string, unknown>, source: string) => {
      const rec = { manifest, source };
      held.set(String(manifest.id), rec);
      return rec;
    }),
    getPackage: vi.fn((id: string) => held.get(id)),
  };
}

async function boot(stored: Array<{ id: string; version: string }>, seeded: Array<Record<string, unknown>> = []) {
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
  const reserved = logger.warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.includes('platform-reserved marker'));
  return { registry, reserved, errors: logger.error };
}

describe('[#40601] boot rehydration reports a stored package carrying a platform-reserved marker', () => {
  it('hydrates it as stored and warns once, naming every marker', async () => {
    const stored = { id: 'com.objectstack.helpdesk', name: 'Helpdesk', version: '1.0.0', type: 'app', namespace: 'sys', engines: ENGINES };
    const { registry, reserved, errors } = await boot([stored]);
    expect(registry.installPackage).toHaveBeenCalledWith(expect.objectContaining({ id: stored.id }), 'authored');
    expect(errors).not.toHaveBeenCalled();
    expect(reserved).toHaveLength(1);
    expect(reserved[0]).toContain(`Package 'com.objectstack.helpdesk' from sys_packages`);
    expect(reserved[0]).toContain(`namespace 'sys', id 'com.objectstack.helpdesk'`);
    expect(reserved[0]).toContain('hydrates as stored');
  });

  for (const ns of ['base', 'system']) {
    it(`namespace '${ns}' is reported too`, async () => {
      const { reserved } = await boot([{ id: `com.acme.${ns}-app`, name: 'X', version: '1.0.0', type: 'app', namespace: ns, engines: ENGINES } as any]);
      expect(reserved).toHaveLength(1);
      expect(reserved[0]).toContain(`namespace '${ns}'`);
    });
  }

  it("a platform base's customization pair is not reported", async () => {
    const base = { id: 'com.objectstack.workbench', name: 'Workbench', version: '1.0.0', type: 'app', namespace: 'workbench', scope: 'project' };
    const pair = { id: 'com.objectstack.workbench.custom', name: 'Workbench (custom)', version: '0.1.0', type: 'module', namespace: 'workbench_custom', dependencies: { 'com.objectstack.workbench': '^1' } };
    const { registry, reserved } = await boot([pair], [base]);
    expect(registry.installPackage).toHaveBeenCalledWith(expect.objectContaining({ id: pair.id }), 'authored');
    expect(reserved).toEqual([]);
  });

  it("a kernel base's pair an earlier version's ensure door created is not reported (ADR-0146 D3 keeps it served)", async () => {
    const kernel = { id: 'com.objectstack.plugin-auth', name: 'Auth', version: '18.3.0', type: 'plugin', namespace: 'sys', scope: 'system' };
    const legacy = { id: 'com.objectstack.plugin-auth.custom', name: 'Auth (custom)', version: '0.1.0', type: 'module', namespace: 'sys_custom', dependencies: { 'com.objectstack.plugin-auth': '^18' } };
    const { registry, reserved, errors } = await boot([legacy], [kernel]);
    expect(registry.installPackage).toHaveBeenCalledWith(expect.objectContaining({ id: legacy.id }), 'authored');
    expect(errors).not.toHaveBeenCalled();
    expect(reserved).toEqual([]);
  });

  it('a pair-shaped id under the prefix whose base is not installed is still reported', async () => {
    const orphan = { id: 'com.objectstack.nowhere.custom', name: 'Orphan', version: '0.1.0', type: 'module', namespace: 'nowhere_custom', dependencies: { 'com.objectstack.nowhere': '^1' }, engines: ENGINES };
    const { reserved } = await boot([orphan]);
    expect(reserved).toHaveLength(1);
    expect(reserved[0]).toContain("id 'com.objectstack.nowhere.custom'");
  });

  it('[#40333] the organization customization package its ensure door created is not reported, and hydrates', async () => {
    const org = { id: 'com.objectstack.organization-customization', name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: 'org_customization', engines: ENGINES };
    const { registry, reserved, errors } = await boot([org as any]);
    expect(registry.installPackage).toHaveBeenCalledWith(expect.objectContaining({ id: org.id }), 'authored');
    expect(errors).not.toHaveBeenCalled();
    expect(reserved).toEqual([]);
  });

  it('[#40333] the id under another namespace is still reported (the id AND the namespace)', async () => {
    const other = { id: 'com.objectstack.organization-customization', name: 'Hand-made', version: '1.0.0', type: 'module', namespace: 'orgcust', engines: ENGINES };
    const { reserved } = await boot([other as any]);
    expect(reserved).toHaveLength(1);
    expect(reserved[0]).toContain("id 'com.objectstack.organization-customization'");
  });

  it('CONTROL: a package with its own namespace and id is not reported', async () => {
    const { reserved } = await boot([{ id: 'com.acme.helpdesk', name: 'Helpdesk', version: '1.0.0', type: 'app', namespace: 'helpdesk', engines: ENGINES } as any]);
    expect(reserved).toEqual([]);
  });
});
