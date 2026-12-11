// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os skills install | update | status` against a stubbed registry and a
 * stubbed target environment — no network.
 *
 * The commands run for real, in an empty temporary directory with no
 * `package.json`. Two seams are replaced: `skillsRegistry.fetchTarball` is the
 * npm registry (it answers tarballs this file builds, or "not published"), and
 * `fetch` is the target environment's published restriction profile, read by
 * the same reader `os validate --target` uses.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Config } from '@oclif/core';

/**
 * A disk failure on demand, for the interrupted-write pins at the end of this
 * file: `node:fs` passes straight through, except the one `writeFileSync` /
 * `renameSync` call `fault.when` matches, which throws `ENOSPC` once and
 * disarms. Unarmed — every other test — nothing differs. With `fault.kill`
 * set, the matched call instead stands for a hard kill: it and every later
 * write, rename or removal fail until the test clears `fault.dead`, so no undo runs.
 */
const fault = vi.hoisted(() => ({ when: null as null | ((op: string, args: unknown[]) => boolean), fired: 0, kill: false, dead: false, next: null as null | ((op: string, args: unknown[]) => boolean) }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const inject = <F extends (...args: any[]) => any>(op: string, fn: F): F => ((...args: Parameters<F>) => {
    if (fault.dead) throw Object.assign(new Error(`killed: ${op} after the process died`), { code: 'EKILLED' });
    if (fault.when?.(op, args)) {
      fault.when = fault.next;
      fault.next = null;
      fault.fired += 1;
      if (fault.kill) fault.dead = true;
      throw Object.assign(new Error(`ENOSPC: no space left on device, ${op} '${String(args[op === 'renameSync' ? 1 : 0])}'`), { code: 'ENOSPC' });
    }
    return fn(...args);
  }) as F;
  const writeFileSync = inject('writeFileSync', actual.writeFileSync);
  const renameSync = inject('renameSync', actual.renameSync);
  // Only `fault.dead` reaches a removal: a killed process removes nothing either.
  const rmSync = inject('rmSync', actual.rmSync);
  return { ...actual, default: { ...actual, writeFileSync, renameSync, rmSync }, writeFileSync, renameSync, rmSync };
});

const { default: SkillsInstall } = await import('../src/commands/skills/install.js');
const { default: SkillsUpdate } = await import('../src/commands/skills/update.js');
const { default: SkillsStatus } = await import('../src/commands/skills/status.js');
const { skillsRegistry, catalogFromTarball, resolveSkillsVersion, npmPackInvocation } = await import('../src/utils/skills-catalog.js');
const { SKILLS_MANIFEST_FILE, SKILLS_STAGING_PREFIX, applySkillsWrite, readSkillsManifest } = await import('../src/utils/skills-install-state.js');

const PKG = dirname(dirname(fileURLToPath(import.meta.url)));
// The oclif config is loaded once, here: a clocked test window measures the commands, never this load.
const CONFIG = await Config.load(PKG);
const CLI_VERSION = (JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { version: string }).version;
const SERVER = 'https://acme.example.test';
const PROFILE_URL = `${SERVER}/api/v1/discovery/restriction-profile`;

// ─── a tarball, as `npm pack` writes one ─────────────────────────────

type TarMember = { path: string; data?: string; type?: string };

function tarHeader(path: string, size: number, type: string): Buffer {
  const header = Buffer.alloc(512);
  let name = path;
  let prefix = '';
  if (Buffer.byteLength(path) > 100) {
    const cut = path.lastIndexOf('/', 155);
    prefix = path.slice(0, cut);
    name = path.slice(cut + 1);
  }
  header.write(name, 0, 100, 'utf8');
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write(type, 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  header.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}

function tarGz(members: TarMember[]): Buffer {
  const blocks: Buffer[] = [];
  for (const member of members) {
    const data = Buffer.from(member.data ?? '', 'utf8');
    blocks.push(tarHeader(member.path, data.length, member.type ?? '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

/** A catalog: skill name → path → content. */
type Catalog = Record<string, Record<string, string>>;

function skillsTarball(version: string, catalog: Catalog, extra: TarMember[] = []): Buffer {
  return tarGz([
    { path: 'package/package.json', data: JSON.stringify({ name: '@objectstack/skills', version }) },
    { path: 'package/README.md', data: 'readme' },
    { path: 'package/dist/skills/README.md', data: 'catalog readme, not a skill' },
    ...Object.entries(catalog).flatMap(([skill, files]) =>
      Object.entries(files).map(([path, data]) => ({ path: `package/dist/skills/${skill}/${path}`, data }))),
    ...extra,
  ]);
}

const V1 = '18.5.0';
const V2 = '18.6.0';
const CATALOG_V1: Catalog = {
  'objectstack-data': { 'SKILL.md': 'data v1', 'rules/naming.md': 'snake_case v1' },
  'objectstack-query': { 'SKILL.md': 'query v1' },
  'objectstack-legacy': { 'SKILL.md': 'legacy v1' },
};
const CATALOG_V2: Catalog = {
  'objectstack-data': { 'SKILL.md': 'data v2', 'rules/naming.md': 'snake_case v2' },
  'objectstack-query': { 'SKILL.md': 'query v2' },
  'objectstack-ask': { 'SKILL.md': 'ask v2' },
};

/** The registry: these versions are published, every other one is not. */
function stubRegistry(published: Record<string, Catalog>): string[] {
  const asked: string[] = [];
  vi.spyOn(skillsRegistry, 'fetchTarball').mockImplementation(async (version: string) => {
    asked.push(version);
    const catalog = published[version];
    if (!catalog) {
      return { ok: false, notFound: true, reason: `npm pack @objectstack/skills@${version}: No matching version found for @objectstack/skills@${version}.` };
    }
    return { ok: true, tarball: skillsTarball(version, catalog) };
  });
  return asked;
}

/** The target environment: its published restriction profile names this skills version. */
const server = { skills: V1 };
function stubServer(): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    asked.push(url);
    if (url !== PROFILE_URL) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    const data = {
      allowCode: false,
      allowSandboxedJs: true,
      allowScheduledAutomation: false,
      allowedFlowNodeTypes: ['start', 'end'],
      versions: { spec: server.skills, skills: server.skills },
    };
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  return asked;
}

describe('os skills', () => {
  let work = '';
  const prevCwd = process.cwd();
  let output: string[] = [];

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'os-skills-34773-'));
    process.chdir(work);
    server.skills = V1;
    output = [];
    const record = (...args: unknown[]) => { output.push(args.map(String).join(' ').replace(/\u001b\[[0-9;]*m/g, '')); };
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
  });

  afterEach(() => {
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rmSync(work, { recursive: true, force: true });
  });

  async function run(command: { run(argv: string[], opts?: Config): Promise<unknown> }, argv: string[]): Promise<number> {
    try {
      await command.run(argv, CONFIG);
      return 0;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  const skillsDir = () => join(work, '.claude', 'skills');
  const read = (...parts: string[]) => readFileSync(join(skillsDir(), ...parts), 'utf8');
  const manifest = () => JSON.parse(read(SKILLS_MANIFEST_FILE));
  const json = () => JSON.parse(output.join('\n'));
  const text = () => output.join('\n');

  it('Done when: in an empty directory, installs the catalog a running server runs, and status reports a mismatch after the server is upgraded', async () => {
    stubRegistry({ [V1]: CATALOG_V1, [V2]: CATALOG_V2 });
    stubServer();
    expect(existsSync(join(work, 'package.json'))).toBe(false);

    expect(await run(SkillsInstall, ['--target', SERVER])).toBe(0);
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v1');
    expect(manifest().version).toBe(V1);
    expect(text()).toContain(`Version   ${V1}, from the target's restriction profile (${PROFILE_URL})`);

    output = [];
    expect(await run(SkillsStatus, ['--target', SERVER, '--check'])).toBe(0);

    server.skills = V2;
    output = [];
    expect(await run(SkillsStatus, ['--target', SERVER, '--check', '--json'])).toBe(1);
    expect(json()).toMatchObject({ installedVersion: V1, expectedVersion: V2, expectedSource: 'target', versionMatches: false, mismatch: true });
    expect(existsSync(join(work, 'package.json'))).toBe(false);
  });

  it('install into an empty directory: the catalog\'s skills land, the README beside them does not, and the record names the version and every file', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1, '--json'])).toBe(0);
    expect(read('objectstack-data', 'rules', 'naming.md')).toBe('snake_case v1');
    expect(read('objectstack-query', 'SKILL.md')).toBe('query v1');
    expect(existsSync(join(skillsDir(), 'README.md'))).toBe(false);
    const record = manifest();
    expect(record.package).toBe('@objectstack/skills');
    expect(record.version).toBe(V1);
    expect(Object.keys(record.skills).sort()).toEqual(['objectstack-data', 'objectstack-legacy', 'objectstack-query']);
    expect(Object.keys(record.skills['objectstack-data']).sort()).toEqual(['SKILL.md', 'rules/naming.md']);
    expect(json()).toMatchObject({ ok: true, command: 'install', version: V1, versionSource: 'flag', added: ['objectstack-data', 'objectstack-legacy', 'objectstack-query'] });
  });

  it('--dir installs into another directory', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1, '--dir', 'agents/skills'])).toBe(0);
    expect(readFileSync(join(work, 'agents', 'skills', 'objectstack-query', 'SKILL.md'), 'utf8')).toBe('query v1');
    expect(existsSync(skillsDir())).toBe(false);
  });

  it('version order: --version, then the target, then this CLI\'s own version, and the output says which', async () => {
    stubServer();
    expect(await resolveSkillsVersion({ version: V2, cliVersion: CLI_VERSION })).toMatchObject({ version: V2, source: 'flag' });
    expect(await resolveSkillsVersion({ target: SERVER, cliVersion: CLI_VERSION })).toMatchObject({ version: V1, source: 'target' });
    expect(await resolveSkillsVersion({ cliVersion: CLI_VERSION })).toMatchObject({ version: CLI_VERSION, source: 'cli' });

    const asked = stubRegistry({ [CLI_VERSION]: CATALOG_V1 });
    expect(await run(SkillsInstall, [])).toBe(0);
    expect(asked).toEqual([CLI_VERSION]);
    expect(text()).toContain(`from this CLI's own version (@objectstack/cli ${CLI_VERSION})`);
  });

  it('a target profile file is read the way `os validate --target` reads it', async () => {
    const file = join(work, 'profile.json');
    writeFileSync(file, JSON.stringify({ allowCode: true, allowSandboxedJs: true, allowScheduledAutomation: true, allowedFlowNodeTypes: [], versions: { spec: V2, skills: V2 } }));
    expect(await resolveSkillsVersion({ target: 'profile.json', cliVersion: CLI_VERSION, cwd: work })).toMatchObject({ version: V2, source: 'target' });
  });

  it('--version and --target together are refused', async () => {
    const asked = stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1, '--target', SERVER])).not.toBe(0);
    expect(asked).toEqual([]);
  });

  it('a version the registry does not have is refused, naming it, and nothing is written', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', '99.0.0'])).toBe(1);
    expect(text()).toContain('@objectstack/skills 99.0.0 is not published on the npm registry this environment uses');
    expect(existsSync(skillsDir())).toBe(false);
  });

  it('a version that is not exact is refused before the registry is asked', async () => {
    const asked = stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', '^18.5.0'])).toBe(1);
    expect(text()).toContain('is not an exact version');
    expect(asked).toEqual([]);
  });

  it('install over a recorded catalog is refused, naming update', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    output = [];
    expect(await run(SkillsInstall, ['--version', V1])).toBe(1);
    expect(text()).toContain('Run `os skills update`');
  });

  it('install refuses a same-named directory it did not install, and --force adopts it', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    mkdirSync(join(skillsDir(), 'objectstack-data'), { recursive: true });
    writeFileSync(join(skillsDir(), 'objectstack-data', 'SKILL.md'), 'an earlier sync');
    expect(await run(SkillsInstall, ['--version', V1])).toBe(1);
    expect(text()).toContain('objectstack-data');
    expect(read('objectstack-data', 'SKILL.md')).toBe('an earlier sync');
    expect(existsSync(join(skillsDir(), SKILLS_MANIFEST_FILE))).toBe(false);

    output = [];
    expect(await run(SkillsInstall, ['--version', V1, '--force', '--json'])).toBe(0);
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v1');
    expect(json().adopted).toEqual(['objectstack-data']);
  });

  it('update replaces the catalog\'s skills, removes the ones the new version dropped, and leaves the user\'s own skill untouched', async () => {
    stubRegistry({ [V1]: CATALOG_V1, [V2]: CATALOG_V2 });
    mkdirSync(join(skillsDir(), 'my-own'), { recursive: true });
    writeFileSync(join(skillsDir(), 'my-own', 'SKILL.md'), 'mine');
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);

    output = [];
    expect(await run(SkillsUpdate, ['--version', V2, '--json'])).toBe(0);
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v2');
    expect(read('objectstack-ask', 'SKILL.md')).toBe('ask v2');
    expect(existsSync(join(skillsDir(), 'objectstack-legacy'))).toBe(false);
    expect(read('my-own', 'SKILL.md')).toBe('mine');
    expect(manifest().version).toBe(V2);
    expect(Object.keys(manifest().skills)).not.toContain('my-own');
    expect(json()).toMatchObject({
      previousVersion: V1, version: V2, added: ['objectstack-ask'], replaced: ['objectstack-data', 'objectstack-query'],
      removed: ['objectstack-legacy'], untouched: ['my-own'],
    });
  });

  it('update never touches a directory it did not install: a new catalog skill that collides with one is refused', async () => {
    stubRegistry({ [V1]: CATALOG_V1, [V2]: CATALOG_V2 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    mkdirSync(join(skillsDir(), 'objectstack-ask'), { recursive: true });
    writeFileSync(join(skillsDir(), 'objectstack-ask', 'SKILL.md'), 'mine, same name');
    output = [];
    expect(await run(SkillsUpdate, ['--version', V2, '--force'])).toBe(1);
    expect(text()).toContain('never touches a skill it did not install');
    expect(read('objectstack-ask', 'SKILL.md')).toBe('mine, same name');
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v1');
  });

  it('update refuses to discard a local change to a catalog skill unless --force', async () => {
    stubRegistry({ [V1]: CATALOG_V1, [V2]: CATALOG_V2 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    writeFileSync(join(skillsDir(), 'objectstack-data', 'SKILL.md'), 'edited');
    output = [];
    expect(await run(SkillsUpdate, ['--version', V2])).toBe(1);
    expect(text()).toContain('objectstack-data: changed SKILL.md');
    expect(read('objectstack-data', 'SKILL.md')).toBe('edited');
    expect(await run(SkillsUpdate, ['--version', V2, '--force'])).toBe(0);
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v2');
  });

  it('update with no recorded catalog is refused, naming install', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsUpdate, ['--version', V1])).toBe(1);
    expect(text()).toContain('Run `os skills install` first');
  });

  it('status: a match exits 0 with and without --check', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    output = [];
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(0);
    expect(json()).toMatchObject({ installedVersion: V1, expectedVersion: V1, versionMatches: true, missing: [], modified: [], extra: [], mismatch: false });
  });

  it('status: a version mismatch exits 0 by default and 1 with --check', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    output = [];
    expect(await run(SkillsStatus, ['--version', V2])).toBe(0);
    expect(text()).toContain(`The catalog is ${V1}, not ${V2}`);
    expect(await run(SkillsStatus, ['--version', V2, '--check'])).toBe(1);
  });

  it('status: missing, modified and extra skills; only missing and modified are a mismatch', async () => {
    stubRegistry({ [V1]: CATALOG_V1 });
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    mkdirSync(join(skillsDir(), 'my-own'));
    writeFileSync(join(skillsDir(), 'my-own', 'SKILL.md'), 'mine');
    output = [];
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(0);
    expect(json()).toMatchObject({ extra: ['my-own'], mismatch: false });

    rmSync(join(skillsDir(), 'objectstack-legacy'), { recursive: true });
    writeFileSync(join(skillsDir(), 'objectstack-data', 'SKILL.md'), 'edited');
    rmSync(join(skillsDir(), 'objectstack-data', 'rules', 'naming.md'));
    writeFileSync(join(skillsDir(), 'objectstack-query', 'notes.md'), 'added');
    output = [];
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(1);
    expect(json()).toMatchObject({
      versionMatches: true,
      missing: ['objectstack-legacy'],
      modified: [
        { skill: 'objectstack-data', changed: ['SKILL.md'], removed: ['rules/naming.md'], added: [] },
        { skill: 'objectstack-query', changed: [], removed: [], added: ['notes.md'] },
      ],
      extra: ['my-own'],
      mismatch: true,
    });
  });

  it('status with nothing installed is a mismatch under --check', async () => {
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(1);
    expect(json()).toMatchObject({ installedVersion: null, mismatch: true });
  });
});

describe('the catalog in a tarball', () => {
  it('keeps only dist/skills/<name>/** of the skills that carry a SKILL.md, including a long path', () => {
    const long = `references/${'d'.repeat(60)}/${'e'.repeat(40)}.md`;
    const catalog = catalogFromTarball(skillsTarball(V1, { a: { 'SKILL.md': 'a', [long]: 'deep' } }, [
      { path: 'package/dist/skills/not-a-skill/notes.md', data: 'no SKILL.md' },
    ]), V1);
    expect([...catalog.skills.keys()]).toEqual(['a']);
    expect(catalog.skills.get('a')!.get(long)!.toString()).toBe('deep');
  });

  it('refuses a tarball that is another version', () => {
    expect(() => catalogFromTarball(skillsTarball(V2, CATALOG_V2), V1)).toThrow(/declares @objectstack\/skills@18\.6\.0, not @objectstack\/skills@18\.5\.0/);
  });

  it('refuses a link and a path that leaves its tree', () => {
    expect(() => catalogFromTarball(skillsTarball(V1, CATALOG_V1, [{ path: 'package/dist/skills/a/link', type: '2' }]), V1)).toThrow(/regular files only/);
    expect(() => catalogFromTarball(skillsTarball(V1, CATALOG_V1, [{ path: 'package/dist/skills/a/../../x', data: 'x' }]), V1)).toThrow(/leaves its own tree/);
  });

  it('refuses a Windows separator or a drive letter in a path segment', () => {
    expect(() => catalogFromTarball(skillsTarball(V1, CATALOG_V1, [{ path: 'package/dist/skills/a/..\\..\\x', data: 'x' }]), V1)).toThrow(/leaves its own tree/);
    expect(() => catalogFromTarball(skillsTarball(V1, CATALOG_V1, [{ path: 'package/dist/skills/a/C:x', data: 'x' }]), V1)).toThrow(/leaves its own tree/);
  });

  it('refuses a catalog with no skill', () => {
    expect(() => catalogFromTarball(skillsTarball(V1, {}), V1)).toThrow(/holds no skill/);
  });
});

describe('writing stays under the skills directory', () => {
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'os-skills-34773-root-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('refuses a catalog file whose target resolves outside the skills directory, and writes nothing there', () => {
    const dir = join(root, 'skills');
    const catalog = { version: V1, skills: new Map([['a', new Map([['SKILL.md', Buffer.from('a')], ['../../escaped.md', Buffer.from('x')]])]]) };
    expect(() => applySkillsWrite(dir, catalog, { added: ['a'], replaced: [], dropped: [], conflicts: [] })).toThrow(/outside/);
    expect(existsSync(join(root, 'escaped.md'))).toBe(false);
  });

  it('refuses a record naming a skill or a file with a Windows separator or a drive letter', () => {
    const write = (skills: Record<string, Record<string, string>>) => {
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, SKILLS_MANIFEST_FILE), JSON.stringify({ package: '@objectstack/skills', version: V1, skills }));
    };
    write({ 'C:x': { 'SKILL.md': 'h' } });
    expect(() => readSkillsManifest(root)).toThrow(/cannot read/);
    write({ a: { '..\\..\\x': 'h' } });
    expect(() => readSkillsManifest(root)).toThrow(/cannot read/);
  });
});

describe('the npm pack invocation', () => {
  const DEST = 'C:\\Users\\Ada Lovelace\\AppData\\Local\\Temp\\os-skills-pack-x';

  it('on Windows runs through a shell and quotes the destination, so a path with a space stays one argument', () => {
    const { command, args, options } = npmPackInvocation('@objectstack/skills@18.5.0', DEST, 'C:\\work', 'win32');
    expect(command).toBe('npm');
    expect(options.shell).toBe(true);
    expect(args).toEqual(['pack', '@objectstack/skills@18.5.0', '--pack-destination', `"${DEST}"`, '--json']);
  });

  it('elsewhere runs without a shell and passes the destination as it is', () => {
    const { args, options } = npmPackInvocation('@objectstack/skills@18.5.0', '/tmp/a b/os-skills-pack-x', '/work', 'linux');
    expect(options.shell).toBe(false);
    expect(args).toEqual(['pack', '@objectstack/skills@18.5.0', '--pack-destination', '/tmp/a b/os-skills-pack-x', '--json']);
  });
});

describe('a malformed record is refused whole', () => {
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'os-skills-34773-record-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it.each([
    ['an empty skill name', { '': { 'SKILL.md': 'h' }, a: { 'SKILL.md': 'h' } }],
    ['a `..` skill name', { '..': { 'SKILL.md': 'h' }, a: { 'SKILL.md': 'h' } }],
    ['a backslash in a skill name', { 'a\\b': { 'SKILL.md': 'h' }, a: { 'SKILL.md': 'h' } }],
  ])('%s', (_label, skills) => {
    writeFileSync(join(root, SKILLS_MANIFEST_FILE), JSON.stringify({ package: '@objectstack/skills', version: V1, skills }));
    expect(() => readSkillsManifest(root)).toThrow(/cannot read/);
  });
});

describe('an interrupted write leaves the installed catalog usable', () => {
  let work = '';
  const prevCwd = process.cwd();
  let output: string[] = [];

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'os-skills-35079-'));
    process.chdir(work);
    output = [];
    fault.when = null;
    fault.next = null;
    fault.fired = 0;
    fault.kill = false;
    fault.dead = false;
    const record = (...args: unknown[]) => { output.push(args.map(String).join(' ').replace(/\u001b\[[0-9;]*m/g, '')); };
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
    stubRegistry({ [V1]: CATALOG_V1, [V2]: CATALOG_V2 });
  });

  afterEach(() => {
    fault.when = null;
    fault.kill = false;
    fault.dead = false;
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rmSync(work, { recursive: true, force: true });
  });

  async function run(command: { run(argv: string[], opts?: Config): Promise<unknown> }, argv: string[]): Promise<number> {
    try {
      await command.run(argv, CONFIG);
      return 0;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  const skillsDir = () => join(work, '.claude', 'skills');
  const read = (...parts: string[]) => readFileSync(join(skillsDir(), ...parts), 'utf8');
  const hidden = () => readdirSync(skillsDir()).filter((name) => name.startsWith('.')).sort();

  /** V1 as installed: every file, the record, a clean `status --check`, and nothing hidden left beside the record. */
  async function expectV1Intact() {
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v1');
    expect(read('objectstack-data', 'rules', 'naming.md')).toBe('snake_case v1');
    expect(read('objectstack-query', 'SKILL.md')).toBe('query v1');
    expect(read('objectstack-legacy', 'SKILL.md')).toBe('legacy v1');
    expect(existsSync(join(skillsDir(), 'objectstack-ask'))).toBe(false);
    expect(JSON.parse(read(SKILLS_MANIFEST_FILE)).version).toBe(V1);
    output = [];
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(0);
    expect(JSON.parse(output.join('\n'))).toMatchObject({ installedVersion: V1, missing: [], modified: [], extra: [], mismatch: false });
    expect(hidden()).toEqual([SKILLS_MANIFEST_FILE]);
  }

  /** A plain `update` — no `--force` — then lands V2. */
  async function expectPlainUpdateRecovers() {
    output = [];
    expect(await run(SkillsUpdate, ['--version', V2])).toBe(0);
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v2');
    expect(read('objectstack-ask', 'SKILL.md')).toBe('ask v2');
    expect(existsSync(join(skillsDir(), 'objectstack-legacy'))).toBe(false);
    expect(JSON.parse(read(SKILLS_MANIFEST_FILE)).version).toBe(V2);
    expect(hidden()).toEqual([SKILLS_MANIFEST_FILE]);
  }

  it.each([
    ['a file of the second skill is written', (op: string, args: unknown[]) =>
      op === 'writeFileSync' && String(args[0]).endsWith(join('objectstack-query', 'SKILL.md'))],
    ['the second skill is moved into place', (op: string, args: unknown[]) =>
      op === 'renameSync' && String(args[1]) === join(skillsDir(), 'objectstack-query')],
    ['the record is written, after every skill is in place', (op: string, args: unknown[]) =>
      String(op === 'renameSync' ? args[1] : args[0]) === join(skillsDir(), SKILLS_MANIFEST_FILE)],
  ])('the disk fails as %s: the old skills and the record stay as they were, and a plain update recovers', async (_label, when) => {
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    fault.when = when;
    output = [];
    expect(await run(SkillsUpdate, ['--version', V2])).toBe(1);
    expect(fault.fired).toBe(1);
    expect(output.join('\n')).toContain('ENOSPC');
    await expectV1Intact();
    await expectPlainUpdateRecovers();
  });

  it.each([
    ['after the first skill is swapped, before the second', (op: string, args: unknown[]) =>
      op === 'renameSync' && String(args[1]) === join(skillsDir(), 'objectstack-query')],
    ['after every skill is swapped, before the record', (op: string, args: unknown[]) =>
      op === 'renameSync' && String(args[1]) === join(skillsDir(), SKILLS_MANIFEST_FILE)],
  ])('a hard kill during the swap (%s): the next plain update ends with every skill and the record at one version, without --force', async (_label, when) => {
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    fault.when = when;
    fault.kill = true;
    output = [];
    // The kill: the swap stops mid-way and no undo runs (every later rename fails).
    await run(SkillsUpdate, ['--version', V2]).catch(() => 1);
    expect(fault.fired).toBe(1);
    fault.dead = false;
    // What the kill left: a mix of versions, and the old copies only inside the hidden staging directory.
    expect(read('objectstack-data', 'SKILL.md')).toBe('data v2');
    expect(hidden().some((name) => name.startsWith(SKILLS_STAGING_PREFIX))).toBe(true);
    // The next write undoes the interrupted swap before it plans, then lands V2 whole.
    await expectPlainUpdateRecovers();
    expect(read('objectstack-query', 'SKILL.md')).toBe('query v2');
  });

  it('a survived failure whose undo is stuck, the copy moved back as the error says, then a plain update lands the new version whole', async () => {
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    // The swap fails moving the second skill into place; the undo of the dropped skill's move aside fails too.
    fault.when = (op, args) => op === 'renameSync' && String(args[1]) === join(skillsDir(), 'objectstack-query');
    fault.next = (op, args) => op === 'renameSync' && String(args[1]) === join(skillsDir(), 'objectstack-legacy');
    output = [];
    expect(await run(SkillsUpdate, ['--version', V2])).toBe(1);
    expect(fault.fired).toBe(2);
    expect(output.join('\n')).toContain('move them back');
    // The user does what the error says.
    const staging = hidden().find((name) => name.startsWith(SKILLS_STAGING_PREFIX))!;
    renameSync(join(skillsDir(), staging, 'old', 'objectstack-legacy'), join(skillsDir(), 'objectstack-legacy'));
    // The in-process undo already ran: the next write does not replay it, and lands V2 whole.
    await expectPlainUpdateRecovers();
  });

  it('a hard kill during the swap, then status: the next write restores the moved-aside copies rather than deleting them', async () => {
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    fault.when = (op, args) => op === 'renameSync' && String(args[1]) === join(skillsDir(), 'objectstack-query');
    fault.kill = true;
    await run(SkillsUpdate, ['--version', V2]).catch(() => 1);
    fault.dead = false;
    // Recovery alone (an install refused because a catalog is recorded still recovers first) puts V1 back whole.
    output = [];
    expect(await run(SkillsInstall, ['--version', V1])).toBe(1);
    await expectV1Intact();
  });

  it('a staging directory a killed run left behind is not read as a skill, and the next write removes it', async () => {
    expect(await run(SkillsInstall, ['--version', V1])).toBe(0);
    const leftover = join(skillsDir(), `${SKILLS_STAGING_PREFIX}killed`);
    mkdirSync(join(leftover, 'new', 'objectstack-ask'), { recursive: true });
    writeFileSync(join(leftover, 'new', 'objectstack-ask', 'SKILL.md'), 'half-written');
    output = [];
    expect(await run(SkillsStatus, ['--version', V1, '--check', '--json'])).toBe(0);
    expect(JSON.parse(output.join('\n'))).toMatchObject({ missing: [], modified: [], extra: [], mismatch: false });
    await expectPlainUpdateRecovers();
    expect(existsSync(leftover)).toBe(false);
  });
});
