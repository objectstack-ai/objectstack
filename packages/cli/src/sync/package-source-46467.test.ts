// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D1, D2, D3] The one check of the sync commands: what a syncable
 * package's folder may hold, each refusal at the file and line that wrote it,
 * and the files read as data, never run.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPackageSource, configImportOfPackage, readFolder, readPackageSource, type FolderFiles } from './package-source.js';
import { FILES, ID, folderWith, reader, swap } from './sync-46467.fixture.js';

const check = async (files: FolderFiles, id = ID): Promise<string[]> =>
  (await checkPackageSource(readPackageSource(reader, id, files))).map(({ file, line, message }) => `${file}:${line ?? '-'} ${message}`);

const root = mkdtempSync(join(tmpdir(), 'os-sync-source-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('reads the values as they are written, with no default a schema adds, and runs nothing', async () => {
  const files = folderWith({
    'objects/leave_type.object.ts': swap("Field.text({ label: 'Name', required: true })", "Field.select(['Paid', 'Unpaid'], { label: `Kind`, required: true })"),
  });
  expect(await check(files)).toEqual([]);
  expect(readPackageSource(reader, ID, files).docs.get('object/leave_type')!.value).toEqual({
    name: 'leave_type', label: 'Leave type', sharingModel: 'public_read_write',
    fields: { name: { type: 'select', label: 'Kind', required: true, options: [{ label: 'Paid', value: 'paid' }, { label: 'Unpaid', value: 'unpaid' }] } },
  });
});

it('the lists of `index.ts` may be written with `Object.values`, and a folder with no definition is fine', async () => {
  expect(await check(folderWith({
    'index.ts': (t) => t.replace(/const exportsOf.*\n\n/, '').replaceAll('exportsOf(', 'Object.values('),
    'translations/index.ts': 'export {};\n', 'translations/zh-Hans.translation.ts': null,
  }))).toEqual([]);
});

describe('one refusal each, at its line', () => {
  const object = 'objects/leave_type.object.ts';
  it.each<[string, Parameters<typeof folderWith>[0], string]>([
    ['a constant', { [object]: swap("label: 'Leave type'", 'label: LABEL') }, `${object}:5 Only data can be synced`],
    ['a spread', { [object]: swap('fields: {', 'fields: { ...shared,') }, `${object}:7 Only data can be synced`],
    ['text put together', { [object]: swap("'Leave type'", "'Leave ' + 'type'") }, `${object}:5 Only data can be synced`],
    ['a second statement', { [object]: (t) => `${t}\nexport const Other = 1;\n` }, `${object}:12 A file holds one definition`],
    ['a relative import', { [object]: (t) => `import { x } from '../shared.js';\n${t}` }, `${object}:1 A definition file imports from \`@objectstack/spec\` only`],
    ['a plain literal for an object', { [object]: swap('ObjectSchema.create({', '({') }, `${object}:3 Write the definition as`],
    ['`defineView`', { 'views/leave_request.view.ts': (t) => t.replace(': UI.View = {', ' = UI.defineView({').replace(/\};\n$/, '});\n') }, 'views/leave_request.view.ts:3 Write the definition as'],
    ['an unknown field helper', { [object]: swap('Field.text(', 'Field.txt(') }, `${object}:8 \`Field.txt\` does not exist`],
    ['a key twice', { [object]: swap("label: 'Leave type',", "label: 'Leave type',\n  label: 'Again',") }, `${object}:6 The key \`label\` is written twice`],
    ['a file name that is not the name', { [object]: swap("name: 'leave_type'", "name: 'leave_kind'") }, `${object}:4 Its name is 'leave_kind'`],
    ['an unknown key', { [object]: swap('label: \'Name\'', "lable: 'Name'") }, `${object}:8 \`fields.name\`: Unrecognized key(s)`],
    ['a file that is not exported', { 'objects/index.ts': "export { LeaveRequest } from './leave_request.object.js';\n" }, `${object}:3 \`objects/index.ts\` does not export it`],
    ['an export of no file', { [object]: null, 'objects/leave_request.object.ts': swap("    leave_type: Field.lookup('leave_type', { label: 'Type' }),\n", '') }, 'objects/index.ts:- It exports `LeaveType`'],
    ['another type', { 'flows/leave.flow.ts': 'export {};\n' }, 'flows/leave.flow.ts:- This file cannot be synced'],
    ['another collection', { 'index.ts': swap('  apps: exportsOf(apps),', '  apps: exportsOf(apps),\n  flows: [],') }, 'index.ts:21 `flows` cannot be synced'],
    ['a folder left out', { 'index.ts': swap('  apps: exportsOf(apps),\n', '') }, 'index.ts:- It does not hand `apps`'],
    ['no key', { 'index.ts': swap('    syncable: true,\n', '') }, 'index.ts:10 Only a package that declares `syncable: true`'],
    ['`installModes`', { 'index.ts': swap('syncable: true,', "syncable: true,\n    installModes: ['unmanaged'],") }, 'index.ts:17 A syncable package is synced, never installed'],
    ['the id of another folder', { 'index.ts': swap("id: 'com.acme.leave'", "id: 'com.acme.other'") }, "index.ts:11 The manifest's `id` is 'com.acme.other'"],
    ['a menu entry to another package', { 'apps/leave_app.app.ts': swap("objectName: 'leave_request'", "objectName: 'account'") }, "apps/leave_app.app.ts:7 The menu entry opens 'account' of another package"],
    ['a list of another package\'s object', { 'views/leave_request.view.ts': swap("object: 'leave_request' }", "object: 'account' }") }, "views/leave_request.view.ts:9 The list shows 'account'"],
    ['two languages in one file', { 'translations/zh-Hans.translation.ts': swap("  'zh-Hans': {", "  fr: {},\n  'zh-Hans': {") }, 'translations/zh-Hans.translation.ts:3 The file holds one language'],
    ['a second app', { 'apps/leave_two.app.ts': FILES['apps/leave_app.app.ts']!.replaceAll('leave_app', 'leave_two').replace('LeaveApp', 'LeaveTwo'), 'apps/index.ts': (t) => `${t}export { LeaveTwo } from './leave_two.app.js';\n` }, 'apps/leave_app.app.ts:3 An \'app\' package must define at most one app'],
    ['text that does not parse', { [object]: swap('fields: {', 'fields: {{') }, `${object}:7 It does not parse`],
    ['conflict marks', { [object]: swap("  label: 'Leave type',", "<<<<<<< these files\n  label: 'Leave type',\n=======\n  label: 'Kind',\n>>>>>>> the server") }, `${object}:5 A conflict of an earlier pull is not resolved yet`],
  ])('%s', async (_what, changes, refusal) => {
    const found = await check(folderWith(changes));
    expect(found.map((line) => line.slice(0, refusal.length))).toContain(refusal);
  });

  it('a menu entry to another package that says so is taken', async () => {
    expect(await check(folderWith({ 'apps/leave_app.app.ts': swap("objectName: 'leave_request'", "objectName: 'account', requiresObject: 'account'") }))).toEqual([]);
  });
});

it('finds the file of the project config that imports the folder, and an editor\'s leftovers are no part of it', () => {
  const files: Record<string, string> = {
    'objectstack.config.ts': "import { x } from './src/index.js';\nexport default x;\n",
    'src/index.ts': `import type { A } from 'a';\nimport pkg from '../packages/${ID}/index.js';\nexport const x = pkg;\n`,
    [`packages/${ID}/index.ts`]: 'x', [`packages/${ID}/.DS_Store`]: 'x', [`packages/${ID}/objects/index.ts`]: 'y',
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  expect(configImportOfPackage(reader, root, join(root, 'packages', ID))).toMatchObject({ file: join(root, 'src/index.ts'), line: 2 });
  expect(configImportOfPackage(reader, root, join(root, 'packages', 'com.acme.other'))).toBeUndefined();
  expect([...readFolder(join(root, 'packages', ID))!.keys()].sort()).toEqual(['index.ts', 'objects/index.ts']);
  expect(readFolder(join(root, 'packages', 'com.acme.other'))).toBeNull();
});
