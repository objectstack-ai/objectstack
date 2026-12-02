// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Nothing the auth family writes at start is written before the protocol-19
 * boot guard has judged the database (ADR-0159 D7) — declared, not incidental.
 *
 * `AuthPlugin.start()` and `IdentityObjectsPlugin.start()` write identity rows
 * (the Default Organization under `single`, ADR-0131 D3). The guard
 * (`@objectstack/runtime`'s `FormTypeSwitchBootGuardPlugin`) judges in its own
 * `start()`, and a database it refuses must be left as it found it, so both
 * plugins name it in `optionalDependencies`, beside the v18 guard
 * (`default-organization-guard-ordering.pin.test.ts`). This file proves the
 * declaration is what moves the order: a hostile registry (the writer used
 * BEFORE the guard) still starts the guard first, and the same registry with
 * the declaration removed does not. The real guard on a real kernel is
 * `runtime/src/form-type-switch-boot-guard.kernel.test.ts`.
 *
 * The guard is a NAME-ONLY stub carrying the real guard's own order-if-present
 * edges: this package does not depend on the runtime, and
 * `resolvePluginOrder` reads only the `OrderablePlugin` surface.
 */

import { describe, expect, it } from 'vitest';
import { resolvePluginOrder } from '@objectstack/core';
import type { OrderablePlugin } from '@objectstack/core';
import { AuthPlugin } from './auth-plugin.js';
import { IdentityObjectsPlugin } from './identity-objects-plugin.js';

// Pay the first transform of the dist-resolved dependency `auth-plugin`'s
// reach loads through a dynamic `import()` at MODULE LOAD, never inside a
// case's clocked window (`scripts/check-test-source-alias.mjs`).
import '@objectstack/core/egress';

const GUARD_PLUGIN = 'com.objectstack.form-type-switch-boot-guard';
const OWNERSHIP_GUARD_PLUGIN = 'com.objectstack.organization-ownership-boot-guard';
const ENGINE_PLUGIN = 'com.objectstack.engine.objectql';

const writers: Array<[string, () => OrderablePlugin]> = [
  ['AuthPlugin', () => new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long!!' }) as unknown as OrderablePlugin],
  ['IdentityObjectsPlugin', () => new IdentityObjectsPlugin() as unknown as OrderablePlugin],
];

/** The guard as the resolver sees it: its name and its own order-if-present edges. */
const guardStub = (): OrderablePlugin => ({
  name: GUARD_PLUGIN,
  optionalDependencies: [ENGINE_PLUGIN, 'com.objectstack.platform-objects', OWNERSHIP_GUARD_PLUGIN],
});

const orderOf = (...plugins: OrderablePlugin[]): string[] =>
  resolvePluginOrder(new Map(plugins.map((p) => [p.name, p]))).map((p) => p.name);

describe.each(writers)('%s writes its identity rows only after the protocol-19 boot guard has judged', (_label, make) => {
  it('declares the guard as an OPTIONAL dependency', () => {
    const writer = make();
    expect(writer.optionalDependencies ?? []).toContain(GUARD_PLUGIN);
    expect(writer.dependencies ?? []).not.toContain(GUARD_PLUGIN);
  });

  it('⭐ the declaration moves the order: used BEFORE the guard, it still starts after it', () => {
    const writer = make();
    const ordered = orderOf({ name: ENGINE_PLUGIN }, writer, guardStub());
    expect(ordered.indexOf(GUARD_PLUGIN)).toBeLessThan(ordered.indexOf(writer.name));
  });

  it('…and the declaration is what does it: forget it and the writer starts first', () => {
    const writer = make();
    writer.optionalDependencies = (writer.optionalDependencies ?? []).filter((d) => d !== GUARD_PLUGIN);
    const ordered = orderOf({ name: ENGINE_PLUGIN }, writer, guardStub());
    expect(ordered.indexOf(writer.name)).toBeLessThan(ordered.indexOf(GUARD_PLUGIN));
  });

  it('beside the v18 guard: used before both, it starts after both, the older guard judging first', () => {
    const writer = make();
    const ordered = orderOf(
      { name: ENGINE_PLUGIN },
      writer,
      guardStub(),
      { name: OWNERSHIP_GUARD_PLUGIN, optionalDependencies: [ENGINE_PLUGIN] },
    );
    expect(ordered.indexOf(OWNERSHIP_GUARD_PLUGIN)).toBeLessThan(ordered.indexOf(GUARD_PLUGIN));
    expect(ordered.indexOf(GUARD_PLUGIN)).toBeLessThan(ordered.indexOf(writer.name));
  });

  it('order-if-present: a kernel that composes no guard resolves as before', () => {
    const writer = make();
    expect(orderOf({ name: ENGINE_PLUGIN }, writer)).toContain(writer.name);
  });
});
