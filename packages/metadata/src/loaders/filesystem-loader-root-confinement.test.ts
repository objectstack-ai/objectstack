// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A metadata file read or written by name stays inside the loader's root,
 * under its own type directory.
 *
 * Every case plants a readable file OUTSIDE `ROOT/TYPE/` and asks for it by a
 * name or type the caller controls; the loader must answer the ordinary miss
 * (or refuse the write) without that file ever being read. The controls hold
 * the legitimate shapes next to them: a flat name, and a compound name that
 * addresses a nested file under the type directory.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { MetadataFormat } from '@objectstack/spec/system';
import { FilesystemLoader } from './filesystem-loader.js';
import { NodeMetadataManager } from '../node-metadata-manager.js';
import { JSONSerializer } from '../serializers/json-serializer.js';
import { YAMLSerializer } from '../serializers/yaml-serializer.js';
import { TypeScriptSerializer } from '../serializers/typescript-serializer.js';
import type { MetadataSerializer } from '../serializers/serializer-interface.js';

const MARKER = 'outside-root-marker';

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

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'os-fs-loader-root-'));
  root = path.join(base, 'app');
  await fs.mkdir(path.join(root, 'view', 'crm'), { recursive: true });
  await fs.writeFile(path.join(root, 'view', 'flat_view.json'), JSON.stringify({ name: 'flat_view' }));
  await fs.writeFile(path.join(root, 'view', 'crm', 'nested_view.json'), JSON.stringify({ name: 'nested_view' }));
  // Readable files beside the root, one per resolvable format.
  await fs.writeFile(path.join(base, 'outside.json'), JSON.stringify({ name: MARKER }));
  await fs.writeFile(path.join(base, 'outside_yaml.yaml'), `name: ${MARKER}\n`);
  await fs.writeFile(path.join(base, 'outside_ts.ts'), `export default ${JSON.stringify({ name: MARKER })};\n`);
  // A file directly under the root, reachable by escaping only the type directory.
  await fs.writeFile(path.join(root, 'root_level.json'), JSON.stringify({ name: MARKER }));
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

const ESCAPING_NAMES = [
  '../../outside',
  '../../outside_yaml',
  '../../outside_ts',
  '../root_level',
  'crm/../../root_level',
  './../../outside',
] as const;

describe('a metadata file read stays inside the loader root', () => {
  it('controls: a flat name and a compound name under the type directory still load', async () => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load('view', 'flat_view')).data).toEqual({ name: 'flat_view' });
    expect((await loader.load('view', 'crm/nested_view')).data).toEqual({ name: 'nested_view' });
    expect(await loader.exists('view', 'crm/nested_view')).toBe(true);
    expect(await loader.stat('view', 'flat_view')).not.toBeNull();
  });

  it.each(ESCAPING_NAMES)('a name that leaves the type directory is a miss: %s', async (name) => {
    const loader = new FilesystemLoader(root, serializers());

    const result = await loader.load('view', name);
    expect(result.data).toBeNull();
    expect(JSON.stringify(result)).not.toContain(MARKER);
    expect(await loader.exists('view', name)).toBe(false);
    expect(await loader.stat('view', name)).toBeNull();
  });

  it.each([
    path.join('/', 'tmp', 'outside'),
    'view\\..\\..\\outside',
    'flat_view\u0000',
    '',
  ])('an absolute, backslashed, NUL-bearing or empty name is a miss: %j', async (name) => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load('view', name)).data).toBeNull();
    expect(await loader.exists('view', name)).toBe(false);
  });

  it('an absolute name naming a real file outside the root is a miss', async () => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load('view', path.join(base, 'outside'))).data).toBeNull();
  });

  it.each(['..', '../..', '.', 'view/..', ''])('a type that is not one plain directory under the root reads nothing: %j', async (type) => {
    const loader = new FilesystemLoader(root, serializers());

    expect((await loader.load(type, 'outside')).data).toBeNull();
    expect((await loader.load(type, 'root_level')).data).toBeNull();
    expect(await loader.list(type)).toEqual([]);
    expect(await loader.loadMany(type)).toEqual([]);
    expect(await loader.loadManyKeyed(type)).toEqual([]);
  });

  it('the manager read a request reaches answers the miss, not the file', async () => {
    const manager = new NodeMetadataManager({ rootDir: root, formats: ['json', 'yaml', 'typescript'], watch: false });

    for (const name of ESCAPING_NAMES) {
      const item = await manager.get('view', name);
      expect(item ?? null, name).toBeNull();
    }
    // CONTROL: the same manager serves the in-root file.
    expect(await manager.get('view', 'flat_view')).toMatchObject({ name: 'flat_view' });
  });
});

describe('a metadata file write stays inside the loader root', () => {
  it.each(['../escaped', '../../escaped', 'crm/../../escaped', '/tmp/escaped'])('a by-name save that would leave the type directory is refused and writes nothing: %s', async (name) => {
    const loader = new FilesystemLoader(root, serializers());

    await expect(loader.save('view', name, { name: 'escaped' }, { format: 'json' })).rejects.toThrow(/cannot be stored under this loader's root/);

    const left = [
      ...(await fs.readdir(base)),
      ...(await fs.readdir(root)),
    ];
    expect(left.some((entry) => entry.startsWith('escaped'))).toBe(false);
  });

  it('controls: a flat and a compound by-name save land under the type directory', async () => {
    const loader = new FilesystemLoader(root, serializers());

    const flat = await loader.save('view', 'saved_view', { name: 'saved_view' }, { format: 'json' });
    const nested = await loader.save('view', 'crm/saved_nested', { name: 'saved_nested' }, { format: 'json' });

    expect(flat.path).toBe(path.join(root, 'view', 'saved_view.json'));
    expect(nested.path).toBe(path.join(root, 'view', 'crm', 'saved_nested.json'));
  });
});
