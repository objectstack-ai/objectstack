// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The engine boundary the `beforeInsert` created_at / updated_at ordering lint
// leans on: a package hook at priority 9 runs BEFORE the audit stamp and reads
// no `created_at` / `updated_at`; a package hook at priority 10, or with no
// priority (the binder's default, 100), runs AFTER it and reads the stamp.
//
// The stamp is `sys_stamp_audit_insert` (`beforeInsert`, priority 10), which
// `ObjectQLPlugin.start` registers on the engine (`packages/objectql/src/plugin.ts`).
// The engine sorts each event's entries by priority, lower first, and the sort
// is stable, so equal priorities keep registration order.
//
// Scope of this measurement — read it before widening the claim:
//   - The tie at 10 keeps registration order for package hooks bound after
//     `ObjectQLPlugin.start`: the stamp is registered first, so a package hook
//     at 10 runs after it and reads the stamp.
//   - A hook registered directly on the engine before the plugin starts is
//     outside this measurement: at 10 it would sort ahead of the stamp, and
//     nothing here pins what it reads.
//
// Both halves are pinned twice: on what the handler reads off `input.data`,
// and on what a declarative `condition` reading `record.created_at` decides.
// If the stamp's priority or its registration order moves, these go red.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import type { Hook } from '@objectstack/spec/data';
import { ObjectQLPlugin } from './plugin.js';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';

const OBJECT = 'stamp_boundary_note';
const PACKAGE_ID = 'pkg.stamp_boundary';

type Seen = { created_at: unknown; updated_at: unknown };

describe('beforeInsert: what a package hook reads of the audit stamp, by priority', () => {
  let kernel: ObjectKernel;
  let objectql: ObjectQL;

  beforeEach(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    let n = 0;
    const driver = {
      name: 'stamp-boundary', version: '1.0.0',
      connect: async () => {}, disconnect: async () => {},
      find: async () => [], findOne: async () => null,
      create: async (_o: string, d: any) => { n += 1; return { id: d.id ?? `r_${n}`, ...d }; },
      update: async (_o: string, i: any, d: any) => ({ id: i, ...d }),
      delete: async () => true, syncSchema: async () => {},
    };
    await kernel.use({
      name: 'stamp-boundary-driver-plugin', type: 'driver', version: '1.0.0',
      init: async (ctx: any) => { ctx.registerService('driver.stamp-boundary', driver); },
    } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    objectql = kernel.getService<ObjectQL>('objectql');
    // `created_at` / `updated_at` are not declared: the registry injects the
    // audit family, as on every real object.
    objectql.registry.registerObject({
      name: OBJECT,
      label: 'Note',
      datasource: 'stamp-boundary',
      fields: { title: { name: 'title', label: 'Title', type: 'text' } },
    } as any, 'test', 'test');
  });

  afterEach(async () => {
    if (kernel.getState() === 'running') await kernel.shutdown();
  });

  /** Bound the way a package's hooks are bound: through the binder, after start. */
  function bind(hooks: Hook[]) {
    const result = bindHooksToEngine(objectql, hooks, { packageId: PACKAGE_ID });
    expect(result.errors).toEqual([]);
    expect(result.registered).toBe(hooks.length);
  }

  const insert = () => objectql.insert(OBJECT, { title: 'a' }, { context: { userId: 'u1' } } as any);

  it('the handler at 9 reads no stamp; at 10 and the default it reads the stamped value', async () => {
    const seen: Record<string, Seen> = {};
    const capture = (label: string) => (ctx: any) => {
      seen[label] = { created_at: ctx.input.data.created_at, updated_at: ctx.input.data.updated_at };
    };
    bind([
      { name: 'reads_at_9', object: OBJECT, events: ['beforeInsert'], priority: 9, handler: capture('p9') },
      { name: 'reads_at_10', object: OBJECT, events: ['beforeInsert'], priority: 10, handler: capture('p10') },
      { name: 'reads_at_default', object: OBJECT, events: ['beforeInsert'], handler: capture('default') },
    ] as Hook[]);

    await insert();

    expect(Object.keys(seen).sort()).toEqual(['default', 'p10', 'p9']);
    expect(seen.p9.created_at ?? null).toBeNull();
    expect(seen.p9.updated_at ?? null).toBeNull();
    for (const label of ['p10', 'default']) {
      expect(seen[label].created_at, label).not.toBeNull();
      expect(seen[label].created_at, label).not.toBeUndefined();
      expect(Number.isNaN(new Date(seen[label].created_at as any).getTime()), label).toBe(false);
      expect(seen[label].updated_at, label).not.toBeNull();
      expect(seen[label].updated_at, label).not.toBeUndefined();
    }
    // One stamp, read by both: the value at 10 and at the default is the same.
    expect(seen.default).toEqual(seen.p10);
  });

  it('a condition on record.created_at is false at 9 and true at 10 and the default', async () => {
    const fired: string[] = [];
    const hook = (name: string, priority: number | undefined): Hook => ({
      name,
      object: OBJECT,
      events: ['beforeInsert'],
      ...(priority === undefined ? {} : { priority }),
      condition: 'record.created_at != null && record.updated_at != null',
      handler: () => { fired.push(name); },
    } as Hook);
    bind([hook('cond_at_9', 9), hook('cond_at_10', 10), hook('cond_at_default', undefined)]);

    await insert();

    expect(fired).toEqual(['cond_at_10', 'cond_at_default']);
  });
});
