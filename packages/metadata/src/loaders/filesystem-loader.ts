// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Filesystem Metadata Loader
 * 
 * Loads metadata from the filesystem using glob patterns
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { glob } from 'glob';
import { createHash } from 'node:crypto';
import type {
  MetadataLoadOptions,
  MetadataLoadResult,
  MetadataStats,
  MetadataLoaderContract,
  MetadataFormat,
  MetadataSaveOptions,
  MetadataSaveResult,
} from '@objectstack/spec/system';
import type { Logger } from '@objectstack/core';
import type { MetadataLoader, MetadataKeyedItem } from './loader-interface.js';
import type { MetadataSerializer } from '../serializers/serializer-interface.js';
import { TypeScriptSerializer, serializeTypeScriptForMetadataType } from '../serializers/typescript-serializer.js';
import { AmbiguousMetadataStemError } from './ambiguous-metadata-stem.js';
import { findDuplicateName, type ReadMetadataFile } from './metadata-file-identity.js';
import { containedItemPath, containedTypeDir, realPathInside, tempPathBeside, writableDirInside, writableFileInside } from './contained-path.js';

/**
 * Options for {@link FilesystemLoader}.
 */
export interface FilesystemLoaderOptions {
  /**
   * Which types a read by type may look under the root for. A type it does
   * not admit reads as empty: a directory under the root is a metadata type
   * only when the host says the type exists. Omitted, every type that passes
   * the path rule is admitted.
   */
  admitsType?: (type: string) => boolean | Promise<boolean>;
}

/**
 * The pre-#14205 key: a body's own top-level `name`, when it has one. Kept for
 * exactly the shapes {@link FilesystemLoader.loadManyKeyed} refuses to mint a
 * key for, so those items behave precisely as they did before that method
 * existed — no regression, and no invented name either.
 */
function ownNameOf(data: unknown): string | null {
  const own = (data as { name?: unknown } | null)?.name;
  return typeof own === 'string' && own !== '' ? own : null;
}

export class FilesystemLoader implements MetadataLoader {
  readonly contract: MetadataLoaderContract = {
    name: 'filesystem',
    protocol: 'file:',
    capabilities: {
      read: true,
      write: true,
      watch: true,
      list: true,
    },
    supportedFormats: ['json', 'yaml', 'typescript', 'javascript'],
    supportsWatch: true,
    supportsWrite: true,
    supportsCache: true,
  };

  private cache = new Map<string, { data: any; etag: string; timestamp: number }>();

  /**
   * [#24537] What {@link findFile} last answered for each `(type, name)`: the
   * path it opened, or `null` for a name no file holds. Without it every read
   * paid one `fs.access` per resolvable extension — five under the plugin's
   * format set, every time, for a miss as much as a hit — and a miss is the
   * common case: `plugin-security`'s catalog read asks the metadata service for
   * every held permission set the engine registry does not serve, on every
   * authenticated request, and in an artifact-mode runtime no such file exists.
   *
   * Scoped to this instance — one loader per manager, one manager per kernel —
   * and never shared. Only what can change the answer retires an entry:
   *
   * - this loader's own write ({@link save}) retires everything;
   * - this loader's own walk of a type directory ({@link list},
   *   {@link loadMany}, {@link loadManyKeyed} — all through
   *   {@link resolvableNames}) retires that type, so a name the walk lists is
   *   never answered `null` by a stale miss;
   * - a read with `useCache: false` re-resolves from disk and keeps what it
   *   found — the re-read `NodeMetadataManager`'s file watcher makes on an
   *   `added` / `changed` event is exactly that read;
   * - a remembered path the disk no longer has is re-resolved on the read that
   *   finds it gone ({@link resolveStats}, {@link exists}) — which is what an
   *   `unlink` event, or a deletion nothing reported, leaves behind.
   *
   * ⛔ What no event reaches: a file CREATED under `ROOT/TYPE/` by another
   * process while no watcher runs (`watch: false`, every shipped composition's
   * setting) stays unseen by a name already answered `null` until one of the
   * above happens — the next walk of that type, a write through this loader, or
   * a restart. There is deliberately no clock: the runtime's metadata comes from
   * its artifact and its database, not from files dropped under its root.
   *
   * Bounded: {@link RESOLUTION_MEMO_CAP} entries, then it starts over, because
   * the names come from callers (a request can ask for any name).
   */
  private readonly resolvedFiles = new Map<string, Map<string, string | null>>();
  private resolvedFileCount = 0;

  /**
   * Moves on every retirement, so a probe that was already on disk when an
   * entry was retired cannot write its older answer back over the retirement.
   */
  private resolutionEpoch = 0;
  /**
   * [#34206, ADR-0156 D5] Every type directory {@link probeFile} has looked
   * in, for {@link changeMark}. A directory once asked about stays observed,
   * up to {@link PROBED_TYPE_DIR_CAP} directories; the type comes from the
   * read, so past the cap the set starts over. Starting over moves the mark
   * (fewer paths are read), so a cache confirming on it recompiles, never
   * renews: the failure direction is a recompile, not a missed change.
   */
  private readonly probedTypeDirs = new Set<string>();

  private static readonly PROBED_TYPE_DIR_CAP = 1_000;

  private static readonly RESOLUTION_MEMO_CAP = 10_000;

  constructor(
    private rootDir: string,
    private serializers: Map<MetadataFormat, MetadataSerializer>,
    private logger?: Logger,
    private options: FilesystemLoaderOptions = {},
  ) {}

  /**
   * The type directory a READ by `type` may look in, or `null`: the path rule
   * ({@link containedTypeDir}) and then the host's admission
   * ({@link FilesystemLoaderOptions.admitsType}).
   */
  private async readableTypeDir(type: string): Promise<string | null> {
    const typeDir = containedTypeDir(this.rootDir, type);
    if (typeDir === null) return null;
    if (this.options.admitsType && !(await this.options.admitsType(type))) return null;
    return typeDir;
  }

  async load(
    type: string,
    name: string,
    options?: MetadataLoadOptions
  ): Promise<MetadataLoadResult> {
    const startTime = Date.now();
    const { validate: _validate = true, useCache = true, ifNoneMatch } = options || {};

    try {
      // Find the file and stat it, in one resolution: the path read below is
      // the one `resolveStats` actually stat-ed, which a remembered path the
      // disk no longer has may have moved. `useCache: false` re-resolves from
      // disk (see `resolvedFiles`).
      const resolved = await this.resolveStats(type, name, !useCache);

      if (!resolved) {
        return {
          data: null,
          fromCache: false,
          notModified: false,
          loadTime: Date.now() - startTime,
        };
      }

      const { realPath, stats } = resolved;

      // Check cache
      if (useCache && ifNoneMatch && stats.etag === ifNoneMatch) {
        return {
          data: null,
          fromCache: true,
          notModified: true,
          etag: stats.etag,
          stats,
          loadTime: Date.now() - startTime,
        };
      }

      // Check memory cache
      const cacheKey = `${type}:${name}`;
      if (useCache && this.cache.has(cacheKey)) {
        const cached = this.cache.get(cacheKey)!;
        if (cached.etag === stats.etag) {
          return {
            data: cached.data,
            fromCache: true,
            notModified: false,
            etag: stats.etag,
            stats,
            loadTime: Date.now() - startTime,
          };
        }
      }

      // Load and deserialize — the real path the resolution checked.
      const content = await fs.readFile(realPath, 'utf-8');
      const serializer = this.getSerializer(stats.format!);

      if (!serializer) {
        throw new Error(`No serializer found for format: ${stats.format}`);
      }

      const data = serializer.deserialize(content);

      // Update cache
      if (useCache) {
        this.cache.set(cacheKey, {
          data,
          etag: stats.etag || '',
          timestamp: Date.now(),
        });
      }

      return {
        data,
        fromCache: false,
        notModified: false,
        etag: stats.etag,
        stats,
        loadTime: Date.now() - startTime,
      };
    } catch (error) {
      this.logger?.error('Failed to load metadata', undefined, {
        type,
        name,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async loadMany<T = any>(
    type: string,
    options?: MetadataLoadOptions
  ): Promise<T[]> {
    return (await this.loadManyEntries<T>(type, options)).map(entry => entry.data);
  }

  /**
   * [commit 2e471e362] The keyed half of {@link loadMany} — see {@link MetadataKeyedItem}
   * for why the store's key travels BESIDE the body instead of being folded
   * into it.
   *
   * THE RULE, in one sentence: an item is keyed by this loader's own
   * name-to-path derivation — {@link nameFromFilename}, the very basename
   * derivation `list()` reports — ONLY where that derivation is a bijection for
   * the file (it sits directly under `ROOT/TYPE/` and carries one of the
   * extensions {@link findFile} tries, so `findFile(type, key)` resolves back to
   * this same file); every other shape keeps the pre-#14205 behaviour verbatim,
   * keyed by `body.name` when it has one and dropped when it has none.
   *
   * Why the rule stops there (PM ruling of 2026-09-02, landed as commit 2e471e362, knowingly over
   * triage's "a nested path keeps whatever `list()` reports for it today"):
   * `list()` and `findFile()` DISAGREE outside that shape. For
   * `ROOT/TYPE/crm/account.json`, `list()` reports the bare `account`, but
   * `findFile()` resolves that name against `ROOT/TYPE/account.json` and finds
   * nothing — the only name reaching the file is `crm/account`, which nothing
   * reports. An extension-less file is read by `loadMany()` and reported by
   * `list()`, and `findFile()` resolves neither. Keying by either side would
   * mint a name some other door cannot open, and two directories holding the
   * same basename would collide in silence
   * (`MetadataManager.admitLoaderItems()` keeps the first and says nothing).
   * The card's own fence: "keying items under names nothing else uses … is
   * worse than today's honest drop". So the drop stays exactly where the key is
   * unsettled, and is pinned as a RECORD in
   * `filesystem-loader-keyed-items.test.ts`.
   *
   * [commit 4b4d5a331, partial] `list()` and {@link findFile} have since converged on
   * {@link resolvableNameForPath} — the derivation this method already used —
   * so a nested or extension-less file is now neither listed nor resolvable.
   * What did NOT change is the WALK behind this method: `loadManyEntries()`
   * still READS those files, so `loadMany()` still returns their bodies and
   * this method still falls back to `body.name` for them. That half of the
   * ruling in commit 4b4d5a331 ("nothing unlisted is returned by `loadMany()` either") is
   * deliberately NOT taken here: it would invert the three pins commit 2e471e362 landed
   * in `filesystem-loader-keyed-items.test.ts:113,167,187` and the
   * `loadMany()` CONTROL at `:196`, and that file was under a concurrent
   * claim (squashed as commit ac8ed476f) when this landed. The remaining divergence — listed ⊂
   * loaded — is pinned as a RECORD in
   * `filesystem-loader-list-reachability.test.ts` rather than left implicit.
   *
   * One consequence, deliberate: a flat file whose `body.name` DISAGREES with
   * its basename is now keyed by the BASENAME. That is #14205's rule (identity
   * is the key the store holds an item under, not `body.name`) applied to this
   * loader, and it aligns `MetadataManager.list()` with `listNames()` for that
   * shape.
   *
   * The body is handed back by reference, unchanged: nothing is written into a
   * body that deliberately has no `name`. `limit` bounds the items LOADED,
   * exactly as `loadMany()` does — an entry the key rule drops has still been
   * read and still counts against it. Every matched file is READ either way:
   * see {@link loadManyEntries}.
   */
  async loadManyKeyed<T = any>(
    type: string,
    options?: MetadataLoadOptions
  ): Promise<MetadataKeyedItem<T>[]> {
    const typeDir = await this.readableTypeDir(type);
    const keyed: MetadataKeyedItem<T>[] = [];
    if (typeDir === null) return keyed;

    for (const entry of await this.loadManyEntries<T>(type, options)) {
      const name =
        this.resolvableNameForPath(typeDir, entry.file) ?? ownNameOf(entry.data);

      if (name) {
        keyed.push({ name, data: entry.data });
      }
    }

    return keyed;
  }

  /**
   * The single walk behind {@link loadMany} and {@link loadManyKeyed}: one glob,
   * one serializer pass, one `limit`. Shared so the two can never answer with
   * different bodies for the same file — {@link MetadataLoader.loadManyKeyed}
   * requires `data` to be "the same body `loadMany()` would return for the
   * item", and a second copy of this walk is how that would quietly stop being
   * true.
   *
   * It is also where two files whose bodies carry one `name` are refused
   * ({@link findDuplicateName}), over everything read and before `limit`
   * cuts, so a limit cannot buy a caller past the refusal. A file being moved
   * can be seen in both places, so a collision is confirmed by a second walk
   * after {@link DUPLICATE_NAME_SETTLE_MS} and only then refused. A tree with
   * no collision never waits.
   */
  private async loadManyEntries<T = any>(
    type: string,
    options?: MetadataLoadOptions
  ): Promise<{ file: string; data: T }[]> {
    const { patterns = ['**/*'], recursive: _recursive = true, limit } = options || {};

    const typeDir = await this.readableTypeDir(type);
    if (typeDir === null) return [];

    try {
      let read = await this.readMatched(type, typeDir, patterns);
      if (this.duplicateNameIn(type, read) !== null) {
        await new Promise<void>((resolve) => setTimeout(resolve, FilesystemLoader.DUPLICATE_NAME_SETTLE_MS));
        read = await this.readMatched(type, typeDir, patterns);
        const duplicate = this.duplicateNameIn(type, read);
        if (duplicate !== null) {
          throw new AmbiguousMetadataStemError(type, duplicate.name, duplicate.paths, 'name');
        }
      }

      const items = read.map(({ file, data }) => ({ file, data: data as T }));
      return limit ? items.slice(0, limit) : items;
    } catch (error) {
      this.logger?.error('Failed to load many', undefined, {
        type,
        patterns,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /** How long a file that is being moved may be seen in both places before the pair is refused. */
  private static readonly DUPLICATE_NAME_SETTLE_MS = 250;

  /**
   * {@link findDuplicateName} over the files that are metadata files by their
   * extension. A file without one (the `.bak` copy {@link save} makes, an
   * extension-less file) is still read, as before, and never compared.
   */
  private duplicateNameIn(type: string, read: readonly ReadMetadataFile[]): { name: string; paths: string[] } | null {
    const extensions = this.resolvableExtensions();
    return findDuplicateName(type, read.filter(({ file }) => extensions.includes(path.extname(file).toLowerCase())));
  }

  /**
   * One walk of a type directory for {@link loadManyEntries}: every file the
   * patterns match, read and deserialized, in path order within each pattern.
   * The order is for the pairs that are legal and still answered as one (one
   * action name on two objects, read by name): the same one every time.
   */
  private async readMatched(type: string, typeDir: string, patterns: readonly string[]): Promise<ReadMetadataFile[]> {
    const read: ReadMetadataFile[] = [];
    // [commit c1d274de7] Matched first, read second. The two-body answer this card
    // names is produced HERE, not by `list()`: the walk reads both files of
    // a colliding stem and hands back both bodies while only one of them can
    // ever be addressed. The refusal therefore has to sit in front of the
    // whole matched set — not per pattern, and not after `limit` truncates —
    // so whether a tree is refused cannot depend on how many items the
    // caller happened to ask for. The walk runs in the type directory
    // (`cwd`), as `list()`'s does, and keeps only this type's own files
    // ({@link ownFiles}).
    const owned: { file: string; realPath: string }[] = [];
    for (const pattern of patterns) {
      const matched = await glob(pattern, {
        cwd: typeDir,
        ignore: ['**/node_modules/**', '**/*.test.*', '**/*.spec.*', '**/*[*]*'],
        nodir: true,
      });
      owned.push(...(await this.ownFiles(type, typeDir, matched.sort())));
    }

    this.resolvableNames(type, typeDir, owned.map((own) => own.file));

    for (const { file, realPath } of owned) {
      try {
        const content = await fs.readFile(realPath, 'utf-8');
        const format = this.detectFormat(file);
        const serializer = this.getSerializer(format);

        if (serializer) {
          read.push({ file, realPath, data: serializer.deserialize(content) });
        }
      } catch (error) {
        this.logger?.warn('Failed to load file', {
          file,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return read;
  }

  async exists(type: string, name: string): Promise<boolean> {
    const filePath = await this.findFile(type, name);

    if (filePath === null) {
      return false;
    }

    // [#24537] A remembered path is confirmed with the one probe it needs, so
    // `exists()` cannot go on answering `true` for a file that was deleted —
    // the same repair `resolveStats` makes for `load()`.
    if ((await realPathInside(this.rootDir, filePath)) !== null) {
      return true;
    }
    const fresh = await this.findFile(type, name, true);
    return fresh !== null && (await realPathInside(this.rootDir, fresh)) !== null;
  }

  async stat(type: string, name: string): Promise<MetadataStats | null> {
    return (await this.resolveStats(type, name, false))?.stats ?? null;
  }

  /**
   * [#24537] {@link stat}, plus the path it stat-ed — the one {@link load}
   * then reads.
   *
   * A path {@link findFile} remembered can name a file that is gone: an
   * `unlink` event re-reads nothing, and a deletion with no watcher running
   * reports nothing at all. That read is where the memo learns it, so it is
   * where the memo is repaired — the name is resolved again from disk, once,
   * and whatever the disk holds now (another extension, or nothing) is the
   * answer. Without it a deleted file would be logged as a stat failure on
   * every read until a restart.
   */
  private async resolveStats(
    type: string,
    name: string,
    fresh: boolean,
  ): Promise<{ filePath: string; realPath: string; stats: MetadataStats } | null> {
    for (let fromDisk = fresh; ; fromDisk = true) {
      const filePath = await this.findFile(type, name, fromDisk);

      if (!filePath) {
        return null;
      }

      // Checked on every read, a remembered path included: the file read is
      // the real path inside the root, or nothing.
      const realPath = await realPathInside(this.rootDir, filePath);
      if (realPath === null) {
        if (!fromDisk) continue;
        return null;
      }

      try {
        const stats = await fs.stat(realPath);
        const content = await fs.readFile(realPath, 'utf-8');
        const etag = this.generateETag(content);
        const format = this.detectFormat(filePath);

        return {
          filePath,
          realPath,
          stats: {
            size: stats.size,
            modifiedAt: stats.mtime.toISOString(),
            etag,
            format,
            path: filePath,
          },
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;

        if (!fromDisk && (code === 'ENOENT' || code === 'ENOTDIR')) {
          continue;
        }

        this.logger?.error('Failed to stat file', undefined, {
          type,
          name,
          filePath,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    }
  }

  /**
   * [commit 4b4d5a331] The names this loader can be asked for, and ONLY those: a file
   * directly under `ROOT/TYPE/` carrying an extension one of this instance's
   * REGISTERED serializers claims. Every name it reports resolves back through
   * {@link findFile}, so `listNames()` and `get()` give the same answer.
   *
   * It used to report `path.basename(file, ext)` for every file the glob found,
   * nested or not, extension or not — and {@link findFile} resolves neither
   * shape. `ROOT/TYPE/crm/account.json` was listed as `account`, which resolves
   * against `ROOT/TYPE/account.json` and finds nothing; an extension-less
   * `ROOT/TYPE/noext` was listed as `noext`, which resolves under no appended
   * extension at all. A name in the list that `get()` answers `null` for is the
   * silent failure an author (human or AI) reads as their own typo, so they
   * retry the same word: the list and the door now agree instead.
   *
   * Ruling (maintainer, via the director seat, 2026-09-02, recorded in commit 4b4d5a331): narrow
   * the list — direction A, over B (reverse-unify: report `crm/account` and
   * teach `findFile()` path-shaped names), which would have made a slash inside
   * a metadata name every consumer's permanent obligation with no measured
   * demand for it. The two-segment layout follows ADR-0008 §10, which
   * `metadata-fs`'s `parseItemPath()` already enforces for its own store; the
   * EXTENSION set deliberately does NOT follow §10's `.json`-only rule — see
   * {@link resolvableExtensions} for why.
   */
  async list(type: string): Promise<string[]> {
    const typeDir = await this.readableTypeDir(type);
    if (typeDir === null) return [];

    let files: string[];
    try {
      files = await glob('**/*', {
        cwd: typeDir,
        ignore: ['**/node_modules/**', '**/*.test.*', '**/*.spec.*'],
        nodir: true,
      });
    } catch (error) {
      this.logger?.error('Failed to list', undefined, {
        type,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }

    // [commit c1d274de7] Derived OUTSIDE that `catch`, deliberately: the walk failing is
    // a degradation this method has always swallowed into `[]`, while an
    // ambiguous stem is an authoring error the caller must see. Left inside,
    // this method's own diagnostic would eat the refusal and answer `[]` —
    // the same silence the refusal exists to end.
    // `cwd` makes these relative; `resolvableNameForPath()` measures against
    // the type directory, so hand it the absolute path it expects.
    return this.resolvableNames(type, typeDir, (await this.ownFiles(type, typeDir, files)).map((own) => own.file));
  }

  /**
   * The files of a walk of `typeDir` (paths relative to it) that belong to
   * `type`: each must be nameable under the path rule
   * ({@link containedItemPath}) and, once links are followed, inside the root.
   * `file` is the type-directory spelling, `realPath` the path to read.
   * Shared by {@link list} and {@link loadManyEntries}, so what is listed and
   * what is loaded stay one set.
   */
  private async ownFiles(
    type: string,
    typeDir: string,
    relativePaths: readonly string[],
  ): Promise<{ file: string; realPath: string }[]> {
    const own: { file: string; realPath: string }[] = [];
    for (const rel of relativePaths) {
      if (containedItemPath(this.rootDir, type, rel.split(path.sep).join('/'), '') === null) continue;
      const file = path.join(typeDir, rel);
      const realPath = await realPathInside(this.rootDir, file);
      if (realPath !== null) own.push({ file, realPath });
    }
    return own;
  }

  async save(
    type: string,
    name: string,
    data: any,
    options?: MetadataSaveOptions
  ): Promise<MetadataSaveResult> {
    const startTime = Date.now();
    const {
      format = 'typescript',
      prettify = true,
      indent = 2,
      sortKeys = false,
      backup = false,
      overwrite = true,
      atomic = true,
      path: customPath,
    } = options || {};

    try {
      // Get serializer
      const serializer = this.getSerializer(format);
      if (!serializer) {
        throw new Error(`No serializer found for format: ${format}`);
      }

      // Determine file path
      // A by-name write stays under ROOT/TYPE/ like a read; an explicit
      // `options.path` is the caller's own choice of file and is taken as given.
      const contained = containedItemPath(this.rootDir, type, name, serializer.getExtension());
      if (!customPath && contained === null) {
        throw new Error(`Metadata name cannot be stored under this loader's root: ${JSON.stringify(type)}/${JSON.stringify(name)}`);
      }
      const filePath = customPath || contained!;
      if (!customPath) {
        await fs.mkdir(this.rootDir, { recursive: true });
        const targets = backup ? [filePath, `${filePath}.bak`] : [filePath];
        if (
          !(await writableDirInside(this.rootDir, path.dirname(filePath)))
          || !(await Promise.all(targets.map((t) => writableFileInside(this.rootDir, t)))).every(Boolean)
        ) {
          throw new Error(`Metadata name cannot be stored under this loader's root: ${JSON.stringify(type)}/${JSON.stringify(name)}`);
        }
      }

      // Check if file exists
      if (!overwrite) {
        try {
          await fs.access(filePath);
          throw new Error(`File already exists: ${filePath}`);
        } catch (error) {
          // File doesn't exist, continue
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error;
          }
        }
      }

      // Create directory if it doesn't exist
      await fs.mkdir(path.dirname(filePath), { recursive: true });

      // Create backup if requested
      let backupPath: string | undefined;
      if (backup) {
        try {
          await fs.access(filePath);
          backupPath = `${filePath}.bak`;
          await fs.copyFile(filePath, backupPath);
        } catch {
          // File doesn't exist, no backup needed
        }
      }

      // Serialize data. The built-in `typescript` serializer is the one format
      // that annotates, and the annotation depends on the metadata type, which
      // only this call knows: it goes through the package-internal
      // `serializeTypeScriptForMetadataType`, so the published
      // `SerializeOptions` does not grow a key.
      //
      // The test is the METHOD, not the class: only when this module's own,
      // un-overridden `TypeScriptSerializer.prototype.serialize` is the one
      // that would run. `instanceof` also matched a subclass whose overridden
      // `serialize()` must still be called. Any other serializer (a custom
      // one, a subclass that overrides `serialize()`, or a `TypeScriptSerializer`
      // from the package's other entry bundle, whose prototype is a different
      // object) is called as it always was.
      const serializeOptions = { prettify, indent, sortKeys };
      const content =
        serializer.serialize === TypeScriptSerializer.prototype.serialize &&
        serializer.getFormat() === 'typescript'
          ? serializeTypeScriptForMetadataType(data, type, serializeOptions)
          : serializer.serialize(data, serializeOptions);

      // Write to disk (atomic or direct). [#24537] Whatever this write does
      // to the tree — a new file, a stem under another extension, a `path`
      // anywhere under the root — every remembered resolution is retired,
      // succeeded or not: a direct write can fail after creating the file.
      try {
        if (atomic) {
          const tempPath = tempPathBeside(filePath);
          await fs.writeFile(tempPath, content, { encoding: 'utf-8', flag: 'wx' });
          await fs.rename(tempPath, filePath);
        } else {
          await fs.writeFile(filePath, content, 'utf-8');
        }
      } finally {
        this.retireResolutions();
      }

      return {
        success: true,
        path: filePath,
        // format, // Not in schema
        size: Buffer.byteLength(content, 'utf-8'),
        backupPath,
        saveTime: Date.now() - startTime,
      };
    } catch (error) {
      this.logger?.error('Failed to save metadata', undefined, {
        type,
        name,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * The inverse of {@link detectFormat}: which file extensions carry which
   * format. Fixed ORDER, because it is also {@link findFile}'s precedence when
   * two files under one type directory share a stem — registration order must
   * not be able to change which file `ROOT/TYPE/NAME` opens.
   */
  private static readonly EXTENSIONS_BY_FORMAT: ReadonlyArray<
    readonly [MetadataFormat, readonly string[]]
  > = [
    ['json', ['.json']],
    ['yaml', ['.yaml', '.yml']],
    ['typescript', ['.ts']],
    ['javascript', ['.js']],
  ];

  /**
   * [commit 4b4d5a331] The extensions a name can be resolved under, for THIS instance:
   * the ones belonging to the serializer set it was constructed with. Shared by
   * {@link findFile}, {@link resolvableNameForPath} and therefore {@link list},
   * so the set a name can be RESOLVED under cannot drift from the set that is
   * LISTED or the set {@link loadManyKeyed} is willing to KEY by.
   *
   * Registered, not hard-coded, and deliberately not ADR-0008 §10's `.json`
   * only. §10 governs the `metadata-fs` store; applying it verbatim here would
   * drop `.yaml` and `.ts` metadata out of `listNames()` — a breakage this card
   * never asked for. Under the manager's DEFAULT format set
   * (`typescript` / `json` / `yaml`, `metadata-manager.ts`) that leaves `.js`
   * out, which is the card's row-4 membership mismatch closing for free: a `.js`
   * file was listed and resolvable while `loadMany()` could never return it and
   * `load()` threw `No serializer found for format: javascript`. Register
   * `javascript` and it is listed, resolvable and loadable together.
   */
  private resolvableExtensions(): string[] {
    const extensions: string[] = [];

    for (const [format, formatExtensions] of FilesystemLoader.EXTENSIONS_BY_FORMAT) {
      if (this.serializers.has(format)) {
        extensions.push(...formatExtensions);
      }
    }

    return extensions;
  }

  /**
   * The metadata name this loader reports for a file: the basename with its
   * extension stripped. One derivation, shared by {@link list} and
   * {@link loadManyKeyed}, so the two cannot drift for the shape where they
   * agree — `dotted.config.json` is `dotted.config` for both.
   */
  private static nameFromFilename(file: string): string {
    return path.basename(file, path.extname(file));
  }

  /**
   * The key for a file IF this loader's name-to-path mapping is a bijection for
   * it: a file directly under `ROOT/TYPE/` carrying an extension
   * {@link findFile} tries, so `findFile(type, key)` resolves back to this very
   * file. `null` for every other shape — a nested path, an extension-less file,
   * an extension spelled in a case `findFile()` does not compose — which is why
   * {@link loadManyKeyed} falls back to `body.name` there rather than minting a
   * key no other door can open.
   */
  private resolvableNameForPath(typeDir: string, file: string): string | null {
    const rel = path.relative(typeDir, file);

    // Nested, or outside the type directory altogether.
    if (rel === '' || rel.split(path.sep).length !== 1) {
      return null;
    }

    // Case-SENSITIVE on purpose: `findFile()` composes `name + ext` with these
    // exact spellings, so `Foo.JSON` is not resolvable under `Foo`.
    if (!this.resolvableExtensions().includes(path.extname(rel))) {
      return null;
    }

    return FilesystemLoader.nameFromFilename(rel);
  }

  /**
   * [commit c1d274de7] The names this loader reports for `files` — and the ONE place an
   * ambiguous stem is refused.
   *
   * Shared by {@link list} and {@link loadManyEntries} so the two can never
   * disagree about which trees are admissible: a stem that `list()` refuses
   * must not still be walked and returned as two bodies by `loadMany()`, which
   * is exactly the split this card measured.
   *
   * Refuses on the FIRST colliding name in sorted order, so a tree holding more
   * than one collision always names the same one — a refusal that moves
   * between runs reads as flakiness rather than as the fixed authoring error it
   * is. Paths are deduplicated because two overlapping `patterns` legitimately
   * match one file twice, and counting that as a collision would refuse a
   * perfectly good tree.
   *
   * ⛔ Not a precedence resolver. Picking a winner here is what the ruling
   * declined (option 2, keep the precedence and log): the loser would stay
   * unreachable and the listed set would stay different from the addressable
   * one.
   *
   * [#24537] Every walk passes through here, which makes it the one place a
   * walk retires what {@link findFile} remembers for the type: the walk has
   * just seen the directory, so no remembered answer is newer than it, and a
   * name it lists can no longer be answered `null` from a stale miss.
   */
  private resolvableNames(type: string, typeDir: string, files: readonly string[]): string[] {
    this.retireResolutions(type);

    const byName = new Map<string, Set<string>>();

    for (const file of files) {
      const name = this.resolvableNameForPath(typeDir, file);

      if (name === null) {
        continue;
      }

      let paths = byName.get(name);
      if (!paths) {
        paths = new Set<string>();
        byName.set(name, paths);
      }
      paths.add(file);
    }

    for (const name of [...byName.keys()].sort()) {
      const paths = byName.get(name)!;

      if (paths.size > 1) {
        throw new AmbiguousMetadataStemError(type, name, [...paths]);
      }
    }

    return [...byName.keys()];
  }

  /**
   * Find file for a given type and name.
   *
   * [#24537] Answered from {@link resolvedFiles} when it holds the name — a
   * hit or a miss, with no probe — and probed from disk otherwise, or always
   * when `fromDisk` is set; the probe's answer is remembered either way.
   */
  private async findFile(type: string, name: string, fromDisk = false): Promise<string | null> {
    // A type the host does not admit has no files here; asked before the
    // memo, so a type admitted later is not answered from an older miss.
    if ((await this.readableTypeDir(type)) === null) {
      return null;
    }

    if (fromDisk) {
      this.forgetResolution(type, name);
    } else {
      const remembered = this.resolvedFiles.get(type);

      if (remembered?.has(name)) {
        return remembered.get(name) ?? null;
      }
    }

    const epoch = this.resolutionEpoch;
    const found = await this.probeFile(type, name);

    if (epoch === this.resolutionEpoch) {
      this.rememberResolution(type, name, found);
    }

    return found;
  }

  /** The disk read behind {@link findFile}: one `fs.access` per resolvable extension, in precedence order. */
  private async probeFile(type: string, name: string): Promise<string | null> {
    // A name that cannot stay under ROOT/TYPE/ is a miss, never a probe.
    const typeDir = containedTypeDir(this.rootDir, type);
    if (typeDir === null || containedItemPath(this.rootDir, type, name, '') === null) {
      return null;
    }
    if (!this.probedTypeDirs.has(typeDir) && this.probedTypeDirs.size >= FilesystemLoader.PROBED_TYPE_DIR_CAP) {
      this.probedTypeDirs.clear();
    }
    this.probedTypeDirs.add(typeDir);
    const extensions = this.resolvableExtensions();

    for (const ext of extensions) {
      const filePath = containedItemPath(this.rootDir, type, name, ext);
      if (filePath === null) continue;

      try {
        await fs.access(filePath);
      } catch {
        // File doesn't exist, try next extension
        continue;
      }

      if ((await realPathInside(this.rootDir, filePath)) !== null) {
        return filePath;
      }
    }

    return null;
  }

  /**
   * [#34206, ADR-0156 D5] What another process can change under an item
   * {@link load} answered: the modification time and size of every type
   * directory a read has probed (a file created, removed or renamed in it
   * moves the directory's), and of every file a read resolved (an edit in
   * place moves the file's). An absent path reads `absent`, so creating it
   * moves the mark too. One `stat` per directory and per resolved file.
   *
   * It covers item reads only. It is what lets a cache of an answer this
   * loader contributed to, including a miss it remembered, be renewed on a
   * confirmation instead of recompiled (`MetadataManager.loaderChangeMark`).
   *
   * The path set grows as reads probe new directories and resolve new files,
   * so the mark also moves when nothing on disk did: the first confirmation
   * after a warm-up usually recompiles. That is conservative, never stale.
   */
  async changeMark(): Promise<string> {
    const files = new Set<string>();
    for (const names of this.resolvedFiles.values()) {
      for (const filePath of names.values()) if (filePath) files.add(filePath);
    }
    const paths = [...[...this.probedTypeDirs].sort(), ...[...files].sort()];
    const marks = await Promise.all(paths.map(async (p) => {
      try {
        const stats = await fs.stat(p);
        return `${p}:${stats.mtimeMs}:${stats.size}`;
      } catch {
        return `${p}:absent`;
      }
    }));
    return createHash('sha1').update(marks.join('\n')).digest('hex');
  }

  private rememberResolution(type: string, name: string, filePath: string | null): void {
    let remembered = this.resolvedFiles.get(type);

    if (!remembered?.has(name) && this.resolvedFileCount >= FilesystemLoader.RESOLUTION_MEMO_CAP) {
      this.resolvedFiles.clear();
      this.resolvedFileCount = 0;
      remembered = undefined;
    }

    if (!remembered) {
      remembered = new Map<string, string | null>();
      this.resolvedFiles.set(type, remembered);
    }

    if (!remembered.has(name)) {
      this.resolvedFileCount += 1;
    }

    remembered.set(name, filePath);
  }

  private forgetResolution(type: string, name: string): void {
    this.resolutionEpoch += 1;

    if (this.resolvedFiles.get(type)?.delete(name)) {
      this.resolvedFileCount -= 1;
    }
  }

  /** Retire every remembered resolution of `type`, or of every type when none is named. */
  private retireResolutions(type?: string): void {
    this.resolutionEpoch += 1;

    if (type === undefined) {
      this.resolvedFiles.clear();
      this.resolvedFileCount = 0;
      return;
    }

    const remembered = this.resolvedFiles.get(type);

    if (remembered) {
      this.resolvedFileCount -= remembered.size;
      this.resolvedFiles.delete(type);
    }
  }

  /**
   * Detect format from file extension
   */
  private detectFormat(filePath: string): MetadataFormat {
    const ext = path.extname(filePath).toLowerCase();

    switch (ext) {
      case '.json':
        return 'json';
      case '.yaml':
      case '.yml':
        return 'yaml';
      case '.ts':
        return 'typescript';
      case '.js':
        return 'javascript';
      default:
        return 'json'; // Default to JSON
    }
  }

  /**
   * Get serializer for format
   */
  private getSerializer(format: MetadataFormat): MetadataSerializer | undefined {
    return this.serializers.get(format);
  }

  /**
   * Generate ETag for content
   * Uses SHA-256 hash truncated to 32 characters for reasonable collision resistance
   * while keeping ETag headers compact (full 64-char hash is overkill for this use case)
   */
  private generateETag(content: string): string {
    const hash = createHash('sha256').update(content).digest('hex').substring(0, 32);
    return `"${hash}"`;
  }
}
