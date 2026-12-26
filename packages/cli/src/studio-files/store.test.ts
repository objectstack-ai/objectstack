// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The store behind `os dev --studio-files`, over real files: what is on disk
 * after each publish, and after each one that is refused.
 *
 * The build is the CLI's own config loader over the files as they would be
 * (the compile child itself is `test/dev-studio-files.integration.test.ts`'s),
 * and the server is a registry that a reload fills from the artifact.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackageSourceItem } from '@objectstack/metadata-protocol';
import { loadConfig } from '../utils/config.js';
import type { CompileProjectOptions, ProjectCompile } from './compile.js';
import { StudioFiles, type StudioFilesEngine } from './store.js';

const TMP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp');
const ID = 'com.acme.leave';
const MANIFEST = { id: ID, namespace: 'leave', version: '0.1.0', type: 'app', name: 'Leave', engines: { protocol: '^19' } };
const REQUEST = { name: 'leave_request', label: 'Leave Request', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
const ALL = {
  name: 'leave_request.all', object: 'leave_request', viewKind: 'list', label: 'All',
  config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'leave_request' } },
};
const item = (type: string, body: { name: string; [key: string]: unknown }, served?: unknown, fromDraft = true): PackageSourceItem => ({ type, name: body.name, body, served, fromDraft });
const OBJECT = { type: 'object', name: 'leave_request' };

const roots: string[] = [];
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

let root: string;
let registry: Map<string, { manifest: any }>;
let withdrawn: string[];
let builds: number;
let refuse: string | undefined;
/** What a person does while the build runs, once. */
let meanwhile: (() => void) | undefined;
let reload: (options: { refreshBrowsers: boolean }) => Promise<void>;
let store: StudioFiles;
const said: string[] = [];

const artifactPath = (): string => path.join(root, 'dist', 'objectstack.json');
const at = (file: string): string => path.join(root, 'packages', ID, file);
const read = (file: string): string => fs.readFileSync(at(file), 'utf8');
/** Every file of the project a person sees, with when it was written: a file written again is not the same. */
const snapshot = (): Record<string, string> => Object.fromEntries(
  (fs.readdirSync(path.join(root, 'packages'), { recursive: true }) as string[])
    .map((file) => path.join(root, 'packages', file)).filter((file) => fs.statSync(file).isFile())
    .map((file) => [path.relative(root, file), `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, 'utf8')}`]),
);
const artifact = (): any => JSON.parse(fs.readFileSync(artifactPath(), 'utf8'));

async function build(options: CompileProjectOptions): Promise<ProjectCompile> {
  builds += 1;
  if (refuse) return { ok: false, output: refuse };
  const { config } = await loadConfig(path.join(root, 'objectstack.config.ts'), { overlay: options.overlay });
  const text = JSON.stringify({
    manifest: config.manifest,
    packages: (config.packages ?? []).map(({ manifest, ...body }: any) => ({ manifest: { ...manifest, ...body } })),
  });
  meanwhile?.();
  meanwhile = undefined;
  return { ok: true, text, dispose: async () => {}, install: async () => fs.writeFileSync(options.artifactPath, text) };
}

const open = (): StudioFiles => new StudioFiles({
  root, binPath: 'os', env: {}, compile: build,
  engine: {
    convertPackageBodyForward: (body: unknown) => body,
    registerApp: (body: any) => { registry.set(body.id, { manifest: body }); },
    registry: { getPackage: (id: string) => registry.get(id), unregisterObject: (name: string) => { withdrawn.push(`registry object/${name}`); return true; } },
  } as StudioFilesEngine,
  metadata: { unregisterInMemory: (type, name, { packageId }) => { withdrawn.push(`metadata ${type}/${name} of ${packageId}`); } },
  artifact: { path: artifactPath(), reload: (options) => reload(options) },
  log: { info: (line) => said.push(line), error: (line) => said.push(`error: ${line}`) },
});

beforeEach(() => {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  root = fs.mkdtempSync(path.join(TMP_ROOT, 'studio-files-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\nexport default defineStack({ manifest: ${JSON.stringify({ ...MANIFEST, id: 'com.acme.desk', namespace: 'desk' })} });\n`);
  registry = new Map();
  withdrawn = [];
  builds = 0;
  refuse = undefined;
  meanwhile = undefined;
  said.length = 0;
  reload = async () => { for (const { manifest } of artifact().packages) registry.set(manifest.id, { manifest }); };
  store = open();
});

/** A package that publishes one object and one view of it. */
async function published(): Promise<void> {
  await store.create(MANIFEST);
  await store.draftSaved(ID, OBJECT, true);
  await store.draftSaved(ID, { type: 'view', name: ALL.name }, true);
  await store.publish({ packageId: ID, items: [item('object', REQUEST), item('view', ALL)], removed: [] });
}
/** A second draft of the object, opened now. */
const edit = async (label: string): Promise<PackageSourceItem> => {
  await store.draftSaved(ID, OBJECT, true);
  return item('object', { ...REQUEST, label }, REQUEST);
};

describe('creating a package', () => {
  it('writes its index.ts, and the server runs it', async () => {
    expect(store.holds(ID)).toBe(false);
    await store.create(MANIFEST);
    expect(read('index.ts')).toContain(`id: '${ID}'`);
    expect(store.holds(ID)).toBe(true);
    expect(registry.has(ID)).toBe(true);
    expect(artifact().packages.map((p: any) => p.manifest.id)).toContain(ID);
  });

  it('is refused over a folder that is there already', async () => {
    fs.mkdirSync(at(''), { recursive: true });
    fs.writeFileSync(at('notes.md'), 'mine');
    await expect(store.create(MANIFEST)).rejects.toMatchObject({ code: 'METADATA_CONFLICT', message: expect.stringContaining(`packages/${ID}`) });
    expect(fs.readdirSync(at(''))).toEqual(['notes.md']);
  });

  it('leaves no folder when the build refuses it', async () => {
    refuse = '✗ no';
    await expect(store.create(MANIFEST)).rejects.toMatchObject({ code: 'INVALID_METADATA' });
    expect(fs.existsSync(at(''))).toBe(false);
  });
});

describe('publishing', () => {
  it('writes a file per item and knows what the package defines', async () => {
    await published();
    expect(Object.keys(snapshot()).sort()).toEqual([
      `packages/${ID}/index.ts`, `packages/${ID}/objects/leave_request.object.ts`, `packages/${ID}/views/leave_request.all.view.ts`,
    ]);
    expect(store.hasItem(ID, OBJECT)).toBe(true);
    expect(store.hasItem(ID, { type: 'view', name: 'leave_request.all' })).toBe(true);
    expect(store.hasItem(ID, { type: 'view', name: 'leave_request' })).toBe(false);
  });

  it('writes only the file that changes', async () => {
    await published();
    const before = snapshot();
    await store.publish({ packageId: ID, items: [await edit('Leave')], removed: [] });
    const now = snapshot();
    expect(Object.keys(now).filter((file) => now[file] !== before[file])).toEqual([`packages/${ID}/objects/leave_request.object.ts`]);
    expect(registry.get(ID)!.manifest.objects[0].label).toBe('Leave');
  });

  it('with no change writes nothing and builds nothing', async () => {
    await published();
    const [before, built] = [snapshot(), builds];
    await store.publish({ packageId: ID, items: [await edit(REQUEST.label)], removed: [] });
    expect(snapshot()).toEqual(before);
    expect(builds).toBe(built);
  });

  it('removes the file of a deleted item and withdraws it from the server', async () => {
    await published();
    await store.publish({ packageId: ID, items: [], removed: [{ type: 'view', name: ALL.name }, OBJECT] });
    expect(Object.keys(snapshot())).toEqual([`packages/${ID}/index.ts`]);
    expect(withdrawn.sort()).toEqual([
      `metadata object/leave_request of ${ID}`, `metadata view/leave_request of ${ID}`, `metadata view/leave_request.all of ${ID}`, 'registry object/leave_request',
    ]);
  });

  it('is refused with the build\'s own message, and every file stays', async () => {
    await published();
    const change = await edit('Leave');
    const [before, served] = [snapshot(), fs.readFileSync(artifactPath(), 'utf8')];
    refuse = '✗ Validation failed\n  label: no such label';
    await expect(store.publish({ packageId: ID, items: [change], removed: [] })).rejects.toMatchObject({
      code: 'INVALID_METADATA', status: 422, message: expect.stringContaining('✗ Validation failed\n  label: no such label'),
    });
    expect(snapshot()).toEqual(before);
    expect(fs.readFileSync(artifactPath(), 'utf8')).toBe(served);
  });

  it('puts files and artifact back when the running server does not take them', async () => {
    await published();
    const change = await edit('Leave');
    const texts = (): string[] => [read('index.ts'), read('objects/leave_request.object.ts'), fs.readFileSync(artifactPath(), 'utf8')];
    const before = texts();
    reload = async () => {};
    await expect(store.publish({ packageId: ID, items: [change], removed: [] })).rejects.toThrow('keeps the previous ones');
    expect(texts()).toEqual(before);
  });
});

describe('a file changed after the draft was opened', () => {
  const byHand = async (): Promise<void> => {
    fs.writeFileSync(at('objects/leave_request.object.ts'), read('objects/leave_request.object.ts').replace("label: 'Name'", "label: 'Who'"));
    await store.filesChanged();
  };

  it('stops the publish, naming the file, also after a restart', async () => {
    await published();
    const change = await edit('Leave');
    await byHand();
    for (const running of [store, open()]) {
      await expect(running.publish({ packageId: ID, items: [change], removed: [] })).rejects.toMatchObject({
        code: 'METADATA_CONFLICT', status: 409, message: expect.stringContaining(`packages/${ID}/objects/leave_request.object.ts was changed after its draft was opened`),
      });
    }
    expect(read('objects/leave_request.object.ts')).toContain("label: 'Who'");
  });

  it('does not stop a draft opened after the change, and keeps the change', async () => {
    await published();
    await byHand();
    const served = { ...REQUEST, fields: { name: { type: 'text', label: 'Who' } } };
    await store.draftSaved(ID, OBJECT, true);
    await store.publish({ packageId: ID, items: [item('object', { ...served, label: 'Leave' }, served)], removed: [] });
    expect(read('objects/leave_request.object.ts')).toMatch(/label: 'Leave',[\s\S]*label: 'Who'/);
  });

  it('keeps the first version a draft was opened over when it is saved again', async () => {
    await published();
    const change = await edit('Leave');
    await byHand();
    await store.draftSaved(ID, OBJECT, false);
    await expect(store.publish({ packageId: ID, items: [change], removed: [] })).rejects.toMatchObject({ code: 'METADATA_CONFLICT' });
  });

  it('stops a publish over a change the server has not taken', async () => {
    await published();
    fs.appendFileSync(at('objects/leave_request.object.ts'), '// later\n');
    await expect(store.publish({ packageId: ID, items: [await edit('Leave')], removed: [] })).rejects.toMatchObject({ code: 'METADATA_CONFLICT' });
  });
});

describe('a file saved by hand while a build runs', () => {
  const OBJECT_FILE = 'objects/leave_request.object.ts';
  const save = (file: string, from: string, to: string): void => {
    expect(read(file)).toContain(from);
    fs.writeFileSync(at(file), read(file).replace(from, to));
  };

  it('stops the publish that would write over it, and is served next', async () => {
    await published();
    const change = await edit('Leave');
    const servedBefore = fs.readFileSync(artifactPath(), 'utf8');
    meanwhile = () => save(OBJECT_FILE, "label: 'Name'", "label: 'Who'");
    await expect(store.publish({ packageId: ID, items: [change], removed: [] })).rejects.toMatchObject({
      code: 'METADATA_CONFLICT', status: 409, message: expect.stringContaining(`packages/${ID}/${OBJECT_FILE} was changed while this was being built`),
    });
    expect(read(OBJECT_FILE)).toContain("label: 'Who'");
    expect(read(OBJECT_FILE)).not.toContain("label: 'Leave'");
    expect(fs.readFileSync(artifactPath(), 'utf8')).toBe(servedBefore);
    await store.filesChanged();
    expect(registry.get(ID)!.manifest.objects[0].fields.name.label).toBe('Who');
  });

  it('stops the publish that would delete it', async () => {
    await published();
    meanwhile = () => save(OBJECT_FILE, "label: 'Name'", "label: 'Who'");
    await expect(store.publish({ packageId: ID, items: [], removed: [{ type: 'view', name: ALL.name }, OBJECT] })).rejects.toMatchObject({ code: 'METADATA_CONFLICT' });
    expect(read(OBJECT_FILE)).toContain("label: 'Who'");
    expect(Object.keys(snapshot())).toHaveLength(3);
  });

  it('does not stop a publish of another file, and is served next', async () => {
    await published();
    const change = await edit('Leave');
    meanwhile = () => save('views/leave_request.all.view.ts', ALL.label, 'Everything');
    await store.publish({ packageId: ID, items: [change], removed: [] });
    expect(JSON.stringify(registry.get(ID)!.manifest)).not.toContain('Everything');
    await store.filesChanged();
    expect(JSON.stringify(registry.get(ID)!.manifest)).toContain('Everything');
    expect(registry.get(ID)!.manifest.objects[0].label).toBe('Leave');
  });

  it('is kept when the publish is undone', async () => {
    await published();
    const change = await edit('Leave');
    let saved = false;
    reload = async () => {
      if (!saved) save(OBJECT_FILE, "label: 'Name'", "label: 'Who'");
      saved = true;
    };
    await expect(store.publish({ packageId: ID, items: [change], removed: [] })).rejects.toThrow('keeps the previous ones');
    expect(read(OBJECT_FILE)).toContain("label: 'Who'");
  });

  it('is taken when it comes during the build of another edit', async () => {
    await published();
    save(OBJECT_FILE, 'Leave Request', 'Time off');
    meanwhile = () => save(OBJECT_FILE, 'Time off', 'Holiday');
    await store.filesChanged();
    await store.filesChanged();
    expect(registry.get(ID)!.manifest.objects[0].label).toBe('Holiday');
  });

  it('stops the creation of a package in its folder', async () => {
    meanwhile = () => { fs.mkdirSync(at(''), { recursive: true }); fs.writeFileSync(at('index.ts'), '// mine\n'); };
    await expect(store.create(MANIFEST)).rejects.toMatchObject({ code: 'METADATA_CONFLICT' });
    expect(read('index.ts')).toBe('// mine\n');
    expect(store.holds(ID)).toBe(false);
  });
});

describe('a change made to the files by hand', () => {
  it('is served without a publish, and open pages are told', async () => {
    await published();
    const refreshed = vi.fn();
    const take = reload;
    reload = async (options) => { refreshed(options.refreshBrowsers); await take(options); };
    fs.writeFileSync(at('objects/leave_request.object.ts'), read('objects/leave_request.object.ts').replace('Leave Request', 'Time off'));
    await store.filesChanged();
    expect(registry.get(ID)!.manifest.objects[0].label).toBe('Time off');
    expect(refreshed.mock.calls).toEqual([[true]]);
    const built = builds;
    await store.filesChanged();
    expect(builds).toBe(built);
  });

  it('that does not build is said once, and what was served stays served', async () => {
    await published();
    refuse = '✗ broken';
    fs.appendFileSync(at('index.ts'), 'oops(\n');
    await store.filesChanged();
    await store.filesChanged();
    expect(said.filter((line) => line.includes('✗ broken'))).toHaveLength(1);
    expect(registry.get(ID)!.manifest.objects[0].label).toBe('Leave Request');
  });

  it('that takes the package out of its own index.ts is not served, naming the file', async () => {
    await published();
    fs.writeFileSync(at('index.ts'), read('index.ts').replace(`id: '${ID}'`, "id: 'com.acme.other'"));
    await store.filesChanged();
    await store.filesChanged();
    expect(said.filter((line) => line.includes(`packages/${ID}/index.ts declares manifest.id 'com.acme.other'`))).toHaveLength(1);
    expect(store.holds(ID)).toBe(true);
    expect(artifact().packages.map((p: any) => p.manifest.id)).toContain(ID);
  });

  it('that adds a package is taken too', async () => {
    fs.mkdirSync(at(''), { recursive: true });
    fs.writeFileSync(at('index.ts'), `import { defineStack } from '@objectstack/spec';\nexport default defineStack({ manifest: ${JSON.stringify(MANIFEST)} });\n`);
    await store.filesChanged();
    expect(store.holds(ID)).toBe(true);
  });
});
