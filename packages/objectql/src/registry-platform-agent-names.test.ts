// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34402] The platform agents' names (`ask`, `build`, `data_chat`,
 * `metadata_assistant`) keep one holder in the metadata protocol's own-item
 * verdict (`PLATFORM_REQUESTED_READ_NAMES_BY_TYPE`, `@objectstack/metadata-core`:
 * a package's stored row of one is never a second holder), and nowhere else: the registry's bare-name gate (`bareNameHoldersMeet`, behind
 * the package door, the item seam and the cold-boot census) judges them as it
 * judges every agent name, so two namespaces' packages that ship one register
 * as they did before the reads learned the names, and a read from a caller
 * package resolves them like any name. Refusing the reserved names
 * at install (ADR-0164 D1) is a card of its own.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectKernel, PLATFORM_AGENT_NAMES } from '@objectstack/core';
import {
  PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE,
  PLATFORM_REQUESTED_READ_NAMES_BY_TYPE,
  isPlatformRequestedBareName,
  isPlatformRequestedReadName,
} from '@objectstack/metadata-core';
import { ObjectQLPlugin } from './plugin.js';
import { bareNameHoldersMeet } from './bare-name-one-holder.js';
import type { ObjectQL } from './engine.js';

type ManifestService = { register(m: unknown): void | Promise<void> };

const agent = (name: string, tag: string) =>
  ({ name, label: `${tag} agent`, role: `${tag} role`, instructions: `${tag} agent instructions` });

/** A package of its own namespace (its id's last segment) shipping `agents`. */
const pkg = (id: string, agents: string[] = []) => {
  const ns = id.split('.').pop()!;
  return {
    id, name: ns, namespace: ns, version: '1.0.0', type: 'app',
    objects: [{ name: `${ns}_item`, label: `${ns} item`, fields: { name: { type: 'text', label: 'Name' } } }],
    ...(agents.length > 0 ? { agents: agents.map((n) => agent(n, ns)) } : {}),
  };
};

const caught = async (fn: () => unknown): Promise<Error | undefined> => {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return e as Error;
  }
};

/** A plugin registering `manifests` in its `start()`: packages of the cold boot, before the seal. */
const bootPackages = (manifests: unknown[]) => ({
  name: 'test.platform-agent-names.boot-packages',
  version: '1.0.0',
  dependencies: ['com.objectstack.engine.objectql'],
  init: async () => {},
  start: async (ctx: { getService<T>(name: string): T }) => {
    const manifest = ctx.getService<ManifestService>('manifest');
    for (const m of manifests) await manifest.register(m);
  },
});

const kernels: ObjectKernel[] = [];
const boot = async (atBoot: unknown[] = []) => {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  const warn = vi.spyOn((kernel as unknown as { logger: { warn: (...a: unknown[]) => void } }).logger, 'warn');
  await kernel.use(new ObjectQLPlugin());
  if (atBoot.length > 0) await kernel.use(bootPackages(atBoot) as never);
  kernels.push(kernel);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  ql.registry.logLevel = 'silent';
  const manifest = kernel.getService<ManifestService>('manifest');
  const bareNameWarnings = () =>
    warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('Bare-name conflict at boot'));
  return { registry: ql.registry, register: (m: unknown) => caught(() => manifest.register(m)), bareNameWarnings };
};

afterEach(async () => {
  while (kernels.length) {
    const k = kernels.pop()!;
    if (k.getState() === 'running') await k.shutdown();
  }
});

const NAMES = [...PLATFORM_AGENT_NAMES].sort();

describe('[#34402] the platform agents\' names are a READ table, not the install gate\'s', () => {
  it('the read table lists the platform agents; the install gate\'s table lists no agent', () => {
    expect([...(PLATFORM_REQUESTED_READ_NAMES_BY_TYPE.agent ?? [])].sort()).toEqual(NAMES);
    expect(PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE.agent).toBeUndefined();
    for (const name of NAMES) {
      expect(isPlatformRequestedReadName('agent', name)).toBe(true);
      expect(isPlatformRequestedBareName('agent', name)).toBe(false);
      // Two namespaces meet for an agent name only when the name is the install gate's.
      expect(bareNameHoldersMeet('agent', 'alpha', 'beta', name)).toBe(false);
    }
  });

  for (const name of NAMES) {
    it(`after the seal, a second namespace's package shipping agent "${name}" registers, at the package door and the item seam`, async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', [name]))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', [name]))).toBeUndefined();
      expect(await register(pkg('com.acme.gamma'))).toBeUndefined();
      expect(await caught(() => registry.registerItem('agent', agent(name, 'gamma'), 'name', 'com.acme.gamma'))).toBeUndefined();
    });

    // CONTROL (seat delta L2 M1): the resolver does not read the table, so a
    // read FROM a caller package takes steps 1 to 3 as on `main`: each
    // shipper's read answers its own item, never refused as ambiguous.
    it(`CONTROL — with two namespaces shipping agent "${name}", a read from either caller package answers that caller's own item`, async () => {
      const { registry, register } = await boot();
      expect(await register(pkg('com.acme.alpha', [name]))).toBeUndefined();
      expect(await register(pkg('com.acme.beta', [name]))).toBeUndefined();
      expect((registry.resolveItem('agent', name, 'com.acme.alpha') as { label?: string } | undefined)?.label).toBe('alpha agent');
      expect((registry.resolveItem('agent', name, 'com.acme.beta') as { label?: string } | undefined)?.label).toBe('beta agent');
    });

    it(`the cold boot of two namespaces' packages shipping agent "${name}" raises no bare-name conflict`, async () => {
      const { bareNameWarnings } = await boot([pkg('com.acme.alpha', [name]), pkg('com.acme.beta', [name])]);
      expect(bareNameWarnings()).toEqual([]);
    });
  }
});
