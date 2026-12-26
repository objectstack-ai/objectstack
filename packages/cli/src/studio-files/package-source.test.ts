// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a publish makes of a package's files: one file per item, only the text
 * that changes, and never a file whose text the change would lose.
 */

import { describe, expect, it } from 'vitest';
import type { PackageSourceItem } from '@objectstack/metadata-protocol';
import { definingFile, newPackageEntry, planPackageWrite } from './package-source.js';

const WHERE = 'packages/com.acme.leave';
const MANIFEST = { id: 'com.acme.leave', name: "Leave & 'more'", version: '0.1.0', type: 'app', namespace: 'leave', _packageId: 'x' };
const REQUEST = { name: 'leave_request', label: 'Leave Request', fields: { name: { type: 'text', label: 'Name' }, days: { type: 'number', label: 'Days' } } };
const view = (key: string, extra: Record<string, unknown> = {}) => ({
  name: `leave_request.${key}`, object: 'leave_request', viewKind: 'list', label: key,
  config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'leave_request' } }, ...extra,
});
const item = (type: string, name: string, body: unknown, served?: unknown): PackageSourceItem => ({ type, name, body, served, fromDraft: true });

type Files = Record<string, string>;
const plan = (files: Files, items: PackageSourceItem[], removed: Array<{ type: string; name: string }> = []): Record<string, string | null> =>
  Object.fromEntries(planPackageWrite(new Map(Object.entries(files)), { items, removed }, WHERE));
const after = (files: Files, items: PackageSourceItem[], removed: Array<{ type: string; name: string }> = []): Files => {
  const next: Files = { ...files };
  for (const [file, text] of Object.entries(plan(files, items, removed))) {
    if (text === null) delete next[file];
    else next[file] = text;
  }
  return next;
};
const EMPTY: Files = { 'index.ts': newPackageEntry(MANIFEST) };
const FULL = after(EMPTY, [
  item('object', 'leave_request', REQUEST),
  item('view', 'leave_request.all', view('all')),
  item('view', 'leave_request.mine', view('mine')),
  item('app', 'leave_app', { name: 'leave_app', label: 'Leave', navigation: [] }),
]);
const OBJECT_FILE = 'objects/leave_request.object.ts';

describe('a new package', () => {
  it('is an index.ts that holds its manifest as plain values', () => {
    expect(EMPTY['index.ts']).toBe(`import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: {
    id: 'com.acme.leave',
    name: 'Leave & \\'more\\'',
    version: '0.1.0',
    type: 'app',
    namespace: 'leave',
  },
});
`);
  });
});

describe('publishing', () => {
  it('writes one file per item and lists each in index.ts', () => {
    expect(Object.keys(FULL).sort()).toEqual([
      'apps/leave_app.app.ts', 'index.ts', OBJECT_FILE, 'views/leave_request.all.view.ts', 'views/leave_request.mine.view.ts',
    ]);
    expect(FULL['index.ts']).toMatchInlineSnapshot(`
      "import { defineStack } from '@objectstack/spec';
      import { leave_request } from './objects/leave_request.object.js';
      import { leave_request__all } from './views/leave_request.all.view.js';
      import { leave_request__mine } from './views/leave_request.mine.view.js';
      import { leave_app } from './apps/leave_app.app.js';

      export default defineStack({
        manifest: {
          id: 'com.acme.leave',
          name: 'Leave & \\'more\\'',
          version: '0.1.0',
          type: 'app',
          namespace: 'leave',
        },

        objects: [leave_request],
        views: [
          {
            object: 'leave_request',
            listViews: {
              all: leave_request__all,
              mine: leave_request__mine,
            },
          },
        ],
        apps: [leave_app],
      });
      "
    `);
  });

  it('declares an object with `ObjectSchema.create`, the one shape of an object file, and a view or an app as a typed literal', () => {
    expect(FULL[OBJECT_FILE]).toBe(`import { ObjectSchema } from '@objectstack/spec/data';

export const leave_request = ObjectSchema.create({
  name: 'leave_request',
  label: 'Leave Request',
  fields: {
    name: {
      type: 'text',
      label: 'Name',
    },
    days: {
      type: 'number',
      label: 'Days',
    },
  },
});
`);
    expect(FULL['apps/leave_app.app.ts']).toContain('export const leave_app: UI.App = {');
  });

  it('touches only the file of the item that changes, and only the change in it', () => {
    const served = { ...REQUEST, isSystem: false, _packageId: 'com.acme.leave', fields: { ...REQUEST.fields, created_at: { type: 'datetime', system: true } } };
    const writes = plan(FULL, [item('object', 'leave_request', { ...served, label: 'Leave' }, served)]);
    expect(writes).toEqual({ [OBJECT_FILE]: FULL[OBJECT_FILE]!.replace("label: 'Leave Request'", "label: 'Leave'") });
  });

  it('changes no file when the draft is what is served', () => {
    const served = { ...REQUEST, isSystem: false, enable: { search: true } };
    expect(plan(FULL, [
      item('object', 'leave_request', served, served),
      item('view', 'leave_request.all', view('all', { order: 0, isDefault: true }), view('all', { order: 0, isDefault: true })),
    ])).toEqual({});
  });

  it('keeps what the author wrote around the definition', () => {
    const files = { ...FULL, [OBJECT_FILE]: `// Asked for by payroll.\n${FULL[OBJECT_FILE]}\n// The end.\n` };
    const next = after(files, [item('object', 'leave_request', { ...REQUEST, label: 'Leave' }, REQUEST)]);
    expect(next[OBJECT_FILE]).toBe(files[OBJECT_FILE]!.replace("label: 'Leave Request'", "label: 'Leave'"));
  });

  it('writes a field moved in Studio in its new place', () => {
    const { name, days } = REQUEST.fields;
    const next = after(FULL, [item('object', 'leave_request', { ...REQUEST, fields: { days, name } }, REQUEST)]);
    expect(next[OBJECT_FILE]!.indexOf('days: {')).toBeLessThan(next[OBJECT_FILE]!.indexOf('name: {'));
  });

  it('removes a key the draft removes', () => {
    const { name } = REQUEST.fields;
    const next = after(FULL, [item('object', 'leave_request', { ...REQUEST, fields: { name } }, REQUEST)]);
    expect(next[OBJECT_FILE]).not.toContain('days');
  });

  it('says the default view and the order of the views in index.ts', () => {
    const [all, mine] = [view('all', { order: 0, isDefault: true }), view('mine', { order: 1 })];
    const next = after(FULL, [
      item('view', 'leave_request.mine', { ...mine, order: 0, isDefault: true }, mine),
      item('view', 'leave_request.all', { ...all, order: 1, isDefault: false }, all),
    ]);
    expect(next['index.ts']).toContain('list: leave_request__mine,\n      listViews: {\n        mine: leave_request__mine,\n        all: leave_request__all,\n      },');
    expect({ ...next, 'index.ts': '' }).toEqual({ ...FULL, 'index.ts': '' });
  });
});

describe('deleting', () => {
  it('removes the file and its line in index.ts', () => {
    const next = after(FULL, [], [{ type: 'view', name: 'leave_request.mine' }, { type: 'app', name: 'leave_app' }]);
    expect(Object.keys(next).sort()).toEqual(['index.ts', OBJECT_FILE, 'views/leave_request.all.view.ts']);
    expect(next['index.ts']).not.toMatch(/mine|leave_app/);
  });

  it('refuses a file that holds more than the definition', () => {
    const files = { ...FULL, [OBJECT_FILE]: `${FULL[OBJECT_FILE]}\nexport const LIMIT = 30;\n` };
    expect(() => plan(files, [], [{ type: 'object', name: 'leave_request' }]))
      .toThrow(`${WHERE}/${OBJECT_FILE} holds more than its plain definition`);
  });
});

describe('a file that holds more than plain values', () => {
  const change = item('object', 'leave_request', { ...REQUEST, label: 'Leave' }, REQUEST);
  const refusal = (files: Files, items = [change]): unknown => {
    try { plan(files, items); } catch (error) { return error; }
    return undefined;
  };

  it.each([
    ['a call', "label: ['Leave', 'Request'].join(' ')"],
    ['a function', 'label: (() => "Leave Request")()'],
    ['a spread', "...common, label: 'Leave Request'"],
    ['a comment inside it', "// from the contract\n  label: 'Leave Request'"],
  ])('is refused, naming the file: %s', (_name, text) => {
    const files = { ...FULL, [OBJECT_FILE]: FULL[OBJECT_FILE]!.replace("label: 'Leave Request'", text) };
    expect(refusal(files)).toMatchObject({ code: 'ITEM_LOCKED', status: 409, message: expect.stringContaining(`${WHERE}/${OBJECT_FILE}`) });
  });

  it.each([
    ['a plain literal', (text: string) => text.replace('ObjectSchema.create({', '{').replace('});', '};'), 'ObjectSchema.create( … )'],
    ['a function of the same name from elsewhere', (text: string) => text.replace("'@objectstack/spec/data'", "'./own.js'"), 'is not a plain value'],
  ])('is refused when an object is declared as %s', (_name, rewrite, said) => {
    const files = { ...FULL, [OBJECT_FILE]: rewrite(FULL[OBJECT_FILE]!) };
    expect(refusal(files)).toMatchObject({ code: 'ITEM_LOCKED', message: expect.stringContaining(said) });
    expect(plan(files, [item('object', 'leave_request', REQUEST, REQUEST)])).toEqual({});
  });

  it('is left alone by a publish that changes nothing in it', () => {
    const files = { ...FULL, [OBJECT_FILE]: FULL[OBJECT_FILE]!.replace("'Leave Request'", "['Leave', 'Request'].join(' ')") };
    expect(plan(files, [item('object', 'leave_request', REQUEST, REQUEST)])).toEqual({});
  });

  it('is refused when index.ts computes what the package holds', () => {
    const files = { ...FULL, 'index.ts': FULL['index.ts']!.replace('objects: [leave_request]', 'objects: Object.values(all)') };
    expect(refusal(files, [item('object', 'leave_type', { name: 'leave_type', fields: {} })]))
      .toMatchObject({ code: 'ITEM_LOCKED', message: expect.stringContaining('index.ts') });
  });

  it('is not replaced by a new item of the same file name', () => {
    expect(refusal({ ...EMPTY, [OBJECT_FILE]: 'export const mine = 1;\n' }, [item('object', 'leave_request', REQUEST)]))
      .toMatchObject({ code: 'ITEM_LOCKED', message: expect.stringContaining('exists already') });
  });
});

describe('a view that is not a list view of an object', () => {
  it.each([
    ['a form', view('edit', { viewKind: 'form' })],
    ['a view with a key a list view file has no place for', view('edit', { overrides: 'x' })],
  ])('is refused: %s', (_name, body) => {
    expect(() => plan(FULL, [item('view', 'leave_request.edit', body)])).toThrow('Cannot write view');
  });
});

describe('definingFile', () => {
  it('follows index.ts to the file an author chose', () => {
    const files = { 'index.ts': FULL['index.ts']!.replace('./objects/leave_request.object.js', './model.js'), 'model.ts': FULL[OBJECT_FILE]! };
    expect(definingFile(new Map(Object.entries(files)), { type: 'object', name: 'leave_request' })).toBe('model.ts');
  });
  it('is the file a new item will get', () => {
    expect(definingFile(new Map(Object.entries(EMPTY)), { type: 'app', name: 'leave_app' })).toBe('apps/leave_app.app.ts');
  });
});
