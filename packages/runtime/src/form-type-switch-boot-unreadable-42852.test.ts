// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6 rule 7] A stored `view` body whose form content cannot be read
 * closes the public links it names, "and the boot says so once at `error`,
 * naming the row and the ceremony". On a REAL kernel over a SQLite file, with
 * `os serve`'s data spine, the REST doors and the guard, and no request made:
 *
 *  1. the start-up says the line once, at `error`, after every package has
 *     registered and before the server listens, and a later request to the
 *     public form door does not say it again;
 *  2. a database with no such row, one with a form that can be read, and a new
 *     database say nothing;
 *  3. a read that fails is one warning, and the server starts;
 *  4. a host whose protocol does not offer the reader starts.
 *
 * The line is the protocol's own (`readUnreadableFormBodies`,
 * `@objectstack/metadata-protocol`), which remembers per process what it said:
 * each case stores a row name of its own.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
// Paid at collection, so no case's clocked window pays the first load.
import '@objectstack/metadata';
import { DriverPlugin } from './driver-plugin.js';
import { FormTypeSwitchBootGuardPlugin } from './form-type-switch-boot-guard.js';

const COMMAND = 'os migrate stored-forms';
const ORIGIN = 'http://localhost:3000/api/v1';

const dirs: string[] = [];
const kernels: ObjectKernel[] = [];

/** A SQLite store whose `sys_metadata` reads fail while `failing` is set: a store that went away after the schema sync. */
class FlakyDriver extends SqlDriver {
  failing = false;
  override async find(...args: Parameters<SqlDriver['find']>): ReturnType<SqlDriver['find']> {
    if (this.failing && args[0] === 'sys_metadata') throw new Error('connection lost');
    return super.find(...args);
  }
}

interface Boot {
  kernel: ObjectKernel;
  driver: FlakyDriver;
  /** What the process wrote to `console.error` during the boot and since. */
  errors: string[];
  /** The kernel logger's warnings. */
  warnings: string[];
  /** The boot's own order: the phases a late plugin saw settle, and `said` where the line was written. */
  order: string[];
  get: (path: string) => Promise<{ status: number; body: any }>;
}

function databaseFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-form-unreadable-boot-'));
  dirs.push(dir);
  return join(dir, 'data.db');
}

interface BootOptions {
  /** The store fails once the boot's `kernel:ready` handlers have settled. */
  failingReads?: boolean;
  /** A host whose protocol does not offer the reader. */
  withoutReader?: boolean;
}

async function boot(file: string, opts: BootOptions = {}): Promise<Boot> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  kernels.push(kernel);
  const driver = new FlakyDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  const errors: string[] = [];
  const warnings: string[] = [];
  const order: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const line = args.map(String).join(' ');
    errors.push(line);
    if (line.includes(COMMAND)) order.push('said');
  });
  vi.spyOn((kernel as unknown as { logger: { warn: (message: string) => void } }).logger, 'warn')
    .mockImplementation((message: string) => { warnings.push(message); });
  await kernel.use(new DriverPlugin(driver as never));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new FormTypeSwitchBootGuardPlugin());
  await kernel.use(new PlatformObjectsPlugin() as never);
  await kernel.use(new HonoServerPlugin({ port: 0 }) as never);
  await kernel.use(createRestApiPlugin({ api: { requireAuth: false } } as never) as never);
  // `use()`d last, so its `kernel:ready` handler is the last one registered:
  // where an installed package's rehydrate still registers packages.
  await kernel.use({
    name: 'com.test.late',
    version: '1.0.0',
    init: async (ctx: any) => {
      ctx.hook('kernel:ready', async () => {
        order.push('ready');
        driver.failing = opts.failingReads === true;
        if (opts.withoutReader) ctx.getService('protocol').getUnreadableFormBodies = undefined;
      });
      ctx.hook('kernel:listening', async () => { order.push('listening'); });
    },
  } as never);
  await kernel.bootstrap();
  const server = await (kernel as any).getServiceAsync('http-server');
  const get = async (path: string) => {
    const res: Response = await server.getRawApp().request(`${ORIGIN}${path}`);
    return { status: res.status, body: await res.json() };
  };
  return { kernel, driver, errors, warnings, order, get };
}

/** A stored row as it exists at rest: written past every door, none of which admits it. */
function storeView(file: string, name: string, body: Record<string, unknown>): void {
  const db = new DatabaseSync(file);
  try {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO sys_metadata (id, type, name, package_id, state, version, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(`row_${name}`, 'view', name, null, 'active', 1, JSON.stringify({ name, ...body }), now, now);
  } finally {
    db.close();
  }
}

/** A database this release created and served once, with `rows` stored in it since. */
async function servedDatabase(store: (file: string) => void = () => undefined): Promise<string> {
  const file = databaseFile();
  const first = await boot(file);
  expect(about(first)).toEqual([]);
  await first.kernel.shutdown();
  vi.restoreAllMocks();
  store(file);
  return file;
}

/** A `viewKind: 'form'` item with no `config`: form content no reader can turn into a form. */
const unreadable = (link: string) => ({
  object: 'sys_user', viewKind: 'form', sharing: { publicLink: `/forms/${link}`, allowAnonymous: true },
});

/** Everything a boot said about stored forms, at either level. */
const about = (b: Boot): string[] => [
  ...b.errors.filter((line) => line.includes(COMMAND)),
  ...b.warnings.filter((line) => line.includes('[form-type-switch]')),
];

afterEach(async () => {
  for (const kernel of kernels.splice(0)) {
    if (kernel.getState() === 'running') await kernel.shutdown();
  }
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the start-up names a stored form that cannot be read (ADR-0159 D6 rule 7)', () => {
  it('says it once at error, naming the row, its link and the command, before the server listens; a form request does not repeat it', async () => {
    const file = await servedDatabase((f) => storeView(f, 'sys_user.broken_a', unreadable('broken-a')));
    const b = await boot(file);
    expect(b.kernel.getState()).toBe('running');
    const said = about(b);
    expect(said).toHaveLength(1);
    expect(b.errors).toContain(said[0]);
    expect(said[0]).toContain("'sys_user.broken_a'");
    expect(said[0]).toContain('/forms/broken-a');
    expect(said[0]).toContain(`\`${COMMAND}\``);
    // After the last `kernel:ready` handler, where a package can still
    // register: the line depends on whether the row's package accepts saves.
    expect(b.order).toEqual(['ready', 'said', 'listening']);

    const answer = await b.get('/forms/broken-a');
    expect([answer.status, answer.body?.code]).toEqual([404, 'FORM_NOT_FOUND']);
    expect(about(b)).toEqual(said);
  });

  it('a database with no stored form, and one whose stored form can be read, say nothing', async () => {
    const empty = await boot(await servedDatabase());
    expect(empty.kernel.getState()).toBe('running');
    expect(about(empty)).toEqual([]);
    vi.restoreAllMocks();

    const readable = await boot(await servedDatabase((f) => storeView(f, 'sys_user.readable', {
      object: 'sys_user', viewKind: 'form', config: { type: 'simple', sections: [] },
    })));
    expect(readable.kernel.getState()).toBe('running');
    expect(about(readable)).toEqual([]);
  });

  it('a new database starts quietly: nothing about stored forms, and no missing table', async () => {
    const b = await boot(databaseFile());
    expect(b.kernel.getState()).toBe('running');
    expect(about(b)).toEqual([]);
    expect([...b.errors, ...b.warnings].filter((line) => line.includes('no such table'))).toEqual([]);
  });

  it('a read that fails is one warning that says why, and the server starts', async () => {
    const file = await servedDatabase((f) => storeView(f, 'sys_user.broken_b', unreadable('broken-b')));
    const b = await boot(file, { failingReads: true });
    expect(b.kernel.getState()).toBe('running');
    expect(b.order).toEqual(['ready', 'listening']);
    const said = about(b);
    expect(said).toHaveLength(1);
    expect(b.warnings).toContain(said[0]);
    expect(said[0]).toContain(COMMAND);

    // Nothing was recorded as said: the first form request after the store is back says it.
    b.driver.failing = false;
    await b.get('/forms/broken-b');
    expect(b.errors.filter((line) => line.includes("'sys_user.broken_b'"))).toHaveLength(1);
  });

  it('a host whose protocol does not offer the reader starts and says nothing', async () => {
    const file = await servedDatabase((f) => storeView(f, 'sys_user.broken_c', unreadable('broken-c')));
    const b = await boot(file, { withoutReader: true });
    expect(b.kernel.getState()).toBe('running');
    expect(about(b)).toEqual([]);
  });
});
