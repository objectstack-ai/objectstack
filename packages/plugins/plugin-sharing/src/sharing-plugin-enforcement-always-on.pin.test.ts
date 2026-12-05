// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-sharing plugin has no switch that leaves its enforcement off:
 * every boot of `SharingServicePlugin` installs its engine middleware, and its
 * options carry no key that says otherwise.
 *
 * Two halves. At the type level, `SharingPluginOptions` has no `enforce` key,
 * so a literal naming it does not compile. At runtime, a plugin handed that
 * key anyway (an untyped caller) still installs the middleware: the service it
 * registers reports `byIdWriteGateInstalled`, the flag plugin-security's
 * sharing floor reads.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin, type SharingPluginOptions } from './index.js';
import type { SharingService } from './sharing-service.js';

/** Compile error unless `T` is exactly `false`. */
type Refute<T extends false> = T;
/** `SharingPluginOptions` declares no `enforce` key. */
export type _NoEnforceOption = Refute<'enforce' extends keyof SharingPluginOptions ? true : false>;

/** Never called: the excess-property check on a fresh literal is the assertion. */
export function __pinNoEnforceOption(): void {
  // @ts-expect-error — `enforce` is not an option of SharingServicePlugin.
  void new SharingServicePlugin({ enforce: false });
}

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

let kernel: ObjectKernel | undefined;

afterEach(async () => {
  try {
    await kernel?.shutdown();
  } catch {
    /* already stopped */
  }
  kernel = undefined;
});

async function bootWith(options: unknown): Promise<SharingService> {
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new SharingServicePlugin(options as SharingPluginOptions));
  await kernel.bootstrap();
  return kernel.getService<SharingService>('sharing');
}

describe('SharingServicePlugin always installs its enforcement middleware', () => {
  it('installs it on a default boot', async () => {
    const sharing = await bootWith({ registerShareLinkRoutes: false });
    expect(sharing.byIdWriteGateInstalled).toBe(true);
  });

  it('installs it when an untyped caller passes a retired enforce key', async () => {
    const sharing = await bootWith({ enforce: false, registerShareLinkRoutes: false });
    expect(sharing.byIdWriteGateInstalled).toBe(true);
  });
});
