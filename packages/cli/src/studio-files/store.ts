// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The project's packages as files, for the server `os dev --studio-files`
 * starts: the host half of `PackageSourceFiles` (`@objectstack/metadata-protocol`).
 *
 * One queue runs every write and every reload, so a publish and a hand edit
 * never build two different projects at once. A publish is built as it would
 * be, over the files as they are (`FileOverlay`), and only then written; a
 * server that cannot take the result gets its files and its artifact back.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveArtifactPackageEntries } from '@objectstack/core';
import type { ArtifactReloadService } from '@objectstack/metadata';
import {
  PackageSourceRefusal, type PackageSourceChange, type PackageSourceFiles, type PackageSourceItemRef,
} from '@objectstack/metadata-protocol';
import { expandViewContainer } from '@objectstack/spec/ui';
import { notAPackage, PACKAGES_DIRECTORY, packageDirectoriesOf, type FileOverlay } from '../utils/package-directories.js';
import { compileProject, type CompileProjectOptions, type ProjectCompile } from './compile.js';
import { definingFile, newPackageEntry, planPackageWrite, type PackageTexts, type PackageWrites } from './package-source.js';

/** The engine members this host uses. */
export interface StudioFilesEngine {
  packageSourceFiles?: unknown;
  convertPackageBodyForward(body: unknown): unknown;
  registerApp(body: unknown, scope: { packageIds: string[] }, source: 'code'): void;
  readonly registry: {
    getPackage(id: string): { manifest?: unknown } | undefined;
    unregisterObject(name: string): boolean;
  };
}

/** The metadata service's member this host uses: it holds a copy of every definition the artifact loaded. */
export interface StudioFilesMetadata {
  unregisterInMemory(type: string, name: string, options: { packageId: string; notify: false }): void;
}

export interface StudioFilesOptions {
  readonly root: string;
  readonly binPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly engine: StudioFilesEngine;
  readonly metadata: StudioFilesMetadata;
  readonly artifact: ArtifactReloadService;
  readonly log: { info(line: string): void; error(line: string): void };
  /** The build. Replaced in tests. */
  readonly compile?: (options: CompileProjectOptions) => Promise<ProjectCompile>;
}

const ABSENT = 'absent';
const digest = (text: string | undefined): string => (text === undefined ? ABSENT : createHash('sha256').update(text).digest('hex'));
const itemKey = (item: PackageSourceItemRef): string => `${item.type}/${item.name}`;

/** Every `.ts` file of a package folder, by its path below it. */
export function readPackageTexts(directory: string): Map<string, string> {
  const texts = new Map<string, string>();
  const walk = (below: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(directory, below), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const at = below === '' ? entry.name : `${below}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(at);
      } else if (entry.name.endsWith('.ts')) texts.set(at, fs.readFileSync(path.join(directory, at), 'utf8'));
    }
  };
  walk('');
  return texts;
}

/** What one package defines: the items Studio edits, and every name the server registers for them. */
interface Defined {
  readonly items: ReadonlySet<string>;
  /** The items, and the container each object's views come in, which is registered under the object's name. */
  readonly registered: ReadonlySet<string>;
}

/** What each package of an artifact defines, by id. */
function definedItems(artifact: unknown): Map<string, Defined> {
  const out = new Map<string, Defined>();
  for (const entry of (artifact as { packages?: Array<{ manifest?: Record<string, any> }> })?.packages ?? []) {
    const body = entry?.manifest;
    if (typeof body?.id !== 'string') continue;
    const items = new Set<string>();
    const containers = new Set<string>();
    for (const object of body.objects ?? []) items.add(`object/${object?.name}`);
    for (const app of body.apps ?? []) items.add(`app/${app?.name}`);
    for (const container of body.views ?? []) {
      const object = container?.object ?? container?.list?.data?.object;
      if (typeof object !== 'string') continue;
      containers.add(`view/${object}`);
      for (const view of expandViewContainer(object, container)) items.add(`view/${view.name}`);
    }
    out.set(body.id, { items, registered: new Set([...items, ...containers]) });
  }
  return out;
}

export class StudioFiles implements PackageSourceFiles {
  /** The files each package was last served from: path → digest. */
  private served = new Map<string, Map<string, string>>();
  private defined = new Map<string, Defined>();
  private queue: Promise<unknown> = Promise.resolve();
  /** The state of the files whose build was refused last: said once, not at every poll. */
  private refusedState: string | undefined;
  private readonly baselines: Baselines;

  constructor(private readonly options: StudioFilesOptions) {
    this.baselines = new Baselines(path.join(options.root, '.objectstack', 'studio-files.json'));
    this.took(fs.existsSync(options.artifact.path) ? JSON.parse(fs.readFileSync(options.artifact.path, 'utf8')) : {});
  }

  holds(packageId: string): boolean {
    return this.served.has(packageId);
  }

  hasItem(packageId: string, item: PackageSourceItemRef): boolean {
    return this.defined.get(packageId)?.items.has(itemKey(item)) ?? false;
  }

  directoryOf(packageId: string): string {
    return `${PACKAGES_DIRECTORY}/${packageId}`;
  }

  async draftSaved(packageId: string, item: PackageSourceItemRef, first: boolean): Promise<void> {
    if (!first && this.baselines.of(packageId, item) !== undefined) return;
    const texts = readPackageTexts(this.absolute(packageId));
    this.baselines.set(packageId, new Map([[itemKey(item), digest(texts.get(definingFile(texts, item)))]]));
  }

  create(manifest: Record<string, unknown>): Promise<void> {
    return this.enqueue(async () => {
      const id = manifest.id as string;
      const where = this.directoryOf(id);
      if (fs.existsSync(this.absolute(id))) {
        throw new PackageSourceRefusal(
          'file-changed',
          `Cannot create package '${id}': the folder ${where} exists already and is not a package this server runs. Remove it, or pick another id.`,
        );
      }
      await this.apply(id, new Map(), new Map([['index.ts', newPackageEntry(manifest)]]));
      this.options.log.info(`created ${where}/index.ts`);
    });
  }

  publish(change: PackageSourceChange): Promise<void> {
    return this.enqueue(async () => {
      const { packageId } = change;
      const where = this.directoryOf(packageId);
      const texts = readPackageTexts(this.absolute(packageId));
      for (const item of change.items) this.refuseChangedSinceOpened(packageId, texts, item, item.fromDraft);
      const writes = planPackageWrite(texts, change, where);
      for (const [file] of writes) {
        if (digest(texts.get(file)) !== (this.served.get(packageId)?.get(file) ?? ABSENT)) {
          throw new PackageSourceRefusal(
            'file-changed',
            `Cannot publish: ${where}/${file} was changed and this server has not taken the change yet (or could not build it). `
              + 'Look at the server\'s output, then publish again.',
          );
        }
      }
      if (writes.size > 0) {
        await this.apply(packageId, texts, writes);
        this.options.log.info(`${where}: ${[...writes].map(([file, text]) => `${text === null ? 'deleted' : 'wrote'} ${file}`).join(', ')}`);
      }
      // A draft saved while this ran was edited from what is now in the file.
      const after = readPackageTexts(this.absolute(packageId));
      this.baselines.set(packageId, new Map([
        ...change.items.map((item) => [itemKey(item), digest(after.get(definingFile(after, item)))] as const),
        ...change.removed.map((item) => [itemKey(item), ABSENT] as const),
      ]));
    });
  }

  /** Take an edit made to the files themselves: build it, and serve it without a restart. */
  filesChanged(): Promise<void> {
    return this.enqueue(async () => {
      const state = this.stateOnDisk();
      const key = JSON.stringify([...state].map(([id, files]) => [id, [...files]]));
      if (key === JSON.stringify([...this.served].map(([id, files]) => [id, [...files]])) || key === this.refusedState) return;
      const started = Date.now();
      const built = await this.compile();
      if (!built.ok) {
        this.refusedState = key;
        this.options.log.error(`the change in ${PACKAGES_DIRECTORY}/ is not served: it does not build\n${built.output}`);
        return;
      }
      try {
        // A folder that stops declaring its package is left out of a build, which
        // would take a package this server runs away with no word about it.
        const artifact: unknown = JSON.parse(built.text);
        const packages = definedItems(artifact);
        const undeclared = packageDirectoriesOf(this.options.root).filter(({ id }) => this.served.has(id) && !packages.has(id));
        if (undeclared.length > 0) {
          this.refusedState = key;
          this.options.log.error(`the change in ${PACKAGES_DIRECTORY}/ is not served: ${undeclared.map((d) => notAPackage(d)).join(' ')}`);
          return;
        }
        const gone = [...this.served.keys()].filter((id) => !state.has(id));
        await built.install();
        await this.serve(artifact, true);
        this.refusedState = undefined;
        this.options.log.info(`took the change in ${PACKAGES_DIRECTORY}/ (${Date.now() - started} ms)`);
        if (built.packageFolders) this.options.log.info(built.packageFolders);
        for (const id of gone) this.options.log.error(`${this.directoryOf(id)} is gone; restart the server to stop serving '${id}'`);
      } finally {
        await built.dispose();
      }
    });
  }

  // ── Inside the queue ──────────────────────────────────────────────────────

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private absolute(packageId: string, file = ''): string {
    return path.join(this.options.root, PACKAGES_DIRECTORY, packageId, file);
  }

  private stateOnDisk(): Map<string, Map<string, string>> {
    return new Map(packageDirectoriesOf(this.options.root).map(({ id }) => [
      id, new Map([...readPackageTexts(this.absolute(id))].map(([file, text]) => [file, digest(text)])),
    ]));
  }

  private compile(overlay?: FileOverlay): Promise<ProjectCompile> {
    const { root, binPath, env, artifact } = this.options;
    return (this.options.compile ?? compileProject)({ root, binPath, env, artifactPath: artifact.path, ...(overlay ? { overlay } : {}) });
  }

  private refuseChangedSinceOpened(packageId: string, texts: PackageTexts, item: PackageSourceItemRef, fromDraft: boolean): void {
    if (!fromDraft) return;
    const file = definingFile(texts, item);
    const now = digest(texts.get(file));
    const opened = this.baselines.of(packageId, item);
    if (opened === now || (opened === undefined && now === ABSENT)) return;
    const target = `${this.directoryOf(packageId)}/${file}`;
    throw new PackageSourceRefusal(
      'file-changed',
      opened === undefined
        ? `Cannot publish ${item.type} '${item.name}': there is no record of the version of ${target} its draft was made from. Save the draft again and publish.`
        : `Cannot publish ${item.type} '${item.name}': ${target} was changed after its draft was opened, and publishing would undo that change. `
          + 'Discard the draft, reload the page and make the change again.',
      item,
    );
  }

  /** Build the files as `writes` leaves them, write them, and serve the result; or leave everything as it was. */
  private async apply(packageId: string, texts: PackageTexts, writes: PackageWrites): Promise<void> {
    const built = await this.compile(Object.fromEntries([...writes].map(([file, text]) => [this.absolute(packageId, file), text])));
    if (!built.ok) {
      throw new PackageSourceRefusal('build-refused', `The build refuses this, so nothing was published and no file was changed.\n${built.output}`);
    }
    const { path: artifactPath } = this.options.artifact;
    const artifactBefore = fs.existsSync(artifactPath) ? fs.readFileSync(artifactPath, 'utf8') : undefined;
    const isNew = !this.served.has(packageId);
    try {
      try {
        // Removals last: at no moment does the entry import a file that is gone.
        for (const [file, text] of [...writes].sort(([, x], [, y]) => Number(x === null) - Number(y === null))) {
          writeFile(this.absolute(packageId, file), text);
        }
        await built.install();
        await this.serve(JSON.parse(built.text), false);
      } catch (error) {
        for (const [file] of writes) writeFile(this.absolute(packageId, file), texts.get(file) ?? null);
        if (isNew) fs.rmSync(this.absolute(packageId), { recursive: true, force: true });
        if (artifactBefore !== undefined) {
          writeFile(artifactPath, artifactBefore);
          await this.options.artifact.reload({ changed: [artifactPath], refreshBrowsers: false });
        }
        throw error;
      }
    } finally {
      await built.dispose();
    }
  }

  /** The running server on `artifact`, which is in place. Throws when it keeps its previous definitions. */
  private async serve(artifact: any, refreshBrowsers: boolean): Promise<void> {
    const { engine } = this.options;
    const body = artifact.manifest && typeof artifact.manifest === 'object' ? { ...artifact.manifest, ...artifact } : artifact;
    const entries = resolveArtifactPackageEntries(engine.convertPackageBodyForward(body), { posture: 'at-rest' }) as Array<{ manifest: { id: string } }>;
    const packageIds = entries.map((entry) => entry.manifest.id);
    // A reload refreshes the packages the server runs; one new to it is registered first.
    for (const { manifest } of entries) if (!engine.registry.getPackage(manifest.id)) engine.registerApp(manifest, { packageIds }, 'code');
    const held = packageIds.filter((id) => this.isDirectory(id));
    const before = held.map((id) => engine.registry.getPackage(id)?.manifest);
    await this.options.artifact.reload({ changed: [this.options.artifact.path], refreshBrowsers });
    const kept = held.filter((id, i) => engine.registry.getPackage(id)?.manifest === before[i]);
    if (kept.length > 0) {
      throw new Error(`The running server refused the new definitions of ${kept.join(', ')} and keeps the previous ones; its log says why.`);
    }
    this.withdrawRemoved(definedItems(artifact));
    this.took(artifact);
  }

  private isDirectory(packageId: string): boolean {
    return fs.existsSync(this.absolute(packageId, 'index.ts'));
  }

  private took(artifact: unknown): void {
    const defined = definedItems(artifact);
    this.served = new Map([...this.stateOnDisk()].filter(([id]) => defined.has(id)));
    this.defined = new Map([...defined].filter(([id]) => this.served.has(id)));
  }

  /**
   * Stop serving what a package no longer defines. A reload withdraws such an
   * item from the registry, except an object, and the metadata service keeps
   * its copy of either.
   */
  private withdrawRemoved(now: ReadonlyMap<string, Defined>): void {
    const { engine, metadata } = this.options;
    for (const [packageId, before] of this.defined) {
      for (const key of before.registered) {
        if (now.get(packageId)?.registered.has(key)) continue;
        const [type, name] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
        if (type === 'object') engine.registry.unregisterObject(name);
        metadata.unregisterInMemory(type, name, { packageId, notify: false });
      }
    }
  }
}

/** Write a file whole or not at all; `null` removes it. */
function writeFile(file: string, text: string | null): void {
  if (text === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const scratch = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(scratch, text);
  fs.renameSync(scratch, file);
}

/**
 * Which version of its file each pending draft was opened over, kept beside the
 * development database so a restart between the save and the publish loses
 * nothing.
 */
class Baselines {
  constructor(private readonly file: string) {}

  private read(): Record<string, Record<string, string>> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Record<string, string>>;
    } catch (error) {
      // Absent or unreadable: a draft without a record is refused with how to repair it.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return {};
      throw error;
    }
  }

  of(packageId: string, item: PackageSourceItemRef): string | undefined {
    return this.read()[packageId]?.[itemKey(item)];
  }

  set(packageId: string, entries: ReadonlyMap<string, string>): void {
    const all = this.read();
    all[packageId] = { ...all[packageId], ...Object.fromEntries(entries) };
    writeFile(this.file, `${JSON.stringify(all, null, 2)}\n`);
  }
}
