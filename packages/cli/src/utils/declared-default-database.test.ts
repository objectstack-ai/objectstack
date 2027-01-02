// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47139] The one reading of the declared default datasource by the commands
 * that name a database. The commands themselves, on a real PostgreSQL:
 * `schema-migration-lock.declared-default-database.integration.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveProjectDatabaseUrl } from '@objectstack/runtime';
import { composeStacks, defineStack } from '@objectstack/spec';
import '@objectstack/metadata-core';
import {
  describeChangeTargets,
  describeDatabase,
  describeLocalDatabase,
  isSameDatabase,
  printDatabaseRows,
  printReportedDatabase,
  readDeclaredDefaultOfArtifact,
  readRoutedDefault,
  scopeDeclaredConnects,
} from './declared-default-database.js';

const PASSWORD = 'pw-47139-never-printed';
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'os-47139-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What `os dev` / `os start` read for a project whose artifact holds `stack`: the resolution, then the reading. */
async function read(stack: Record<string, unknown>, opts: { env?: Record<string, string>; explicitUrl?: string } = {}) {
  const artifactPath = join(dir, 'objectstack.json');
  writeFileSync(artifactPath, JSON.stringify(stack));
  const resolved = resolveProjectDatabaseUrl({ env: opts.env ?? {}, explicitUrl: opts.explicitUrl, projectRoot: dir, artifactPath });
  return { source: resolved.source, declared: await readDeclaredDefaultOfArtifact(resolved, artifactPath) };
}

const home = (driver: string, config: Record<string, unknown>, rules: unknown[] = [{ default: true, datasource: 'home' }]) =>
  ({ datasources: [{ name: 'home', driver, config }], datasourceMapping: rules });
const SERVER = { host: 'db.internal', port: 5433, database: 'app', username: 'svc', password: PASSWORD };

describe('readDeclaredDefaultOfArtifact: a server declared by host and port', () => {
  it.each([
    ['postgres', SERVER, 'db.internal:5433/app'],
    ['postgres', { database: 'app', username: 'svc' }, 'localhost/app'],
    ['mysql', { host: 'my.internal', port: 3307, database: 'app' }, 'my.internal:3307/app'],
    ['mysql', { port: 3307, database: 'app' }, 'localhost:3307/app'],
  ])('%s %j is named, and the opened file beside it', async (driver, config, database) => {
    const { source, declared } = await read(home(driver, config));
    expect(source).toBe('unified-default');
    expect(declared).toEqual({ datasource: 'home', database, localObjects: false, yields: true });
  });

  it('reads the rules as the engine does: lowest priority first, and one for every name is a default', async () => {
    const other = { name: 'other', driver: 'postgres', config: { host: 'o', database: 'x' } };
    const stack = home('postgres', SERVER, [
      { default: true, datasource: 'other', priority: 50 },
      { objectPattern: '*', datasource: 'home', priority: 20 },
      { objectPattern: 'log_*', datasource: 'default', priority: 10 },
    ]);
    const { declared } = await read({ ...stack, datasources: [...stack.datasources, other] });
    expect(declared).toEqual({ datasource: 'home', database: 'db.internal:5433/app', localObjects: true, yields: false });
  });

  it.each([
    [{ default: true }, true],
    [{ default: true, namespace: 'crm' }, true],
    [{ objectPattern: '*' }, false],
    [{ default: true, objectPattern: '*' }, false],
  ])('the rule %j gives way to OS_DATABASE_URL: %s', async (rule, yields) => {
    const { declared } = await read(home('postgres', SERVER, [{ ...rule, datasource: 'home' }]));
    expect(declared?.yields).toBe(yields);
  });
});

describe('readDeclaredDefaultOfArtifact: a multi-package `preserve` artifact', () => {
  type Body = Record<string, any>;
  /** The real composer over two packages, `svc` first: each body keeps its collections, the top level keeps none. */
  const composed = (svc: Body, crm: Body) => {
    const pkg = (id: string, body: Body) => defineStack(
      { manifest: { id: `com.example.${id}`, name: id, namespace: id, version: '1.0.0', type: 'app' }, ...body } as never, { strict: false });
    const artifact = JSON.parse(JSON.stringify(composeStacks([pkg('svc', svc), pkg('crm', crm)], { manifest: 'preserve' })));
    expect(artifact).not.toHaveProperty('datasourceMapping');
    expect(artifact).not.toHaveProperty('datasources');
    return artifact as { manifest: Body; packages: Array<{ manifest: Body }> };
  };
  // No inline password: a package body refuses one, at the boot and here.
  const { datasources, datasourceMapping } = home('postgres', { host: 'db.internal', port: 5433, database: 'app', username: 'svc' });
  const HOME = { datasource: 'home', database: 'db.internal:5433/app', localObjects: false, yields: true };

  it.each([
    ['one body', composed({}, { datasources, datasourceMapping })],
    ['two bodies', composed({ datasourceMapping }, { datasources })],
  ])('the rule and its datasource are read out of %s', async (_name, artifact) => {
    expect(await read(artifact)).toEqual({ source: 'unified-default', declared: HOME });
  });

  it('at equal priority the first package\'s rule wins, as the engine reads the boot\'s own fold', async () => {
    const other = { name: 'other', driver: 'postgres', config: { host: 'o', database: 'x' } };
    const { declared } = await read(composed(
      { datasources: [other], datasourceMapping: [{ default: true, datasource: 'other' }] },
      { datasources, datasourceMapping },
    ));
    expect(declared).toEqual({ ...HOME, datasource: 'other', database: 'o/x' });
  });

  it('a body an older protocol wrote is converted before the fold, which refuses it as written', async () => {
    const artifact = composed({}, { datasources, datasourceMapping });
    artifact.manifest.engines = { protocol: '^16.0.0' };
    artifact.packages[1]!.manifest.datasources[0].driver = 'mongo'; // `mongodb` since protocol 17
    // Converted, it is MongoDB, which the boot selects by its scheme and refuses.
    // Left as written, the fold refuses it and the unified default answers.
    expect(await read(artifact)).toEqual({ source: 'config-datasource', declared: undefined });
  });
});

describe('readDeclaredDefaultOfArtifact: every other setup answers as before', () => {
  it.each([
    ['a declared url', home('postgres', { url: 'postgres://svc@db.internal:5433/app' }), {}, 'config-datasource'],
    ['MongoDB by host and port, which the boot refuses', home('mongodb', { host: 'mo.internal', port: 27017, database: 'app' }), {}, 'config-datasource'],
    ['a declared SQLite file', home('sqlite', { filename: './data/main.db' }), {}, 'config-datasource'],
    ['OS_DATABASE_URL', home('postgres', SERVER), { env: { OS_DATABASE_URL: 'file:/x.db' } }, 'env'],
    ['--database', home('postgres', SERVER), { explicitUrl: 'postgres://svc@elsewhere/app' }, 'explicit'],
    ['no default rule', home('postgres', SERVER, [{ namespace: 'crm', datasource: 'home' }]), {}, 'unified-default'],
    ['a default rule on default', home('postgres', SERVER, [{ default: true, datasource: 'default' }]), {}, 'unified-default'],
    ['an undeclared datasource', { datasourceMapping: [{ default: true, datasource: 'home' }] }, {}, 'unified-default'],
  ])('%s', async (_name, stack, opts, source) => {
    expect(await read(stack as Record<string, unknown>, opts)).toEqual({ source, declared: undefined });
  });

  it('no artifact, or a remote one, answers nothing', async () => {
    const resolved = { url: 'file:/x.db', source: 'unified-default' };
    expect(await readDeclaredDefaultOfArtifact(resolved, join(dir, 'absent.json'))).toBeUndefined();
    expect(await readDeclaredDefaultOfArtifact(resolved, 'https://example.com/objectstack.json')).toBeUndefined();
    expect(await readDeclaredDefaultOfArtifact(resolved, undefined)).toBeUndefined();
  });
});

describe('readRoutedDefault: a booted kernel', () => {
  const file = { config: { client: 'better-sqlite3', connection: { filename: '/p/objectstack.db' } } };
  const server = { config: { client: 'pg', connection: { host: 'db.internal', port: 5433, database: 'app', user: 'svc', password: PASSWORD } } };
  const kernel = (over: { mapped?: string | null; driver?: unknown; named?: boolean } = {}) => ({
    getService: (name: string) => {
      if (name === 'objectql') {
        return {
          resolveMappedDatasource: () => (over.mapped === undefined ? 'home' : over.mapped),
          getDriverByName: (datasource: string) => (datasource === 'home' ? ('driver' in over ? over.driver : server) : undefined),
        };
      }
      if (name === 'operator-named-database' && over.named) return { url: `postgres://svc:${PASSWORD}@x/y` };
      throw new Error(`Service '${name}' not found`);
    },
  });

  it('names the datasource the engine routes every object to, beside a SQLite primary', () => {
    expect(readRoutedDefault(kernel(), file)).toEqual({ datasource: 'home', database: 'db.internal:5433/app', driver: server });
  });

  it.each([
    ['no rule covers every object', kernel({ mapped: null }), file],
    ['the rule names default', kernel({ mapped: 'default' }), file],
    ['the datasource has no live driver', kernel({ driver: undefined }), file],
    ['the operator named the primary', kernel({ named: true }), file],
    ['the primary is the server itself', kernel(), { config: { client: 'pg', connection: `postgres://svc:${PASSWORD}@db.internal:5433/app` } }],
    ['the declared file is the primary', kernel({ driver: { config: { filename: '/p/../p/objectstack.db' } } }), file],
    ['there is no SQL primary', kernel(), null],
  ])('answers nothing when %s', (_name, k, primary) => {
    expect(readRoutedDefault<{ config?: any }>(k, primary)).toBeNull();
  });
});

describe('one database under two spellings', () => {
  it('a url and its fields are the same database, and another port, name or file is not', () => {
    const fields = { client: 'pg', connection: { host: 'DB.internal', database: 'app' } };
    expect(isSameDatabase({ client: 'pg', connection: 'postgres://u:p@db.internal:5432/app?sslmode=require' }, fields)).toBe(true);
    expect(isSameDatabase({ client: 'pg', connection: 'postgres://db.internal:5433/app' }, fields)).toBe(false);
    expect(isSameDatabase({ client: 'pg', connection: 'postgres://db.internal/other' }, fields)).toBe(false);
    expect(isSameDatabase({ filename: ':memory:' }, { filename: ':memory:' })).toBe(false);
  });

  it('a password is in no description', () => {
    for (const config of [SERVER, { url: `postgres://svc:${PASSWORD}@h/app` }, { client: 'pg', connection: { ...SERVER } }, { database: 'app', password: PASSWORD }]) {
      expect(describeDatabase(config)).toMatch(/\/app$/);
      expect(describeDatabase(config)).not.toContain(PASSWORD);
    }
  });
});

describe('what the lines say', () => {
  it('the confirmation of os migrate apply names the databases the changes go to', () => {
    const stack = { database: 'db:5432/app', telemetryDatabase: '/p/t.db' };
    expect(describeChangeTargets([], stack)).toBe('db:5432/app');
    expect(describeChangeTargets(['/p/o.db'], stack)).toBe('/p/o.db');
    expect(describeChangeTargets(['/p/o.db', 'db:5432/app', '/p/o.db'], stack)).toBe('db:5432/app and /p/o.db');
    expect(describeChangeTargets(['db:5432/app', '/p/t.db'], stack)).toBe('db:5432/app and its telemetry database /p/t.db');
    expect(describeChangeTargets(['/p/t.db'], stack)).toBe('the telemetry database /p/t.db');
  });

  it('the local file is named with what it holds, a long list cut', () => {
    const routed = { database: 'db:5432/app' };
    expect(describeLocalDatabase('/p/o.db', ['sys_packages'], routed))
      .toBe('Local database file: /p/o.db, for sys_packages (the package registry), not kept in db:5432/app.');
    expect(describeLocalDatabase('/p/o.db', ['sys_packages', 'a', 'b', 'c', 'd', 'e', 'f'], routed)).toContain('a, b, c, d and 2 more table(s)');
    expect(describeLocalDatabase('/p/o.db', [], routed)).toContain('for no object of this deployment');
  });

  it('a data command prints the declared default, and the local file only where the run reads it', () => {
    const NOTE = 'Local database file: /p/o.db, for log_x, not kept in db:5432/app.';
    const primary = { dbLabel: '/p/o.db', dbSource: { kind: 'default' }, drivers: [] } as unknown as Parameters<typeof printReportedDatabase>[0];
    const declared = (localObjects: boolean) => ({
      ...primary, declaredDefault: { datasource: 'home', database: 'db:5432/app', driver: {} as never, localDatabaseNote: NOTE, localObjects },
    });
    const printed = (...args: Parameters<typeof printReportedDatabase>): string[] => {
      const lines: string[] = [];
      const log = vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
      try { printReportedDatabase(...args); } finally { log.mockRestore(); }
      // eslint-disable-next-line no-control-regex
      return lines.map((line) => line.replace(/\u001b\[[0-9;]*m/g, '').replace(/^\W+/, ''));
    };
    expect(printed(primary)).toEqual(['Database: /p/o.db']);
    expect(printed(declared(false))).toEqual(['Database: db:5432/app']);
    expect(printed(declared(true))).toEqual(['Database: db:5432/app', NOTE]);
  });

  it('os dev and os start print the declared default first, or the one row they always did', () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    try {
      printDatabaseRows('file:/p/o.db', { datasource: 'home', database: 'db:5432/app', localObjects: false, yields: true });
      printDatabaseRows('file:/p/o.db', undefined);
    } finally {
      log.mockRestore();
    }
    // eslint-disable-next-line no-control-regex
    const plain = lines.map((line) => line.replace(/\u001b\[[0-9;]*m/g, ''));
    expect(plain).toEqual([
      expect.stringMatching(/Database: db:5432\/app \(the project config's default datasource "home"\)$/),
      expect.stringMatching(/Local file: file:\/p\/o\.db \(the package registry, sys_packages\)$/),
      expect.stringMatching(/Database: file:\/p\/o\.db$/),
    ]);
  });
});

describe('[#47247] scopeDeclaredConnects: which declared datasources a one-shot boot connects', () => {
  /** A connection service that fails for `down`, and what it was asked to connect. */
  function connects(scope: 'every' | 'platform', down: readonly string[] = [], home: string | null = 'home') {
    const asked: string[] = [];
    const warned: string[] = [];
    const service = {
      async connectDeclared(input: { datasources: readonly { name: string }[] }) {
        for (const { name } of input.datasources) {
          asked.push(name);
          if (down.includes(name)) throw new Error(`datasource '${name}': connect failed`);
        }
        return input.datasources.map(({ name }) => ({ name, status: 'connected' }));
      },
      getConnectionState: (name: string) => (down.includes(name) ? { availability: 'failed' } : undefined),
    };
    scopeDeclaredConnects(service, { scope, home: () => home ?? undefined, logger: { warn: (m) => warned.push(m) } });
    const run = () => service.connectDeclared({
      datasources: [{ name: 'archive' }, { name: 'ledger' }, { name: 'home' }],
      mappedObjects: { home: ['crm_deal', 'sys_metadata'], ledger: ['sys_audit_log'], archive: ['crm_old_deal'] },
    } as Parameters<typeof service.connectDeclared>[0]);
    return { run, asked, warned };
  }

  it('connects the declared default and a datasource that keeps a platform object, and no other', async () => {
    const { run, asked, warned } = connects('platform');
    expect((await run()).map((r) => r.name)).toEqual(['home', 'ledger']);
    expect(asked).toEqual(['home', 'ledger']);
    expect(warned).toEqual([]);
  });

  it('goes on without a datasource beside the default that is down, and says which', async () => {
    const { run, warned } = connects('platform', ['ledger', 'archive']);
    expect((await run()).map((r) => r.name)).toEqual(['home']);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("'ledger'");
  });

  it.each(['platform', 'every'] as const)('%s: a declared default that is down ends the boot, with its name and the variable to use', async (scope) => {
    await expect(connects(scope, ['home']).run()).rejects.toThrow(/datasource 'home': connect failed[\s\S]*OS_DATABASE_URL/);
  });

  it('every: connects all of them, and one that is down ends the boot in its own words', async () => {
    const all = connects('every');
    expect((await all.run()).map((r) => r.name)).toEqual(['archive', 'ledger', 'home']);
    await expect(connects('every', ['archive']).run()).rejects.toThrow(/^datasource 'archive': connect failed$/);
  });

  it('with no declared default, each is one beside it, and one that is down does not keep the next from connecting', async () => {
    const { run, asked, warned } = connects('platform', ['ledger'], null);
    expect((await run()).map((r) => r.name)).toEqual(['home']);
    expect(asked).toEqual(['ledger', 'home']);
    expect(warned).toHaveLength(1);
  });
});
