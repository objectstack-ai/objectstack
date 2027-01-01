// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Neither build of SQLite can be loaded: the development boot is refused with
 * the repair, and no other store is opened in the database's place (#47612).
 *
 * `../sqlite-driver-fallback.test.ts` pins the refusal over mocked drivers.
 * This file drives the real driver packages through the door every boot uses,
 * the connection service, where the refusal's closing sentence is chosen too.
 * Faked: the two seams where each package loads its engine.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { DatasourceConnectionService } from '../datasource-connection-service.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { SQLITE_ENGINE_UNAVAILABLE_REMEDY } from '../connect-failure-remedy.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-47612-')); });
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** What better-sqlite3's loader throws for an addon that was never built. */
const notBuilt = () =>
  Object.assign(
    new Error("Cannot find module '/x/better-sqlite3/build/Release/better_sqlite3.node'\nRequire stack:\n- /x/binding.js"),
    { code: 'MODULE_NOT_FOUND' },
  );

async function failBothEngines(): Promise<void> {
  const probe = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const clientProto = Object.getPrototypeOf((probe as any).knex.client);
  await probe.disconnect();
  vi.spyOn(clientProto, 'acquireRawConnection').mockRejectedValue(notBuilt());
  vi.spyOn(SqliteWasmDriver.prototype, 'connect').mockRejectedValue(new Error('sql-wasm.wasm could not be read'));
}

function connectPrimary(filename: string) {
  const registered: string[] = [];
  const service = new DatasourceConnectionService({
    factory: () => createDefaultDatasourceDriverFactory({ dev: true }),
    engine: () => ({
      registerDriver: (driver: { name?: string }) => { registered.push(String(driver?.name)); },
      getDriverByName: () => undefined,
    }) as any,
  });
  const answer = service.connect(
    { name: 'default', driver: 'sqlite', config: { filename }, origin: 'code', bootCritical: true },
    { asDefault: true, serverAddress: true, context: { origin: 'code', trigger: 'declared-auto' } } as any,
  );
  return { answer, registered };
}

describe('development, neither build of SQLite loads (#47612)', () => {
  it('the primary refuses the boot with both reasons and the repair, and registers no driver', async () => {
    await failBothEngines();
    const filename = join(dir, 'app.db');
    const { answer, registered } = connectPrimary(filename);
    const message = await answer.then(() => 'connected', (e: Error) => e.message);

    expect(message).toContain(filename);
    expect(message).toContain("Cannot find module '/x/better-sqlite3/build/Release/better_sqlite3.node'");
    expect(message).toContain('sql-wasm.wasm could not be read');
    expect(message).toContain('npm rebuild better-sqlite3');
    expect(message).toContain('npm install @objectstack/driver-sqlite-wasm');
    // The native failure reads as a module-not-found, which used to pick the
    // unbuilt-workspace advice.
    expect(message).toContain(SQLITE_ENGINE_UNAVAILABLE_REMEDY);
    expect(message).not.toContain('pnpm build');
    expect(message).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
    expect(registered).toEqual([]);
    expect(existsSync(filename)).toBe(false);
  });

  it('control: with wasm SQLite loading, the same boot connects', async () => {
    await failBothEngines();
    vi.mocked(SqliteWasmDriver.prototype.connect).mockRestore();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { answer, registered } = connectPrimary(':memory:');
    expect((await answer).status).toBe('connected');
    expect(registered).toHaveLength(1);
  });
});
