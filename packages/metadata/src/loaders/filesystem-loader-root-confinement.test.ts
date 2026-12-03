// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A metadata file read or written by name stays inside the loader's root,
 * under the directory of a known metadata type.
 *
 * Inputs come from labelled tables; the CONTROLS hold the legitimate shapes
 * beside them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '@objectstack/metadata-fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { MetadataFormat } from '@objectstack/spec/system';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { FilesystemLoader } from './filesystem-loader.js';
import { NodeMetadataManager } from '../node-metadata-manager.js';
import { MetadataPlugin } from '../plugin.js';
import { JSONSerializer } from '../serializers/json-serializer.js';
import { YAMLSerializer } from '../serializers/yaml-serializer.js';
import { TypeScriptSerializer } from '../serializers/typescript-serializer.js';
import type { MetadataSerializer } from '../serializers/serializer-interface.js';

const MARKER = 'not-an-item-marker';

let base: string;
let root: string;

function serializers(): Map<MetadataFormat, MetadataSerializer> {
  return new Map<MetadataFormat, MetadataSerializer>([
    ['json', new JSONSerializer()],
    ['yaml', new YAMLSerializer()],
    ['typescript', new TypeScriptSerializer('typescript')],
    ['javascript', new TypeScriptSerializer('javascript')],
  ]);
}

function manager(): NodeMetadataManager {
  const m = new NodeMetadataManager({ rootDir: root, formats: ['json', 'yaml', 'typescript'], watch: false });
  m.setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY);
  return m;
}

async function put(rel: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(base, rel)), { recursive: true });
  await fs.writeFile(path.join(base, rel), content);
}

const marked = JSON.stringify({ name: MARKER });

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'os-fs-loader-root-'));
  root = path.join(base, 'app');
  await put('app/view/flat_view.json', JSON.stringify({ name: 'flat_view' }));
  await put('app/view/crm/nested_view.json', JSON.stringify({ name: 'nested_view' }));
  await put('beside.json', marked);
  await put('beside_yaml.yaml', `name: ${MARKER}\n`);
  await put('beside_ts.ts', `export default ${marked};\n`);
  await put('beside_dir/inner.json', marked);
  await put('app/at_root.json', marked);
  await put('app/view/.dotted.json', marked);
  await put('app/view/....json', marked);
  await put('app/view/node_modules/pkg.json', marked);
  await put('app/other_dir/item.json', marked);
  await put('app/other_dir/deep/item.yaml', `name: ${MARKER}\n`);
  await put('app/.dot_dir/a/b.json', marked);
  await put('app/node_modules/pkg/package.json', marked);
  await put('app/fields/f1.json', marked);
  await put('app/seeds/s1.json', marked);
  await fs.symlink(path.join(base, 'beside.json'), path.join(root, 'view', 'link_a.json'));
  await fs.symlink(path.join(base, 'beside_dir'), path.join(root, 'view', 'link_b'));
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

/** [label, name] read under type `view`. */
const NAMES: ReadonlyArray<readonly [string, string]> = [
  ['name 1', '../../beside'],
  ['name 2', '../../beside_yaml'],
  ['name 3', '../../beside_ts'],
  ['name 4', '../at_root'],
  ['name 5', 'crm/../../at_root'],
  ['name 6', './../../beside'],
  ['name 7', '.dotted'],
  ['name 8', '...'],
  ['name 9', 'node_modules/pkg'],
  ['name 10', 'link_a'],
  ['name 11', 'link_b/inner'],
];

/** [label, type] read by the loader alone. */
const TYPES: ReadonlyArray<readonly [string, string]> = [
  ['type 1', '..'],
  ['type 2', '../..'],
  ['type 3', '.'],
  ['type 4', 'view/..'],
  ['type 5', ''],
  ['type 6', '{..,view}'],
  ['type 7', '..{,}'],
  ['type 8', '[.][.]'],
  ['type 9', '.{.,}'],
];

/** [label, type, name] read through a manager that has a type registry. */
const MANAGER_READS: ReadonlyArray<readonly [string, string, string]> = [
  ['pair 1', 'other_dir', 'item'],
  ['pair 2', 'other_dir', 'deep/item'],
  ['pair 3', '.dot_dir', 'a/b'],
  ['pair 4', 'node_modules', 'pkg/package'],
  ['pair 5', 'fields', 'f1'],
  ['pair 6', 'seeds', 's1'],
];

describe('a metadata file read stays inside the loader root', () => {
  it('CONTROL: a flat name and a compound name under the type directory still load', async () => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load('view', 'flat_view')).data).toEqual({ name: 'flat_view' });
    expect((await loader.load('view', 'crm/nested_view')).data).toEqual({ name: 'nested_view' });
    expect(await loader.exists('view', 'crm/nested_view')).toBe(true);
    expect(await loader.stat('view', 'flat_view')).not.toBeNull();
  });

  it.each(NAMES)('%s is a miss', async (_label, name) => {
    const loader = new FilesystemLoader(root, serializers());

    const result = await loader.load('view', name);
    expect(result.data).toBeNull();
    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(await loader.exists('view', name)).toBe(false);
    expect(await loader.stat('view', name)).toBeNull();
  });

  it.each(TYPES)('%s reads nothing', async (_label, type) => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load(type, 'beside')).data).toBeNull();
    expect((await loader.load(type, 'at_root')).data).toBeNull();
    expect(await loader.list(type)).toEqual([]);
    expect(JSON.stringify(await loader.loadMany(type))).not.toContain(MARKER);
    expect(JSON.stringify(await loader.loadManyKeyed(type))).not.toContain(MARKER);
  });

  it('a walk of the type directory returns only its own files', async () => {
    const loader = new FilesystemLoader(root, serializers());

    const bodies = JSON.stringify(await loader.loadMany('view'));
    expect(bodies).not.toContain(MARKER);
    expect(bodies).toContain('flat_view');
    expect(bodies).toContain('nested_view');
  });

  it.each(MANAGER_READS)('the manager reads nothing for %s', async (_label, type, name) => {
    const m = manager();

    expect((await m.get(type, name)) ?? null).toBeNull();
    expect(JSON.stringify(await m.list(type))).not.toContain(MARKER);
  });

  it('the manager answers the miss for every name and type above', async () => {
    const m = manager();

    for (const [label, name] of NAMES) {
      expect((await m.get('view', name)) ?? null, label).toBeNull();
    }
    for (const [label, type] of TYPES) {
      expect(JSON.stringify(await m.list(type)), label).not.toContain(MARKER);
    }
  });

  it('CONTROL: the manager serves a declared type, and a manager with no type registry admits every type', async () => {
    expect(await manager().get('view', 'flat_view')).toMatchObject({ name: 'flat_view' });
    expect(await manager().get('view', 'crm/nested_view')).toMatchObject({ name: 'nested_view' });

    await put('app/widget_kind/w1.json', JSON.stringify({ name: 'w1' }));
    const bare = new NodeMetadataManager({ rootDir: root, formats: ['json'], watch: false });
    expect(await bare.get('widget_kind', 'w1')).toMatchObject({ name: 'w1' });
  });
});

describe('a metadata plugin reads metadata files only when it opts in', () => {
  const artifactSource = () => ({ mode: 'local-file' as const, path: 'objectstack.json' });
  const pluginManager = (options: Record<string, unknown>) =>
    (new MetadataPlugin({ watch: false, rootDir: root, ...options } as any) as any).manager as NodeMetadataManager;

  /** [label, plugin options] that do not opt in. */
  const NO_OPT_IN: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['composition 1', {}],
    ['composition 2', { config: { bootstrap: 'lazy' } }],
    ['composition 3', { config: { bootstrap: 'eager' } }],
    ['composition 4', { artifactSource: artifactSource(), artifactWatch: false }],
    ['composition 5', { config: { bootstrap: 'lazy' }, artifactSource: artifactSource(), artifactWatch: false }],
    ['composition 6', { watch: true }],
    ['composition 7', { filesystemLoader: false }],
    ['composition 8', { filesystemLoader: true, config: { bootstrap: 'artifact-only' }, artifactSource: artifactSource(), artifactWatch: false }],
  ];

  it('a manager told to read no files serves none', async () => {
    const m = new NodeMetadataManager({ rootDir: root, formats: ['json'], watch: false, filesystemLoader: false });
    m.setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY);

    expect((await m.get('view', 'flat_view')) ?? null).toBeNull();
    expect(await m.list('view')).toEqual([]);
  });

  it.each(NO_OPT_IN)('%s serves no file under its root', async (_label, options) => {
    const m = pluginManager(options);
    try {
      expect((await m.get('view', 'flat_view')) ?? null).toBeNull();
      expect((await m.get('view', 'crm/nested_view')) ?? null).toBeNull();
      expect(await m.list('view')).toEqual([]);
    } finally {
      await (m as any).stopWatching?.();
    }
  });

  it('CONTROL: a plugin that opts in serves its files', async () => {
    const m = pluginManager({ filesystemLoader: true });

    expect(await m.get('view', 'flat_view')).toMatchObject({ name: 'flat_view' });
    expect(await m.get('view', 'crm/nested_view')).toMatchObject({ name: 'nested_view' });
  });

  it('a plugin that opts in still answers the miss for every name, type and pair above', async () => {
    const m = pluginManager({ filesystemLoader: true });

    for (const [label, name] of NAMES) {
      expect((await m.get('view', name)) ?? null, label).toBeNull();
    }
    for (const [label, type] of TYPES) {
      expect(JSON.stringify(await m.list(type)), label).not.toContain(MARKER);
    }
    for (const [label, type, name] of MANAGER_READS) {
      expect((await m.get(type, name)) ?? null, label).toBeNull();
    }
  });
});

describe('a metadata file write stays inside the loader root', () => {
  it.each([
    ['write 1', '../escaped'],
    ['write 2', '../../escaped'],
    ['write 3', 'crm/../../escaped'],
    ['write 4', '.escaped'],
    ['write 5', 'node_modules/escaped'],
    ['write 6', 'link_b/escaped'],
    ['write 7', 'link_b/new_dir/escaped'],
  ])('%s is refused and writes nothing', async (_label, name) => {
    const loader = new FilesystemLoader(root, serializers());

    await expect(loader.save('view', name, { name: 'escaped' }, { format: 'json' })).rejects.toThrow(/cannot be stored under this loader's root/);

    const left = [
      ...(await fs.readdir(base)),
      ...(await fs.readdir(root)),
      ...(await fs.readdir(path.join(root, 'view'))),
      ...(await fs.readdir(path.join(root, 'view', 'node_modules'))),
      ...(await fs.readdir(path.join(base, 'beside_dir'))),
    ];
    expect(left.some((entry) => entry.includes('escaped') || entry === 'new_dir')).toBe(false);
  });

  it('CONTROL: a flat and a compound by-name save land under the type directory', async () => {
    const loader = new FilesystemLoader(root, serializers());

    const flat = await loader.save('view', 'saved_view', { name: 'saved_view' }, { format: 'json' });
    const nested = await loader.save('view', 'crm/saved_nested', { name: 'saved_nested' }, { format: 'json' });

    expect(flat.path).toBe(path.join(root, 'view', 'saved_view.json'));
    expect(nested.path).toBe(path.join(root, 'view', 'crm', 'saved_nested.json'));
  });
});

describe('a by-name save writes only files that resolve inside the loader root', () => {
  const OUTSIDE = 'outside_file.json';
  const original = JSON.stringify({ name: 'original' });

  const outsideBody = () => fs.readFile(path.join(base, OUTSIDE), 'utf8');

  beforeEach(async () => {
    await put(OUTSIDE, original);
  });

  /** [label, link path under the type directory, save name, save options] */
  const REFUSED: ReadonlyArray<readonly [string, string, string, Record<string, unknown>]> = [
    ['save 1', 'held_a.json', 'held_a', { atomic: false }],
    ['save 2', 'held_b.json', 'held_b', { atomic: true }],
    ['save 3', 'held_c.json.bak', 'held_c', { atomic: true, backup: true }],
  ];

  it.each(REFUSED)('%s is refused and the file it would reach is unchanged', async (_label, link, name, options) => {
    const loader = new FilesystemLoader(root, serializers());
    if (link.endsWith('.bak')) await put(`app/view/${name}.json`, JSON.stringify({ name }));
    await fs.symlink(path.join(base, OUTSIDE), path.join(root, 'view', link));

    await expect(loader.save('view', name, { name: 'replaced' }, { format: 'json', ...options })).rejects.toThrow(/cannot be stored under this loader's root/);
    expect(await outsideBody()).toBe(original);
  });

  it('save 4: a link to a file that does not exist yet is refused, and no file is created', async () => {
    const loader = new FilesystemLoader(root, serializers());
    await fs.symlink(path.join(base, 'not_yet.json'), path.join(root, 'view', 'held_d.json'));

    await expect(loader.save('view', 'held_d', { name: 'replaced' }, { format: 'json', atomic: false })).rejects.toThrow(/cannot be stored under this loader's root/);
    await expect(fs.access(path.join(base, 'not_yet.json'))).rejects.toThrow();
  });

  it('save 5: an atomic save does not write through a file already standing at a temp name', async () => {
    const loader = new FilesystemLoader(root, serializers());
    await fs.symlink(path.join(base, OUTSIDE), path.join(root, 'view', 'held_e.json.tmp'));

    const saved = await loader.save('view', 'held_e', { name: 'held_e' }, { format: 'json' });

    expect(await outsideBody()).toBe(original);
    expect((await fs.lstat(saved.path!)).isSymbolicLink()).toBe(false);
    expect(JSON.parse(await fs.readFile(saved.path!, 'utf8'))).toEqual({ name: 'held_e' });
  });

  it('CONTROL: a target that resolves inside the root saves, through the link, with and without a backup', async () => {
    const loader = new FilesystemLoader(root, serializers());
    await fs.symlink(path.join(root, 'view', 'flat_view.json'), path.join(root, 'view', 'alias_view.json'));

    await loader.save('view', 'alias_view', { name: 'via_alias' }, { format: 'json', atomic: false, backup: true });

    expect(JSON.parse(await fs.readFile(path.join(root, 'view', 'flat_view.json'), 'utf8'))).toEqual({ name: 'via_alias' });
    expect(JSON.parse(await fs.readFile(path.join(root, 'view', 'alias_view.json.bak'), 'utf8'))).toEqual({ name: 'flat_view' });
    expect(await outsideBody()).toBe(original);
  });
});
