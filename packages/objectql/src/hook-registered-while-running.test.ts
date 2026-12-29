// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook may be registered while the hooks of the same event are running. The run that is
 * under way keeps the hooks it started with, each of them once; the next one has the new hook.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

const EVENT = 'afterInsert';

describe('a hook registered while the hooks of its event are running', () => {
  const run = (engine: ObjectQL) => engine.triggerHooks(EVENT, { object: 'task', event: EVENT, input: {} } as never);

  it.each([
    ['before the one that runs', 10],
    ['after the one that runs', 5000],
  ])('%s: each hook of that run runs once, and the new one from the next run on', async (_, priority) => {
    const engine = new ObjectQL();
    const ran: string[] = [];
    let registered = false;
    engine.registerHook(EVENT, async () => {
      ran.push('waits');
      if (registered) return;
      registered = true;
      await Promise.resolve();
      engine.registerHook(EVENT, () => { ran.push('new'); }, { priority });
    }, { priority: 1000 });
    engine.registerHook(EVENT, () => { ran.push('last'); }, { priority: 2000 });

    await run(engine);
    expect(ran).toEqual(['waits', 'last']);

    ran.length = 0;
    await run(engine);
    expect(ran).toEqual(priority < 1000 ? ['new', 'waits', 'last'] : ['waits', 'last', 'new']);
  });

  it('a package that is taken off and registered again in that time runs once', async () => {
    const engine = new ObjectQL();
    const ran: string[] = [];
    const bind = () => engine.registerHook(EVENT, () => { ran.push('package'); }, { priority: 100, packageId: 'p' });
    bind();
    let rebound = false;
    engine.registerHook(EVENT, async () => {
      ran.push('waits');
      if (rebound) return;
      rebound = true;
      await Promise.resolve();
      engine.unregisterHooksByPackage('p');
      bind();
    }, { priority: 1000 });

    await run(engine);
    await run(engine);
    expect(ran).toEqual(['package', 'waits', 'package', 'waits']);
  });
});
