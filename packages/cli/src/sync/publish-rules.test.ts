// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a server's publish refuses of a syncable package, said by the files
 * alone: each mistake at its file and line, and nothing about a package that a
 * server publishes.
 */
import { describe, expect, it } from 'vitest';
// The judges load these in their bodies: loaded here, no case pays for them.
import '@objectstack/objectql/core';
import { tmpdir } from 'node:os';
import { checkPackageSource, readPackageSource } from './package-source.js';
import { publishRefusals } from './publish-rules.js';
import { FILES, ID, folderWith, reader, swap } from './sync-46467.fixture.js';

const more: Record<string, [stem: string, exportName: string, body: string]> = {
  hooks: ['check_days', 'CheckDays', `import { Hook } from '@objectstack/spec/data';

export const CheckDays: Hook = {
  name: 'check_days',
  label: 'Check the days',
  object: 'leave_request',
  events: ['beforeInsert'],
  body: {
    language: 'js',
    source: 'if (ctx.input.days < 0) throw new Error("no");',
    capabilities: [],
  },
};
`],
  actions: ['approve', 'Approve', `import * as UI from '@objectstack/spec/ui';

export const Approve: UI.Action = {
  name: 'approve',
  label: 'Approve',
  objectName: 'leave_request',
  type: 'script',
  locations: ['record_page'],
  body: {
    language: 'js',
    source: 'return { ok: true };',
    capabilities: [],
  },
};
`],
  forms: ['leave_request.ask', 'AskForm', `import * as UI from '@objectstack/spec/ui';

export const AskForm: UI.Form = {
  name: 'leave_request.ask',
  object: 'leave_request',
  label: 'Ask',
  sections: [{ fields: [{ field: 'name' }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/ask' },
};
`],
  datasets: ['numbers', 'Numbers', `import * as UI from '@objectstack/spec/ui';

export const Numbers: UI.Dataset = {
  name: 'numbers',
  label: 'Numbers',
  object: 'leave_request',
  dimensions: [{ name: 'status', label: 'Status', field: 'status' }],
  measures: [{ name: 'days', label: 'Days', aggregate: 'sum', field: 'days' }],
};
`],
  reports: ['by_status', 'ByStatus', `import * as UI from '@objectstack/spec/ui';

export const ByStatus: UI.Report = {
  name: 'by_status',
  label: 'By status',
  type: 'summary',
  dataset: 'numbers',
  rows: ['status'],
  values: ['days'],
};
`],
  pages: ['home', 'Home', `import * as UI from '@objectstack/spec/ui';

export const Home: UI.Page = {
  name: 'home',
  label: 'Home',
  type: 'home',
  kind: 'html',
  source: '<flex><text content="Hello" /></flex>',
};
`],
};
const suffix = (folder: string): string => folder.slice(0, -1);
const at = (folder: string): string => `${folder}/${more[folder]![0]}.${suffix(folder)}.ts`;

const whole = Object.fromEntries(Object.entries(more).flatMap(([folder, [stem, name, body]]) => [
  [`${folder}/index.ts`, `export { ${name} } from './${stem}.${suffix(folder)}.js';\n`], [at(folder), body],
]));
const index = Object.keys(more).reduce((text, folder) => text
  .replace('\nconst exportsOf', `import * as ${folder} from './${folder}/index.js';\n\nconst exportsOf`)
  .replace('  translations:', `  ${folder}: exportsOf(${folder}),\n  translations:`), FILES['index.ts']!);

/** The findings of the package with one of its files changed. */
async function judged(changes: Record<string, (text: string) => string> = {}): Promise<Array<{ file: string; line?: number; message: string }>> {
  const files = folderWith({ ...whole, 'index.ts': index });
  for (const [file, change] of Object.entries(changes)) files.set(file, change(files.get(file)!));
  const source = readPackageSource(reader, ID, files);
  // What is asked here has passed the check of the shape.
  expect(await checkPackageSource(source)).toEqual([]);
  const found = await publishRefusals(source, tmpdir());
  for (const { file, line, message } of found) expect(message, `${file}:${line}`).toMatch(/[.!?`]$/);
  return found;
}
const lineOf = (file: string, change: (text: string) => string, mark: string): number => {
  const lines = change((whole as Record<string, string>)[file] ?? FILES[file]!).split('\n');
  const line = lines.findIndex((text) => text.includes(mark)) + 1;
  expect(line).toBeGreaterThan(0);
  return line;
};

const REQUEST = 'objects/leave_request.object.ts';
const VIEW = 'views/leave_request.view.ts';

describe('what a publish refuses, asked of the files', () => {
  it('finds nothing in a package that a server publishes', async () => {
    expect(await judged()).toEqual([]);
  });

  it.each<[what: string, file: string, change: (text: string) => string, mark: string, says: string]>([
    ['a lookup to an object of nobody', REQUEST, swap("Field.lookup('leave_type'", "Field.lookup('leave_kind'"), 'leave_kind', '"leave_kind"'],
    ['an object without a sharing model', REQUEST, swap("  sharingModel: 'public_read_write',\n", ''), 'ObjectSchema.create', 'sharingModel'],
    ['a list column of no field', VIEW, swap("{ field: 'days' }", "{ field: 'hours' }"), "'hours'", '"hours"'],
    ['a hook whose script does not compile', at('hooks'), swap('throw new Error(', 'throw new Error(('), 'throw new Error((', 'does not compile'],
    ['an action whose script does not compile', at('actions'), swap('return {', 'return {{'), 'return {{', 'does not compile'],
    ['a measure over no field', at('datasets'), swap("aggregate: 'sum', field: 'days'", "aggregate: 'sum', field: 'hours'"), "'hours'", '"hours"'],
    ['a report row that its dataset lacks', at('reports'), swap("rows: ['status']", "rows: ['kind']"), "'kind'", '"kind"'],
    ['a page whose code does not close', at('pages'), swap('</flex>', ''), 'source:', '<flex>'],
  ])('%s, at its line and once', async (_what, file, change, mark, says) => {
    expect(await judged({ [file]: change })).toEqual([
      { file, line: lineOf(file, change, mark), message: expect.stringContaining(says) },
    ]);
  });

  it('takes an object of the platform, and one of a package that the manifest declares', async () => {
    expect(await judged({ [REQUEST]: swap("Field.lookup('leave_type'", "Field.lookup('sys_user'") })).toEqual([]);
    const other = { [REQUEST]: swap("Field.lookup('leave_type'", "Field.lookup('crm_account'") };
    expect(await judged(other)).toEqual([expect.objectContaining({ file: REQUEST, message: expect.stringContaining('name that package in the `dependencies`') })]);
    expect(await judged({ ...other, 'index.ts': swap('    syncable: true,', "    syncable: true,\n    dependencies: { 'com.acme.crm': '^1.0.0' },") })).toEqual([]);
  });

  it('finds a form that opens the public address of another one', async () => {
    const second = (text: string): string => text.replace('AskForm', 'AgainForm').replace('leave_request.ask', 'leave_request.again');
    const files = folderWith({ ...whole, 'index.ts': index });
    const file = at('forms');
    files.set('forms/leave_request.again.form.ts', second(files.get(file)!))
      .set('forms/index.ts', `${files.get('forms/index.ts')!}export { AgainForm } from './leave_request.again.form.js';\n`);
    const source = readPackageSource(reader, ID, files);
    expect(await checkPackageSource(source)).toEqual([]);
    const line = lineOf(file, second, 'publicLink');
    expect(await publishRefusals(source, tmpdir())).toEqual(['leave_request.ask', 'leave_request.again'].map((name) => (
      { file: `forms/${name}.form.ts`, line, message: expect.stringContaining(`the form "${name}" opens /forms/ask, which the form`) })));
  });
});
