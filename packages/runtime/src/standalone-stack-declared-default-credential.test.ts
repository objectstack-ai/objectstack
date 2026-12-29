// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41907 — a project whose `datasourceMapping` default rule names a declared
// mysql / postgres datasource boots its primary with that datasource's
// password from `OS_DATASOURCE_<NAME>_PASSWORD`. The default was resolved to a
// bare URL and opened as `default`, a name no variable is derived for, so the
// database refused the login.
//
// The boot is the real one, `createStandaloneStack` over a compiled artifact on
// a real kernel. Only the driver factory is replaced: it records the spec each
// build received (a server is not available here) and answers a SQLite driver.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStandaloneStack, resolveStandaloneDatabase, type StandaloneStackConfig } from './standalone-stack.js';
import { Runtime } from './runtime.js';

// Pay the first transform of these at module load, outside the clocked bodies.
import '@objectstack/driver-sql';
import '@objectstack/metadata';
import '@objectstack/objectql';

const built = vi.hoisted(() => ({ specs: [] as any[], refuse: false }));

vi.mock('@objectstack/service-datasource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@objectstack/service-datasource')>();
  return {
    ...actual,
    createDefaultDatasourceDriverFactory: (opts?: never) => {
      const real = actual.createDefaultDatasourceDriverFactory(opts);
      return {
        supports: (id: string) => real.supports(id),
        create: async (spec: any) => {
          built.specs.push(spec);
          if (built.refuse) throw new Error("Access denied for user 'app' (using password: NO)");
          return real.create({ ...spec, driver: 'sqlite', config: { filename: ':memory:' }, secret: undefined });
        },
      };
    },
  };
});

const BOOT_TIMEOUT = 60_000;
const SWITCH = 'OS_DATASOURCE_ENV_CREDENTIALS';
const VARIABLE = 'OS_DATASOURCE_QA_HOME_PASSWORD';
const VALUE = 'Declared-Default-9c41e7';
const URL = 'mysql://app@db.internal:3306/qa_home';
const ENV_KEYS = [SWITCH, VARIABLE, 'OS_DATASOURCE_DEFAULT_PASSWORD', 'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'];

describe('[#41907] the declared default datasource reads its own credential variable', () => {
  let root: string;
  let runtime: Runtime | undefined;
  let output: string[];

  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, undefined as never);
    built.specs = [];
    built.refuse = false;
    root = mkdtempSync(join(tmpdir(), 'os-41907-'));
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify({
      manifest: { id: 'com.test.declared-default', name: 'Declared default', version: '1.0.0', type: 'app' },
      objects: [],
      datasources: [{ name: 'qa_home', driver: 'mysql', config: { url: URL } }],
      datasourceMapping: [{ default: true, datasource: 'qa_home' }],
    }));
    // Everything the boot prints, on either stream, whichever logger prints it.
    output = [];
    const capture = (...args: unknown[]) => { output.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation(capture);
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => { capture(String(chunk)); return true; }) as never);
    }
  });

  afterEach(async () => {
    try { await runtime?.getKernel().shutdown(); } catch { /* a refused boot never ran */ }
    runtime = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  /** Boot the stack and answer the spec its `default` datasource was built from. */
  async function boot(config: StandaloneStackConfig = {}): Promise<any> {
    const stack = await createStandaloneStack({
      projectRoot: root, artifactPath: join(root, 'objectstack.json'), skipSeedData: true, ...config,
    });
    runtime = new Runtime({ cluster: false, logger: { level: 'debug' } } as never);
    for (const plugin of stack.plugins) await runtime.getKernel().use(plugin);
    await runtime.start();
    return built.specs.find((spec) => spec.name === 'default');
  }

  it('switch on: the value reaches the driver as the secret, never the config, and no output line', async () => {
    vi.stubEnv(SWITCH, 'on');
    vi.stubEnv(VARIABLE, VALUE);
    const spec = await boot();
    expect(spec).toMatchObject({ driver: 'mysql', secret: VALUE });
    expect(spec.config.url).toBe(URL);
    expect(JSON.stringify(spec.config)).not.toContain(VALUE);
    expect(output.length).toBeGreaterThan(0); // the capture is live
    expect(output.join('\n')).not.toContain(VALUE);
  }, BOOT_TIMEOUT);

  it('switch unset or off: the variable is not read', async () => {
    vi.stubEnv(VARIABLE, VALUE);
    expect((await boot()).secret).toBeUndefined();
    await runtime!.getKernel().shutdown();
    built.specs = [];
    vi.stubEnv(SWITCH, 'off');
    expect((await boot()).secret).toBeUndefined();
  }, BOOT_TIMEOUT);

  it('the variable is derived from the declared name, not from `default`', async () => {
    vi.stubEnv(SWITCH, 'on');
    vi.stubEnv('OS_DATASOURCE_DEFAULT_PASSWORD', VALUE);
    expect((await boot()).secret).toBeUndefined();
  }, BOOT_TIMEOUT);

  it('an operator URL never reads it, though it names the same database', async () => {
    vi.stubEnv(SWITCH, 'on');
    vi.stubEnv(VARIABLE, VALUE);
    vi.stubEnv('OS_DATABASE_URL', URL);
    expect((await boot()).secret).toBeUndefined();
    expect(output.join('\n')).not.toContain(VALUE);
  }, BOOT_TIMEOUT);

  it('a host that resolved the declaration and hands the URL on names the datasource beside it', async () => {
    vi.stubEnv(SWITCH, 'on');
    vi.stubEnv(VARIABLE, VALUE);
    vi.stubEnv('OS_DATABASE_URL', URL);
    expect((await boot({ databaseUrlDatasource: 'qa_home' })).secret).toBe(VALUE);
    // …and a URL that carries a password is opened as it is.
    expect(resolveStandaloneDatabase({ databaseUrl: 'mysql://app:typed@db/x', databaseUrlDatasource: 'qa_home' }).credentialDatasource)
      .toBeUndefined();
  }, BOOT_TIMEOUT);

  it('a declared default is never built as the server\'s own address, an operator URL is', async () => {
    const spec = async (config: StandaloneStackConfig = {}) => {
      built.specs = [];
      const answer = await boot(config);
      await runtime!.getKernel().shutdown();
      return answer;
    };
    expect(await spec()).not.toHaveProperty('serverAddress');

    // Also when the declaration brings a credential of its own.
    writeFileSync(join(root, 'own.json'), JSON.stringify({
      manifest: { id: 'com.test.declared-default', name: 'Declared default', version: '1.0.0', type: 'app' },
      objects: [],
      datasources: [{ name: 'qa_home', driver: 'mysql', config: { url: URL }, external: { credentialsRef: 'sys_secret:x' } }],
      datasourceMapping: [{ default: true, datasource: 'qa_home' }],
    }));
    expect(await spec({ artifactPath: join(root, 'own.json') })).not.toHaveProperty('serverAddress');

    vi.stubEnv('OS_DATABASE_URL', URL);
    expect(await spec()).toMatchObject({ serverAddress: true });
    expect(await spec({ databaseUrlDeclared: 'qa_home' })).not.toHaveProperty('serverAddress');
    expect(await spec({ databaseUrlDatasource: 'qa_home' })).not.toHaveProperty('serverAddress');
    // Who named the URL decides, not whether a name came with it.
    expect(await spec({ databaseUrlFromProject: true })).not.toHaveProperty('serverAddress');
    vi.stubEnv('OS_DATABASE_URL', undefined as never);
    writeFileSync(join(root, 'unnamed.json'), JSON.stringify({
      manifest: { id: 'com.test.declared-default', name: 'Declared default', version: '1.0.0', type: 'app' },
      objects: [],
      datasources: [{ name: '', driver: 'mysql', config: { url: URL } }],
      datasourceMapping: [{ default: true, datasource: '' }],
    }));
    // The metadata door refuses that name later in the start; the connect comes first.
    built.specs = [];
    await expect(boot({ artifactPath: join(root, 'unnamed.json') })).rejects.toThrow();
    expect(built.specs).toHaveLength(1);
    expect(built.specs[0].config.url).toBe(URL);
    expect(built.specs[0]).not.toHaveProperty('serverAddress');
  }, BOOT_TIMEOUT);

  it('a refused login names the variable to set', async () => {
    vi.stubEnv(SWITCH, 'on');
    built.refuse = true;
    await expect(boot()).rejects.toThrow(VARIABLE);
  }, BOOT_TIMEOUT);
});
