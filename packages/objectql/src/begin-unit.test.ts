// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] Every transaction the engine opens asks for read committed. What that
 * changes on a real server is measured in `@objectstack/rest`
 * (`engine-unit-isolation-dialects.test.ts`) and in driver-sql
 * (`sql-driver-44872-isolation-level.test.ts`).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * Where the engine's source calls a driver's `beginTransaction`. A new call
 * belongs in `begin-unit.ts`; only a unit that must NOT ask for a level is
 * added here, with its reason beside the call.
 */
const CALLS: Record<string, number> = {
  'begin-unit.ts': 1,
  // Its first statement is the locked read, which is current at any default.
  'predicate-write-rows.ts': 1,
};

describe('[#44872] the engine asks for read committed', () => {
  it('no source file opens a driver transaction past `beginUnit`', () => {
    const found: Record<string, number> = {};
    for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.ts$/.test(entry.name) || /\.(test|testkit|d)\.ts$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
      const calls = code.match(/\bbeginTransaction\??\.?\(/g)?.length ?? 0;
      // The declarations of the engine's own `beginTransaction` methods.
      const own = code.match(/^\s*(static |async |override )*beginTransaction\(/gm)?.length ?? 0;
      if (calls > own) found[relative(SRC, file)] = calls - own;
    }
    expect(found).toEqual(CALLS);
  });

  const scene = () => {
    const asked: unknown[] = [];
    const driver = {
      name: 'stub', supports: {},
      async connect() {}, async disconnect() {},
      async beginTransaction(...args: unknown[]) { asked.push(args); return { id: 'trx' }; },
      async commit() {}, async rollback() {},
    };
    const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never);
    engine.registerDriver(driver as never, true);
    return { engine, asked };
  };
  const READ_COMMITTED = [[{ isolationLevel: 'read_committed' }]];

  it('`engine.transaction()`', async () => {
    const { engine, asked } = scene();
    await engine.transaction(async () => undefined);
    expect(asked).toEqual(READ_COMMITTED);
  });

  it('`ctx.transaction()`', async () => {
    const { engine, asked } = scene();
    await engine.createContext({ isSystem: true } as never).transaction(async () => undefined);
    expect(asked).toEqual(READ_COMMITTED);
  });

  it('`ctx.beginTransaction()`', async () => {
    const { engine, asked } = scene();
    const ctx = engine.createContext({ isSystem: true } as never);
    const unit = await ctx.beginTransaction();
    await ctx.commitTransaction(unit!.handle);
    expect(asked).toEqual(READ_COMMITTED);
  });
});
