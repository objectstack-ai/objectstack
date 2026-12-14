// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #21733 — the ONE `telemetry` sibling provision every serving boot runs
 * (ADR-0057 §3.6), and the primary a standalone stack keys it on.
 *
 * `provisionTelemetryDatasource` used to be inline in `serve.ts`'s config-load
 * fallback, so the standalone stack — every plain `os dev` — never provisioned
 * the sibling the fallback did. Both boots now call it; this file pins what it
 * registers: a sibling only where `OS_TELEMETRY_DB=<path>` names one, in a
 * development boot and a production boot alike (ADR-0057 §3.6 amendment).
 *
 * Integration tier: it starts a real SQLite driver for the sibling (the
 * `@objectstack/driver-sql` import below is what the tier partition measures).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { provisionTelemetryDatasource, standaloneTelemetryPrimary } from './telemetry-datasource.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the helpers reach them through dynamic `import()`s inside
// clocked `it()` bodies (`scripts/check-test-source-alias.mjs`).
import '@objectstack/service-datasource';
import '@objectstack/runtime';

const ENV_KEYS = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'] as const;
const ORIGINAL_ENV: Record<string, string | undefined> = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const dirs: string[] = [];
const opened: SqlDriver[] = [];

afterEach(async () => {
  for (const driver of opened.splice(0)) await driver.disconnect();
  for (const key of ENV_KEYS) {
    const original = ORIGINAL_ENV[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function scratch(): string {
  const d = mkdtempSync(join(tmpdir(), 'os-21733-telemetry-'));
  dirs.push(d);
  return d;
}

/** Provision against a recording `use`, and hand back what was registered. */
async function provision(primaryPath: string | undefined, env: Record<string, string | undefined>, dev: boolean) {
  const used: any[] = [];
  const path = await provisionTelemetryDatasource({
    primaryPath,
    env,
    dev,
    use: (plugin) => { used.push(plugin); },
    warn: () => {},
  });
  for (const plugin of used) if (plugin?.driver instanceof SqlDriver) opened.push(plugin.driver);
  return { path, used };
}

describe('provisionTelemetryDatasource — the one telemetry provision (#21733)', () => {
  it('no OS_TELEMETRY_DB: neither a dev boot nor a production boot registers a sibling or creates a file', async () => {
    const dir = scratch();
    for (const dev of [true, false]) {
      const { path, used } = await provision(join(dir, 'A.db'), {}, dev);
      expect(path, `dev=${dev}`).toBeUndefined();
      expect(used, `dev=${dev}`).toEqual([]);
    }
    expect(existsSync(join(dir, 'A.telemetry.db'))).toBe(false);
  });

  it('OS_TELEMETRY_DB=<path> registers `driver.telemetry` at that path in a dev boot, under the dev self-heal', async () => {
    const dir = scratch();
    const explicit = join(dir, 'split.db');
    const { path, used } = await provision(join(dir, 'A.db'), { OS_TELEMETRY_DB: explicit }, true);
    expect(path).toBe(explicit);
    expect(used).toHaveLength(1);
    expect(used[0].name).toBe('com.objectstack.driver.telemetry');
    expect(used[0].driver).toBeInstanceOf(SqlDriver);
    expect(used[0].driver.name).toBe('telemetry');
    // The SAME decision the primary reads (`devAutoMigrateConfig`).
    expect(used[0].driver.autoMigrate).toBe('safe');
    expect(existsSync(explicit)).toBe(true);
  });

  it('OS_TELEMETRY_DB=<path> registers it in a production boot too, and never self-heals there', async () => {
    const dir = scratch();
    const explicit = join(dir, 'elsewhere.db');
    const { path, used } = await provision(join(dir, 'A.db'), { OS_TELEMETRY_DB: explicit }, false);
    expect(path).toBe(explicit);
    expect(used).toHaveLength(1);
    expect(used[0].driver.name).toBe('telemetry');
    expect(used[0].driver.autoMigrate).toBe('off');
  });

  it('OS_TELEMETRY_DB=0|false|off opts out in both modes: nothing registered, no file', async () => {
    const dir = scratch();
    for (const off of ['0', 'false', 'off']) {
      for (const dev of [true, false]) {
        const { path, used } = await provision(join(dir, 'A.db'), { OS_TELEMETRY_DB: off }, dev);
        expect(path, `${off} dev=${dev}`).toBeUndefined();
        expect(used, `${off} dev=${dev}`).toEqual([]);
      }
    }
    expect(existsSync(join(dir, 'A.telemetry.db'))).toBe(false);
  });

  it('no file-backed primary, no sibling', async () => {
    expect((await provision(undefined, {}, true)).used).toEqual([]);
    expect((await provision(undefined, { OS_TELEMETRY_DB: '/nowhere/t.db' }, true)).used).toEqual([]);
  });
});

describe('standaloneTelemetryPrimary — the primary a standalone stack keys the sibling on (#21733)', () => {
  it('is the native sqlite file the stack would open, and nothing for any other kind', async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    const dir = scratch();
    expect(await standaloneTelemetryPrimary({ projectRoot: dir, databaseUrl: `file:${join(dir, 'A.db')}` }))
      .toBe(join(dir, 'A.db'));
    // The unified default the stack falls back to, under the project root.
    expect(await standaloneTelemetryPrimary({ projectRoot: dir }))
      .toBe(join(dir, '.objectstack', 'data', 'objectstack.db'));
    expect(await standaloneTelemetryPrimary({ projectRoot: dir, databaseUrl: ':memory:' })).toBeUndefined();
    expect(await standaloneTelemetryPrimary({ projectRoot: dir, databaseUrl: `wasm-sqlite://${join(dir, 'w.db')}` }))
      .toBeUndefined();
    expect(await standaloneTelemetryPrimary({ projectRoot: dir, databaseUrl: 'postgres://u:p@localhost:5432/db' }))
      .toBeUndefined();
  });
});
