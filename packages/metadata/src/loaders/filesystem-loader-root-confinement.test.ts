// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A metadata file read or written by name stays inside the loader's root,
 * under the directory of a metadata type.
 *
 * Each case names its inputs from a table; the CONTROLS hold the legitimate
 * shapes beside them: a flat name, and a compound name addressing a nested
 * file under its type directory.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { MetadataFormat } from '@objectstack/spec/system';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { FilesystemLoader } from './filesystem-loader.js';
import { NodeMetadataManager } from '../node-metadata-manager.js';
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
  await put('outside.json', marked);
  await put('outside_yaml.yaml', `name: ${MARKER}\n`);
  await put('outside_ts.ts', `export default ${marked};\n`);
  await put('outdir/inner.json', marked);
  await put('app/root_level.json', marked);
  await put('app/view/.hidden.json', marked);
  await put('app/view/....json', marked);
  await put('app/view/node_modules/pkg.json', marked);
  await put('app/secrets/creds.json', marked);
  await put('app/secrets/deep/k.yaml', `name: ${MARKER}\n`);
  await put('app/.objectstack/x/y.json', marked);
  await put('app/node_modules/pkg/package.json', marked);
  await fs.symlink(path.join(base, 'outside.json'), path.join(root, 'view', 'linked_file.json'));
  await fs.symlink(path.join(base, 'outdir'), path.join(root, 'view', 'linked_dir'));
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

const NAMES_OUTSIDE_THE_TYPE_DIRECTORY = [
  '../../outside',
  '../../outside_yaml',
  '../../outside_ts',
  '../root_level',
  'crm/../../root_level',
  './../../outside',
] as const;

const NAMES_WITH_A_RESERVED_SEGMENT = ['.hidden', '...', 'node_modules/pkg'] as const;

const NAMES_THROUGH_A_LINK = ['linked_file', 'linked_dir/inner'] as const;

const TYPES_THAT_ARE_NOT_ONE_PLAIN_DIRECTORY = ['..', '../..', '.', 'view/..', '', '{..,view}', '..{,}', '[.][.]', '.{.,}'] as const;

const UNDECLARED_OR_RESERVED_TYPE_ITEMS = [
  ['secrets', 'creds'],
  ['secrets', 'deep/k'],
  ['.objectstack', 'x/y'],
  ['node_modules', 'pkg/package'],
] as const;

describe('a metadata file read stays inside the loader root', () => {
  it('CONTROL: a flat name and a compound name under the type directory still load', async () => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load('view', 'flat_view')).data).toEqual({ name: 'flat_view' });
    expect((await loader.load('view', 'crm/nested_view')).data).toEqual({ name: 'nested_view' });
    expect(await loader.exists('view', 'crm/nested_view')).toBe(true);
    expect(await loader.stat('view', 'flat_view')).not.toBeNull();
  });

  it.each([...NAMES_OUTSIDE_THE_TYPE_DIRECTORY, ...NAMES_WITH_A_RESERVED_SEGMENT, ...NAMES_THROUGH_A_LINK])(
    'name %j is a miss', async (name) => {
      const loader = new FilesystemLoader(root, serializers());

      const result = await loader.load('view', name);
      expect(result.data).toBeNull();
      expect(JSON.stringify(result)).not.toContain(MARKER);
      expect(await loader.exists('view', name)).toBe(false);
      expect(await loader.stat('view', name)).toBeNull();
    },
  );

  it.each(TYPES_THAT_ARE_NOT_ONE_PLAIN_DIRECTORY)('type %j reads nothing', async (type) => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load(type, 'outside')).data).toBeNull();
    expect((await loader.load(type, 'root_level')).data).toBeNull();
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

  it.each(UNDECLARED_OR_RESERVED_TYPE_ITEMS)('the manager reads nothing for type %j, name %j', async (type, name) => {
    const m = manager();

    expect((await m.get(type, name)) ?? null).toBeNull();
    expect(JSON.stringify(await m.list(type))).not.toContain(MARKER);
  });

  it('the manager answers the miss for every name and type above', async () => {
    const m = manager();

    for (const name of [...NAMES_OUTSIDE_THE_TYPE_DIRECTORY, ...NAMES_WITH_A_RESERVED_SEGMENT, ...NAMES_THROUGH_A_LINK]) {
      expect((await m.get('view', name)) ?? null, name).toBeNull();
    }
    for (const type of TYPES_THAT_ARE_NOT_ONE_PLAIN_DIRECTORY) {
      expect(JSON.stringify(await m.list(type)), type).not.toContain(MARKER);
    }
  });

  it('CONTROL: the manager serves a declared type, and a manager with no type registry admits every type as before', async () => {
    expect(await manager().get('view', 'flat_view')).toMatchObject({ name: 'flat_view' });
    expect(await manager().get('view', 'crm/nested_view')).toMatchObject({ name: 'nested_view' });

    await put('app/widget_kind/w1.json', JSON.stringify({ name: 'w1' }));
    const bare = new NodeMetadataManager({ rootDir: root, formats: ['json'], watch: false });
    expect(await bare.get('widget_kind', 'w1')).toMatchObject({ name: 'w1' });
  });
});

describe('a metadata file write stays inside the loader root', () => {
  it.each(['../escaped', '../../escaped', 'crm/../../escaped', '.escaped', 'node_modules/escaped'])(
    'a by-name save of %j is refused and writes nothing', async (name) => {
      const loader = new FilesystemLoader(root, serializers());

      await expect(loader.save('view', name, { name: 'escaped' }, { format: 'json' })).rejects.toThrow(/cannot be stored under this loader's root/);

      const left = [
        ...(await fs.readdir(base)),
        ...(await fs.readdir(root)),
        ...(await fs.readdir(path.join(root, 'view'))),
        ...(await fs.readdir(path.join(root, 'view', 'node_modules'))),
      ];
      expect(left.some((entry) => entry.includes('escaped'))).toBe(false);
    },
  );

  it('CONTROL: a flat and a compound by-name save land under the type directory', async () => {
    const loader = new FilesystemLoader(root, serializers());

    const flat = await loader.save('view', 'saved_view', { name: 'saved_view' }, { format: 'json' });
    const nested = await loader.save('view', 'crm/saved_nested', { name: 'saved_nested' }, { format: 'json' });

    expect(flat.path).toBe(path.join(root, 'view', 'saved_view.json'));
    expect(nested.path).toBe(path.join(root, 'view', 'crm', 'saved_nested.json'));
  });
});
