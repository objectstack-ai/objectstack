// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D3, D4] What the sync commands need from a person before they
 * start: which server a bare `os push` goes to and with whose key, and what
 * `os validate` says about a syncable package with neither.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from '@oclif/core';
// `os validate` loads these in its body: loaded here, no case pays for them.
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/spec/migrations';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';
import { Doors } from '../src/sync/doors-46467.fixture.js';
import { ID, folderWith, swap } from '../src/sync/sync-46467.fixture.js';

const { default: Push } = await import('../src/commands/push.js');
const { default: Validate } = await import('../src/commands/validate.js');
const { isExitSignal } = await import('../src/utils/format.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..') });
const root = mkdtempSync(join(tmpdir(), 'os-sync-target-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LEAVE = 'https://leave.example.com';
const OTHER = 'https://other.example.com';

let project: string;
let home: string;
let doors: Doors;
/** Every server that was asked, with the key it was sent. */
let sent: Set<string>;
let made = 0;

beforeEach(() => {
  const place = join(root, String(made++));
  [project, home] = [join(place, 'project'), join(place, 'home')];
  for (const dir of [project, join(home, '.objectstack')]) mkdirSync(dir, { recursive: true });
  doors = new Doors();
  sent = new Set();
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('OS_RUNTIME_URL', undefined);
  vi.stubEnv('OS_RUNTIME_TOKEN', undefined);
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    sent.add(`${new URL(String(input)).origin} ${new Headers(init.headers).get('Authorization')}`);
    return doors.fetch(input, init);
  });
  put(folderWith());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function put(files: ReadonlyMap<string, string>): void {
  for (const [file, text] of files) {
    const at = join(project, 'packages', ID, file);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
}

const signedIn = (url: string, token = 'session'): void => writeFileSync(join(home, '.objectstack', 'credentials.json'), JSON.stringify({ url, token, createdAt: '2026-12-30T00:00:00Z' }));
const remembered = (url: string, token = 'runtime-key'): void => writeFileSync(join(home, '.objectstack', 'cloud.json'), JSON.stringify({ runtimeTarget: { url, token }, deployTarget: 'runtime' }));

async function run(command: { run(argv: string[], config: Config): Promise<unknown> }, ...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  const hear = (...args: unknown[]): void => void said.push(args.map(String).join(' '));
  const spies = (['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation(hear));
  const code = process.exitCode;
  // `--json` is written past `console`.
  spies.push(vi.spyOn(process.stdout, 'write').mockImplementation(((text: unknown, ...rest: unknown[]) => {
    hear(text);
    const done = rest.at(-1);
    if (typeof done === 'function') done();
    return true;
  }) as typeof process.stdout.write) as never);
  try {
    await command.run(argv, config);
    return { exit: Number(process.exitCode ?? 0), said: said.join('\n') };
  } catch (error) {
    if (!isExitSignal(error)) throw error;
    return { exit: (error as unknown as { oclif: { exit: number } }).oclif.exit, said: said.join('\n') };
  } finally {
    process.exitCode = code;
    for (const spy of spies) spy.mockRestore();
  }
}
const push = (...argv: string[]) => run(Push, '--yes', ...argv);

describe('whose key', () => {
  it('the session of `os login` is enough, and names the server too', async () => {
    signedIn(`${LEAVE}/`);
    expect((await push()).exit).toBe(0);
    expect([...sent]).toEqual([`${LEAVE} Bearer session`]);
  });

  it('a session is sent to its own server only', async () => {
    signedIn(LEAVE);
    expect(await push('--url', OTHER)).toMatchObject({ exit: 1, said: expect.stringContaining(`No key for ${OTHER}.\n    Sign in with \`os login --url ${OTHER} --force\``) });
    expect(sent.size).toBe(0);
  });

  it('a key that is passed comes first, then the one of `use-runtime`, which also names the server before `os login` does', async () => {
    signedIn(LEAVE);
    remembered(LEAVE);
    await push('--token', 'passed');
    await push();
    remembered(OTHER);
    rmSync(join(project, '.objectstack'), { recursive: true });
    await push();
    expect([...sent]).toEqual([`${LEAVE} Bearer passed`, `${LEAVE} Bearer runtime-key`, `${OTHER} Bearer runtime-key`]);
  });

  it('a session that ended says how to sign in again', async () => {
    signedIn(LEAVE);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'No session.' } }), { status: 401 }));
    expect(await push()).toMatchObject({ exit: 1, said: expect.stringContaining(`does not accept this key or sign-in: No session. Sign in again with \`os login --url ${LEAVE} --force\``) });
  });
});

describe('the server a project keeps', () => {
  const server = (): string => join(project, '.objectstack', 'sync', 'server.json');
  const kept = (): unknown => JSON.parse(readFileSync(server(), 'utf8'));

  it('is that of the first sync, without the key; a run on another one does not move it', async () => {
    expect(await push('--url', LEAVE, '--token', 'a')).toMatchObject({ exit: 0, said: expect.stringContaining(`go to ${LEAVE}, unless --url names another server.`) });
    expect(kept()).toEqual({ url: LEAVE });
    doors = new Doors();
    expect(await push('--url', OTHER, '--token', 'b')).toMatchObject({ exit: 0, said: expect.stringContaining(`Without --url, this project still goes to ${LEAVE}.`) });
    expect(kept()).toEqual({ url: LEAVE });
    // Before what this machine remembers for every project.
    remembered(OTHER);
    sent.clear();
    expect(await push()).toMatchObject({ exit: 1, said: expect.stringContaining(`It is the server this project keeps, and it comes before ${OTHER}, which \`os environments use-runtime\` remembers.`) });
    signedIn(LEAVE);
    expect((await push()).said).toContain(`This project goes to ${LEAVE}, not to ${OTHER}, which`);
    remembered(LEAVE);
    expect((await push()).said).not.toContain('--url');
    expect([...sent]).toEqual([`${LEAVE} Bearer session`, `${LEAVE} Bearer runtime-key`]);
  });

  it('is not kept from a run that stopped', async () => {
    expect((await run(Push, '--url', LEAVE, '--token', 'a')).exit).toBe(1);
    expect(existsSync(server())).toBe(false);
  });

  it('of a project synced before servers were kept is the one of its next run that names none', async () => {
    remembered(LEAVE);
    await push();
    rmSync(server());
    doors = new Doors();
    expect(await push('--url', OTHER, '--token', 'b')).toMatchObject({ exit: 0, said: expect.not.stringContaining('From now on') });
    expect(existsSync(server())).toBe(false);
    // Records of both servers are there, and a run that stops adds none.
    put(folderWith({ 'objects/leave_type.object.ts': swap("label: 'Leave type'", "label: 'Kind'") }));
    doors.save('object/other', { name: 'other' });
    expect((await push()).exit).toBe(1);
    expect(existsSync(server())).toBe(false);
    put(folderWith());
    doors = new Doors();
    expect(await push()).toMatchObject({ exit: 0, said: expect.stringContaining(`go to ${LEAVE}`) });
  });
});

describe('the files are checked before a key is asked for', () => {
  const breakIt = (): void => put(folderWith({ 'objects/leave_type.object.ts': swap("  name: 'leave_type',", "  name: 'leave_type',\n  extend: 'x',") }));

  it('by `os push`', async () => {
    breakIt();
    const { exit, said } = await push();
    expect(exit).toBe(1);
    expect(said).toContain('packages/com.acme.leave/objects/leave_type.object.ts:');
    expect(said).not.toContain('No key');
  });

  it('by `os validate`, in a project that has no config, with no server', async () => {
    expect(await run(Validate)).toMatchObject({ exit: 0, said: expect.stringContaining(`packages/${ID} can be synced`) });
    expect(JSON.parse((await run(Validate, '--json')).said)).toMatchObject({ valid: true, syncablePackages: [ID], warnings: [] });
    breakIt();
    expect(await run(Validate)).toMatchObject({ exit: 1, said: expect.stringContaining(`One thing in packages/${ID} cannot be synced:`) });
    const answer = await run(Validate, '--json');
    expect(answer.exit).toBe(1);
    expect(JSON.parse(answer.said)).toMatchObject({ valid: false, errors: [{ package: ID, path: `packages/${ID}/objects/leave_type.object.ts`, line: expect.any(Number), message: expect.any(String) }] });
    expect(sent.size).toBe(0);
  });

  it('by `os validate`, with the types of `logic/`', async () => {
    linkSpec(project);
    put(folderWith({
      'index.ts': (text) => text.replace('import * as views', "import * as hooks from './hooks/index.js';\nimport * as views").replace('  views:', '  hooks: exportsOf(hooks),\n  views:'),
      'hooks/index.ts': "export { CheckDaysHook } from './check_days.hook.js';\n",
      'hooks/check_days.hook.ts': `import * as Data from '@objectstack/spec/data';
import { checkDays } from '../logic/rules.js';

export const CheckDaysHook: Data.Hook = { name: 'check_days', object: 'leave_request', events: ['beforeInsert'], handler: checkDays, capabilities: [] };
`,
      'logic/rules.ts': "export const limit: number = 'ten';\nexport function checkDays(): void { if (limit > 10) throw new Error('Too many.'); }\n",
    }));
    const { exit, said } = await run(Validate, '--json');
    expect(exit).toBe(1);
    expect(JSON.parse(said).errors).toEqual([{ package: ID, path: `packages/${ID}/logic/rules.ts`, line: 1, message: expect.stringContaining('TS2322') }]);
  });

  it('by `os validate`, beside a config that is valid', async () => {
    linkSpec(project);
    writeFileSync(join(project, 'objectstack.config.ts'), defineStackSource({ manifest: { id: 'com.acme.host', namespace: 'host', name: 'Host', version: '1.0.0', type: 'app' } }));
    expect(await run(Validate)).toMatchObject({ exit: 0, said: expect.stringMatching(new RegExp(`Validation passed[^]*packages/${ID} can be synced`)) });
    expect(JSON.parse((await run(Validate, '--json')).said)).toMatchObject({ valid: true, manifest: { id: 'com.acme.host' }, syncablePackages: [ID] });
    rmSync(join(project, 'packages'), { recursive: true });
    expect(JSON.parse((await run(Validate, '--json')).said)).not.toHaveProperty('syncablePackages');
  });

  it('by `os validate`, when the config imports the package', async () => {
    writeFileSync(join(project, 'objectstack.config.ts'), `import leave from './packages/${ID}/index.js';\nexport default leave;\n`);
    expect(await run(Validate)).toMatchObject({ exit: 1, said: expect.stringContaining(`The project loads this package as code.\n    objectstack.config.ts:1  It imports`) });
  });
});
