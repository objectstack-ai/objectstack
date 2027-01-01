// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] `os generate` into a syncable package: what it writes is what
 * `os push` accepts, for every type that has a scaffold and a place in such a
 * package, and a type added to both later is held to it here.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config } from '@oclif/core';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';
import { judgeSyncablePackages } from '../src/sync/session.js';
import { SYNCED_TYPES } from '../src/sync/synced-types.js';
import { ID, folderWith, swap } from '../src/sync/sync-46467.fixture.js';

const { default: Generate, GENERATOR_SCAFFOLD_TARGETS } = await import('../src/commands/generate.js');

const config = await Config.load({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..') });
const root = mkdtempSync(join(tmpdir(), 'os-generate-into-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let project: string;
let made = 0;

beforeEach(() => {
  project = join(root, String(made++));
  mkdirSync(project);
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  put(ID, folderWith());
});
afterEach(() => vi.restoreAllMocks());

function put(id: string, files: ReadonlyMap<string, string>): void {
  for (const [file, text] of files) {
    const at = join(project, 'packages', id, file);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
}

function hostConfig(): void {
  linkSpec(project);
  writeFileSync(join(project, 'objectstack.config.ts'), defineStackSource({ manifest: { id: 'com.acme.host', namespace: 'host', version: '1.0.0', type: 'app', name: 'Host' } }));
}

const read = (file: string): string => readFileSync(join(project, 'packages', ID, file), 'utf8');

/** Every file of the project's packages, to see that nothing was written. */
const tree = (): Record<string, string> => Object.fromEntries(readdirSync(join(project, 'packages'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), 'utf8')]));

class Exit extends Error {}

async function generate(...argv: string[]): Promise<{ exit: number; said: string }> {
  const said: string[] = [];
  let exit = 0;
  const spies = [
    ...(['log', 'warn', 'error'] as const).map((face) => vi.spyOn(console, face).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')))),
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { exit = code ?? 0; throw new Exit(); }) as typeof process.exit),
  ];
  try {
    await Generate.run(argv, config);
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return { exit, said: said.join('\n') };
}

async function refused(...argv: string[]): Promise<string> {
  const before = tree();
  const { exit, said } = await generate(...argv);
  expect(exit).toBe(1);
  expect(tree()).toEqual(before);
  return said;
}

const passes = async (): Promise<void> => {
  expect((await judgeSyncablePackages(project)).stops.map(({ stop }) => [stop.message, ...stop.details])).toEqual([]);
};

describe('a syncable package takes', () => {
  const types = GENERATOR_SCAFFOLD_TARGETS.filter(({ type }) => SYNCED_TYPES.some((row) => row.type === type));

  it.each(types.map((target) => [target.type, target] as const))('a new %s', async (type, target) => {
    // One app at most, so the fixture's goes first.
    if (type === 'app') {
      for (const file of ['apps', 'translations']) rmSync(join(project, 'packages', ID, file), { recursive: true });
      writeFileSync(join(project, 'packages', ID, 'index.ts'), folderWith({ 'index.ts': (t) => t.replace(/^.*(apps|translations).*\n/gm, '') }).get('index.ts')!);
    }
    const name = type === 'view' ? 'type' : 'extra';
    const { exit, said } = await generate(type, name, '--package', ID, ...(target.binds.object === 'flag' ? ['--object', 'request'] : []));
    expect(said).toContain('`os sync` sends it to the server.');
    expect(said).not.toContain('objectstack.config');
    expect(exit).toBe(0);

    const { folder, ending } = SYNCED_TYPES.find((row) => row.type === type)!;
    const object = { name: 'leave_request', label: 'Request', fields: ['name'] };
    const item = target.itemName(name, 'leave', { object } as never);
    expect(read(`${folder}/${item}${ending}`)).toContain(`'${item}'`);
    expect(read(`${folder}/index.ts`)).toContain(`from './${item}${ending.replace(/\.ts$/, '')}.js';`);
    expect(read('index.ts')).toContain(`import * as ${folder} from './${folder}/index.js';`);
    await passes();
  });

  it('a file of its own namespace beside a config of another one', async () => {
    hostConfig();
    expect((await generate('object', 'extra', '--package', ID)).said).toContain("leave_extra (manifest.namespace 'leave')");
    expect(read('objects/leave_extra.object.ts')).toContain("name: 'leave_extra'");
    // Without the flag the run is the config's, as ever.
    await generate('object', 'other');
    expect(readFileSync(join(project, 'src/objects/other.object.ts'), 'utf8')).toContain("name: 'host_other'");
    await passes();
    const { exit, said } = await generate('object', 'third', '--dir', `packages/${ID}/objects`);
    expect({ exit, said }).toEqual({ exit: 0, said: expect.stringContaining(`g object NAME --package ${ID}`) });
    expect(said).not.toContain('import');
  });

  it('a permission set that grants the object just generated, which is what the note says to do', async () => {
    const { said } = await generate('object', 'extra', '--package', ID);
    expect(said).toContain(`g permission NAME --object leave_extra --package ${ID}`);
    await generate('permission', 'staff', '--object', 'leave_extra', '--package', ID);
    expect(read('permissions/leave_staff.permission.ts')).toContain("'leave_extra': {");
    await passes();
    expect((await generate('object', 'other', '--package', ID)).said).toContain("the set that should grant it, 'leave_staff'");

    const file = join(project, 'packages', ID, 'permissions/leave_staff.permission.ts');
    writeFileSync(file, read('permissions/leave_staff.permission.ts').replace(/^( *)name: 'leave_staff',/m, "$&\n$1isDefault: true,"));
    expect((await generate('object', 'third', '--package', ID)).said).toContain("Every member holds set 'leave_staff' once an administrator accepts it in Setup");
  });

  it('a form with the flow that tells somebody about a submission, or neither', async () => {
    const { exit, said } = await generate('form', 'ask', '--object', 'request', '--notify', '--package', ID);
    expect(exit).toBe(0);
    expect(said).toContain("the flow 'leave_ask_notify' tells the organization's owners");
    expect(read('forms/leave_request.ask.form.ts')).toContain('export const AskForm: UI.Form = {');
    expect(read('flows/leave_ask_notify.flow.ts')).toContain('export const AskNotifyFlow: Automation.Flow = {');
    expect(read('flows/index.ts')).toBe("export { AskNotifyFlow } from './leave_ask_notify.flow.js';\n");
    await passes();
    // The flow is there already, so the second form is not written either.
    rmSync(join(project, 'packages', ID, 'forms'), { recursive: true });
    writeFileSync(join(project, 'packages', ID, 'index.ts'), read('index.ts').replace(/^.*forms.*\n/gm, ''));
    expect(await refused('form', 'ask', '--object', 'request', '--notify', '--package', ID)).toContain('flows/leave_ask_notify.flow.ts exists already');
    expect(existsSync(join(project, 'packages', ID, 'forms'))).toBe(false);
  });

  it('a file without a flag when the project is that one package', async () => {
    await generate('object', 'extra');
    expect(read('objects/leave_extra.object.ts')).toContain("name: 'leave_extra'");
    expect(existsSync(join(project, 'src'))).toBe(false);
    // What it cannot hold goes where it went before.
    expect((await generate('skill', 'extra')).exit).toBe(0);
    expect(existsSync(join(project, 'src/skills/extra.skill.ts'))).toBe(true);
  });

  it('no file, and says why, when the package it would go into does not pass', async () => {
    put(ID, folderWith({ 'objects/leave_type.object.ts': swap("name: 'leave_type'", "name: 'type'") }));
    const { exit, said } = await generate('object', 'extra');
    expect(exit).toBe(0);
    expect(said).toContain(`packages/${ID} does not pass the check of \`os push\`, so this object does not go into it`);
    expect(said).toContain('objects/leave_type.object.ts');
    expect(existsSync(join(project, 'src/objects/extra.object.ts'))).toBe(true);
  });

  it('no file of a preview, which shows the file as it would be', async () => {
    const before = tree();
    const { said } = await generate('dataset', 'extra', '--object', 'request', '--package', ID, '--dry-run');
    expect(said).toContain(': UI.Dataset = {');
    expect(said).not.toContain('defineDataset');
    expect((await generate('object', 'extra', '--dry-run')).said).toContain("name: 'leave_extra'");
    expect(tree()).toEqual(before);
  });
});

describe('a new syncable package', () => {
  const NEW = 'com.acme.help-desk';
  const fileOf = (file: string): string => readFileSync(join(project, 'packages', NEW, file), 'utf8');

  it('holds an object, its list view and an app that opens it, and is what `os push` takes', async () => {
    const { exit, said } = await generate('package', NEW, '--object', 'ticket');
    expect(exit).toBe(0);
    expect(said).toContain('`os sync` sends it to the server and brings back what people change there.');
    expect(said).toContain(`g permission NAME --object help_desk_ticket --package ${NEW}`);
    expect(readdirSync(join(project, 'packages', NEW), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort())
      .toEqual(['help_desk_app.app.ts', 'help_desk_ticket.object.ts', 'help_desk_ticket.view.ts', 'index.ts', 'index.ts', 'index.ts', 'index.ts']);
    expect(fileOf('index.ts')).toContain(`  manifest: {
    id: '${NEW}',
    namespace: 'help_desk',
    version: '1.0.0',
    type: 'app',
    name: 'Help Desk',
    syncable: true,
  },
  objects: exportsOf(objects),
  views: exportsOf(views),
  apps: exportsOf(apps),
`);
    expect(fileOf('apps/help_desk_app.app.ts')).toContain("objectName: 'help_desk_ticket',");
    expect(fileOf('views/help_desk_ticket.view.ts')).toContain("object: 'help_desk_ticket',");
    await passes();
    // The next scaffold goes into it.
    expect((await generate('permission', 'agent', '--object', 'ticket', '--package', NEW)).exit).toBe(0);
    await passes();
  });

  it('names its object `item` when no name is given, and a preview writes nothing', async () => {
    const before = tree();
    const { said } = await generate('package', NEW, '--dry-run');
    expect(said).toContain(`packages/${NEW}/objects/help_desk_item.object.ts`);
    expect(said).toContain("name: 'help_desk_item',");
    expect(tree()).toEqual(before);
  });

  it('is refused, with nothing written, when its id or its namespace is no good or is taken', async () => {
    expect(await refused('package')).toContain('a new package needs an id');
    expect(await refused('package', 'help_desk')).toContain("'help_desk' is not a package id");
    expect(await refused('package', 'com.acme.x')).toContain("no namespace can be made of 'com.acme.x'");
    expect(await refused('package', 'com.acme.system')).toContain("makes the namespace 'system', which no package may take");
    expect(await refused('package', 'com.acme.trigger')).toContain("Namespace 'trigger' spells a literal segment");
    expect(await refused('package', ID)).toContain(`packages/${ID} exists already`);
    expect(await refused('package', 'com.other.leave')).toContain(`the namespace 'leave' is taken by ${ID}`);
    hostConfig();
    expect(await refused('package', 'com.acme.host')).toContain("'com.acme.host' is the id of this project's own package");
    expect(await refused('package', 'com.other.host')).toContain("the namespace 'host' is taken by this project's own package");
  });

  it('is refused, with nothing written, when its object can have no such name, or with a flag it has no use for', async () => {
    expect(await refused('package', NEW, '--object', '2nd')).toContain('`2nd` is not a name for an object');
    expect(await refused('package', NEW, '--object', 'a__b')).toContain('`a__b` is not a name for an object');
    // The file imports `Field`, so it cannot export one.
    expect(await refused('package', NEW, '--object', 'field')).toContain('`field` cannot name the first object');
    for (const flag of [['--dir', 'src'], ['--output', 'x.ts'], ['--package', ID], ['--flow', 'f'], ['--notify']]) {
      expect(await refused('package', NEW, ...flag)).toContain(`takes no ${flag[0]}`);
    }
  });
});

describe('nothing is written when', () => {
  it('the package cannot hold the type', async () => {
    expect(await refused('skill', 'extra', '--package', ID)).toContain(`packages/${ID} is a syncable package, which cannot hold a skill`);
  });

  it('the package is not there, or a folder is named beside it', async () => {
    expect(await refused('object', 'extra', '--package', 'com.acme.other')).toContain(`this project has no syncable package 'com.acme.other'`);
    expect(await refused('object', 'extra', '--package', ID, '--dir', 'src/objects')).toContain('--package and --dir each name a place');
    expect(await refused('types', '--package', ID)).toContain('takes no --package');
  });

  it('the item is there already', async () => {
    // Without the flag too, when the project is that one package.
    expect(await refused('object', 'request')).toContain('objects/leave_request.object.ts exists already');
    expect(await refused('object', 'request', '--package', ID)).toContain('objects/leave_request.object.ts exists already');
    expect(await refused('view', 'request', '--package', ID)).toContain("already has a views container for 'leave_request'");
  });

  it('the package would not pass with it, or does not pass without it', async () => {
    // A package has one app at most.
    expect(await refused('app', 'desk', '--package', ID, '--object', 'request')).toContain('leave_desk_app.app.ts');
    put(ID, folderWith({ 'objects/leave_type.object.ts': swap("name: 'leave_type'", "name: 'type'") }));
    expect(await refused('object', 'extra', '--package', ID)).toContain('objects/leave_type.object.ts');
  });
});

describe('`os generate types`', () => {
  const typesFile = (): string => readFileSync(join(project, 'src/types/objectstack.d.ts'), 'utf8');

  it('types the objects of the syncable packages in a project that has no config (#47635)', async () => {
    const { exit, said } = await generate('types');
    expect({ exit, said }).toEqual({ exit: 0, said: expect.stringMatching(new RegExp(`Packages: ${ID}\\n`)) });
    expect(typesFile()).toContain('export interface LeaveRequestRecord {');
    expect(typesFile()).toContain('export interface LeaveTypeRecord {');
  });

  it('beside a config, types those of the packages too', async () => {
    hostConfig();
    expect(await generate('types')).toMatchObject({ exit: 0, said: expect.stringMatching(/Config: .*objectstack\.config\.ts/) });
    expect(typesFile()).toContain('export interface LeaveRequestRecord {');
  });

  it('needs the config it is told, and a config where there is no syncable package', async () => {
    expect((await generate('types', 'other.config.ts')).exit).toBe(1);
    rmSync(join(project, 'packages'), { recursive: true });
    expect(await generate('types')).toMatchObject({ exit: 1, said: expect.stringContaining('No objectstack.config') });
    expect(existsSync(join(project, 'src'))).toBe(false);
  });
});
