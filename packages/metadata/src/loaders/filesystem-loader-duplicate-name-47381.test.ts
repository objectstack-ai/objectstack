// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47381: two metadata files whose bodies carry one `name` are refused, naming
 * both files, instead of one of them winning by the speed of the disk.
 *
 * Before: `loadMany()`, `loadManyKeyed()` and `list()` answered one file in
 * 272 of 300 reads and the other in 28, and a start through the plugin picked
 * them 96 to 4. A start over two files with one STEM, refused by the loader
 * already, came up with no item of the type at all.
 */

import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
// The plugin imports this inside a function: its first load is paid here, not in a case.
import '@objectstack/metadata-fs';
import { NodeMetadataManager } from '../node-metadata-manager.js';
import { MetadataPlugin } from '../plugin.js';
import { FilesystemLoader } from './filesystem-loader.js';
import { AMBIGUOUS_METADATA_STEM_CODE, isAmbiguousMetadataStemError } from './ambiguous-metadata-stem.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

const put = async (root: string, rel: string, body: unknown): Promise<void> => {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), typeof body === 'string' ? body : JSON.stringify(body), 'utf-8');
};
async function tree(files: Record<string, unknown>): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dup-name-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) await put(root, rel, body);
  return root;
}
const managerOf = (root: string): NodeMetadataManager =>
  new NodeMetadataManager({ rootDir: root, watch: false, formats: ['typescript', 'json', 'yaml'] } as never);
const loaderOf = (manager: NodeMetadataManager): FilesystemLoader =>
  [...(manager as unknown as { loaders: Map<string, FilesystemLoader> }).loaders.values()][0]!;
const caught = async (run: Promise<unknown>): Promise<any> => run.then(() => null, (e: unknown) => e);
const labels = (items: unknown[]): string[] => items.map((item) => (item as { label: string }).label).sort();

const SALES = 'object/sales/one.object.json';
const CRM = 'object/crm/two.object.json';
const PAIR = { [SALES]: { name: 'account', label: 'sales' }, [CRM]: { name: 'account', label: 'crm' } };

function expectRefusal(error: any, root: string, files: string[], name = 'account'): void {
  expect(isAmbiguousMetadataStemError(error)).toBe(true);
  expect(error.code).toBe(AMBIGUOUS_METADATA_STEM_CODE);
  expect(error.status).toBe(500);
  expect(error.stem).toBe(name);
  const paths = files.map((rel) => path.join(root, rel)).sort();
  expect(error.paths).toEqual(paths);
  for (const file of paths) expect(error.message).toContain(file);
}

describe('#47381 two files that carry one name are refused', () => {
  it('300 reads give the one refusal, naming both files', async () => {
    const root = await tree(PAIR);
    const errors = await Promise.all(Array.from({ length: 300 }, () => caught(managerOf(root).loadMany('object'))));
    expect(new Set(errors.map((error) => error?.message)).size).toBe(1);
    expectRefusal(errors[0], root, [SALES, CRM]);
  }, 30_000);

  it.each(['loadMany', 'loadManyKeyed', 'list', 'listDiagnosed'] as const)('the manager\'s %s() lets it through', async (read) => {
    const root = await tree(PAIR);
    expectRefusal(await caught((managerOf(root)[read] as (type: string) => Promise<unknown>)('object')), root, [SALES, CRM]);
  });

  it('loadManyKeyed() of a type stored per package lets it through', async () => {
    const root = await tree({ 'flow/a/x.json': { name: 'f' }, 'flow/b/y.json': { name: 'f' } });
    expectRefusal(await caught(managerOf(root).loadManyKeyed('flow')), root, ['flow/a/x.json', 'flow/b/y.json'], 'f');
  });

  it('flat files of two stems, two formats, and a limit are refused too', async () => {
    const root = await tree({ 'object/a.json': { name: 'account' }, 'object/b.yaml': 'name: account\n' });
    expectRefusal(await caught(managerOf(root).loadMany('object', { limit: 1 })), root, ['object/a.json', 'object/b.yaml']);
  });

  it('two packages do not part a name that is global for its type', async () => {
    const root = await tree({
      'object/a/x.json': { name: 'account', _packageId: 'com.a' },
      'object/b/y.json': { name: 'account', _packageId: 'com.b' },
    });
    expectRefusal(await caught(managerOf(root).loadMany('object')), root, ['object/a/x.json', 'object/b/y.json']);
  });
});

describe('#47381 what another rule lets repeat is still accepted', () => {
  const CASES: Array<[string, string, Record<string, unknown>, string[]]> = [
    ['one action name on two objects', 'action', {
      'action/a/x.json': { name: 'approve', objectName: 'lead', label: '1' },
      'action/b/y.json': { name: 'approve', objectName: 'case', label: '2' },
    }, ['1', '2']],
    ['one email template in two locales', 'email_template', {
      'email_template/a/x.json': { name: 'welcome', locale: 'en-US', label: '1' },
      'email_template/b/y.json': { name: 'welcome', locale: 'zh-CN', label: '2' },
    }, ['1', '2']],
    ['one flow name in two packages', 'flow', {
      'flow/a/x.json': { name: 'f', _packageId: 'com.a', label: '1' },
      'flow/b/y.json': { name: 'f', _packageId: 'com.b', label: '2' },
    }, ['1', '2']],
    ['a package\'s flow and its package-less customization', 'flow', {
      'flow/a/x.json': { name: 'f', _packageId: 'com.a', label: '1' },
      'flow/b/y.json': { name: 'f', label: '2' },
    }, ['1', '2']],
    ['one field name on two objects', 'field', {
      'field/a/x.json': { name: 'amount', object: 'lead', label: '1' },
      'field/b/y.json': { name: 'amount', object: 'case', label: '2' },
    }, ['1', '2']],
    ['two bodies that declare two locales', 'translation', {
      'translation/a/x.json': { name: 'crm', locale: 'en', label: '1' },
      'translation/b/y.json': { name: 'crm', locale: 'zh-CN', label: '2' },
    }, ['1', '2']],
    ['two view containers of one name for two objects', 'view', {
      'view/a/x.json': { name: 'main', object: 'lead', label: '1', listViews: { all: { type: 'grid' } } },
      'view/b/y.json': { name: 'main', object: 'case', label: '2', listViews: { all: { type: 'grid' } } },
    }, ['1', '2']],
    ['files without a name', 'view', {
      'view/a/x.json': { object: 'lead', label: '1' },
      'view/b/y.json': { object: 'lead', label: '2' },
    }, ['1', '2']],
  ];

  it.each(CASES)('%s', async (_title, type, files, expected) => {
    const manager = managerOf(await tree(files));
    expect(labels(await loaderOf(manager).loadMany(type))).toEqual(expected);
    // And the manager's own reads answer, the same way each time.
    const once = labels(await manager.loadMany(type));
    for (let i = 0; i < 20; i++) expect(labels(await manager.loadMany(type))).toEqual(once);
    await expect(manager.loadManyKeyed(type)).resolves.toBeDefined();
    await expect(manager.list(type)).resolves.toBeDefined();
  });

  it('a file that holds an array claims no name', async () => {
    const manager = managerOf(await tree({
      'object/a/x.json': [{ name: 'account' }, { name: 'account' }],
      'object/b/y.json': { name: 'account', label: 'b' },
    }));
    expect(await manager.list('object')).toEqual([{ name: 'account', label: 'b' }]);
  });

  it('one file matched by two patterns, or reached through a link, is one file', async () => {
    const root = await tree({ 'object/a/x.object.json': { name: 'account', label: 'a' } });
    await fs.symlink(path.join(root, 'object/a/x.object.json'), path.join(root, 'object/linked.object.json'));
    const items = await managerOf(root).loadMany('object', { patterns: ['**/*', '**/*.object.json'] });
    expect(items).toEqual([{ name: 'account', label: 'a' }]);
  });

  it('the `.bak` copy a save leaves beside a file is not a second file', async () => {
    const root = await tree({ 'object/account.json': { name: 'account', label: 'before' } });
    const loader = loaderOf(managerOf(root));
    await loader.save('object', 'account', { name: 'account', label: 'after' }, { format: 'json', backup: true });
    expect(await managerOf(root).loadMany('object')).toEqual([{ name: 'account', label: 'after' }]);
  });
});

describe('one action or field name on two objects: every plural read answers both', () => {
  const OWNED = [
    ['action', 'objectName', 'approve'],
    ['field', 'object', 'amount'],
  ] as const;
  const file = (type: string, owner: string, name: string, object: string): Record<string, unknown> => ({
    [`${type}/${object}/${object}_${name}.json`]: { name, [owner]: object, label: object },
  });
  const pair = (type: string, owner: string, name: string) => ({ ...file(type, owner, name, 'lead'), ...file(type, owner, name, 'case') });
  const secondLoader = (root: string): FilesystemLoader => {
    const loader = loaderOf(managerOf(root));
    Object.assign(loader.contract, { name: 'second' });
    return loader;
  };

  it.each(OWNED)('%s: loadMany, loadManyKeyed and list', async (type, owner, name) => {
    const manager = managerOf(await tree(pair(type, owner, name)));
    expect(labels(await manager.loadMany(type))).toEqual(['case', 'lead']);
    const keyed = await manager.loadManyKeyed(type);
    expect(labels(keyed.map(({ data }) => data))).toEqual(['case', 'lead']);
    expect(keyed.map((entry) => entry.name)).toEqual([name, name]);
    expect(labels(await manager.list(type))).toEqual(['case', 'lead']);
  });

  it.each(OWNED)('%s: after a start has registered what it read', async (type, owner, name) => {
    // A start reads the type's own file patterns, so the names carry its suffix (JSON is YAML too).
    const root = await tree(Object.fromEntries(Object.entries(pair(type, owner, name))
      .map(([rel, body]) => [rel.replace(/\.json$/, `.${type}.yml`), body])));
    const plugin = new MetadataPlugin({ rootDir: root, watch: false, filesystemLoader: true } as never) as any;
    await plugin.start({
      logger: { debug() {}, info() {}, warn() {}, error() {} }, registerService() {}, getService() { throw new Error('none'); },
      getServices: () => new Map(), hook() {}, trigger: async () => {},
    });
    const manager = plugin.manager as NodeMetadataManager;
    expect((manager as any).registry.get(type)?.size ?? 0).toBeGreaterThan(0);
    expect(labels(await manager.list(type))).toEqual(['case', 'lead']);
    const { items } = await manager.listPackageBindings(type);
    expect(items.map((item) => item.name)).toEqual([name, name]);
  });

  it.each(OWNED)('%s: a true duplicate across two loaders still answers once, the first loader\'s', async (type, owner, name) => {
    const manager = managerOf(await tree(pair(type, owner, name)));
    manager.registerLoader(secondLoader(await tree({
      [`${type}/b/lead.json`]: { name, [owner]: 'lead', label: 'second lead' },
      [`${type}/b/task.json`]: { name, [owner]: 'task', label: 'task' },
    })));
    const expected = ['case', 'lead', 'task'];
    expect(labels(await manager.loadMany(type))).toEqual(expected);
    expect(labels((await manager.loadManyKeyed(type)).map(({ data }) => data))).toEqual(expected);
    expect(labels(await manager.list(type))).toEqual(expected);
  });
});

describe('#47381 a file moved while the server runs', () => {
  it('is not refused for the moment both places hold it', async () => {
    const root = await tree({ [SALES]: PAIR[SALES] });
    const manager = managerOf(root);
    await put(root, CRM, PAIR[CRM]);
    const read = manager.loadMany('object');
    setTimeout(() => void fs.rm(path.join(root, SALES)), 50);
    expect(await read).toEqual([PAIR[CRM]]);
  });

  it('is refused while both stay, and the next read after one is gone answers', async () => {
    const root = await tree(PAIR);
    const manager = managerOf(root);
    expectRefusal(await caught(manager.list('object')), root, [SALES, CRM]);
    await fs.rm(path.join(root, SALES));
    expect(await manager.list('object')).toEqual([PAIR[CRM]]);
    expect(await manager.loadMany('object')).toEqual([PAIR[CRM]]);
  });
});

describe('#47381 the start stops and names both files', () => {
  const start = async (root: string): Promise<{ error: any; objects: number }> => {
    const plugin = new MetadataPlugin({ rootDir: root, watch: false, filesystemLoader: true } as never) as any;
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const error = await caught(plugin.start({
      logger, registerService() {}, getService() { throw new Error('none'); }, getServices: () => new Map(), hook() {}, trigger: async () => {},
    }));
    return { error, objects: plugin.manager.registry.get('object')?.size ?? 0 };
  };

  it('for two files that carry one name', async () => {
    const root = await tree({ ...PAIR, 'object/ok.object.json': { name: 'ok' } });
    expectRefusal((await start(root)).error, root, [SALES, CRM]);
  });

  it('for two files of one stem, which started with no object at all before', async () => {
    const files = ['object/twin.object.json', 'object/twin.object.yml'];
    const root = await tree({ [files[0]!]: { name: 'twin' }, [files[1]!]: 'name: twin\n', 'object/ok.object.json': { name: 'ok' } });
    expectRefusal((await start(root)).error, root, files, 'twin.object');
  });

  it('CONTROL: one file per name starts and holds them all', async () => {
    const { error, objects } = await start(await tree({ [SALES]: PAIR[SALES], 'object/ok.object.json': { name: 'ok' } }));
    expect(error).toBeNull();
    expect(objects).toBe(2);
  });
});
