// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The project's own packages: every `packages/ID/index.ts` beside the config,
 * where `ID` is a package id, is part of the project with no line in
 * `objectstack.config.ts`.
 *
 * Read at the one place a config is bundled (`bundleConfigModule`), so
 * `os build`, `os validate`, `os dev` and `os serve` all see one project. The
 * packages are composed ahead of the config's own stack with
 * `manifest: 'preserve'`: each keeps its id, and the project keeps its own as
 * the artifact's identity.
 *
 * A folder whose name is no package id (`packages/web`) is not read, a file the
 * config already imports is not read twice, and a project with no such folder
 * loads exactly as it did.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'esbuild';
import { MANIFEST_ID_PATTERN } from '@objectstack/spec/kernel';

/** Where a project keeps its packages, relative to its config. */
export const PACKAGES_DIRECTORY = 'packages';

/**
 * Files as they would be, not as they are: absolute path → contents, `null` for
 * a file that would be gone. How the build judges a Studio publish before one
 * file is written (`src/studio-files/`).
 */
export type FileOverlay = Readonly<Record<string, string | null>>;

/** The CLI's own channel to its compile child: the path of the overlay, as JSON. Never an operator's variable. */
export const FILE_OVERLAY_ENV = 'OS_INTERNAL_FILE_OVERLAY';

/** The overlay this process was started with, or `undefined`. Unreadable is a throw: judging the files on disk instead would answer for another program. */
export function fileOverlayOf(env: NodeJS.ProcessEnv = process.env): FileOverlay | undefined {
  const file = env[FILE_OVERLAY_ENV];
  if (!file) return undefined;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as FileOverlay;
}

/** One package folder of the project: its id, and its entry file. */
export interface PackageDirectory {
  readonly id: string;
  readonly entry: string;
}

/** Every `packages/ID/index.ts` of the project at `root`, in id order. */
export function packageDirectoriesOf(root: string, overlay?: FileOverlay): PackageDirectory[] {
  const packagesRoot = path.join(root, PACKAGES_DIRECTORY);
  const names = new Set<string>();
  try {
    for (const entry of fs.readdirSync(packagesRoot, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isSymbolicLink()) names.add(entry.name);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
  }
  for (const file of Object.keys(overlay ?? {})) {
    const relative = path.relative(packagesRoot, file);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) names.add(relative.split(path.sep)[0]!);
  }
  return [...names]
    .filter((name) => MANIFEST_ID_PATTERN.test(name))
    .sort()
    .map((id) => ({ id, entry: path.join(packagesRoot, id, 'index.ts') }))
    .filter(({ entry }) => (overlay && entry in overlay ? overlay[entry] !== null : fs.existsSync(entry)));
}

/** The esbuild plugin that reads the overlay's files from it instead of from disk. */
export function fileOverlayPlugin(overlay: FileOverlay): Plugin {
  const lookup = (file: string): string | undefined => [
    file, `${file}.ts`, file.replace(/\.js$/, '.ts'), path.join(file, 'index.ts'),
  ].find((candidate) => candidate in overlay);
  return {
    name: 'objectstack:file-overlay',
    setup(build) {
      // The entry itself: a package that is not written yet.
      build.onResolve({ filter: /\.ts$/ }, (args) => (
        args.kind === 'entry-point' && typeof overlay[args.path] === 'string' ? { path: args.path } : undefined
      ));
      build.onResolve({ filter: /^\.{1,2}\// }, (args) => {
        if (!args.importer) return undefined;
        const named = lookup(path.resolve(path.dirname(args.importer), args.path));
        if (named === undefined) return undefined;
        return overlay[named] === null
          ? { errors: [{ text: `Could not resolve "${args.path}": ${named} would not exist` }] }
          : { path: named };
      });
      build.onLoad({ filter: /\.ts$/ }, (args) => {
        const contents = overlay[args.path];
        return typeof contents === 'string' ? { contents, loader: 'ts' as const } : undefined;
      });
    },
  };
}

/** What a loaded `packages/ID/index.ts` is refused for, naming the file and the repair. */
export class PackageDirectoryRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageDirectoryRefusal';
  }
}

/** Refuses a package folder that is not named after the package it holds. */
export function refuseMisnamedPackageDirectory(directory: PackageDirectory, exported: unknown, root: string): void {
  const file = path.relative(root, directory.entry).split(path.sep).join('/');
  const id = (exported as { manifest?: { id?: unknown } }).manifest?.id;
  if (id !== directory.id) {
    throw new PackageDirectoryRefusal(
      `${file} declares manifest.id '${String(id)}', but a package's folder is named after its id. `
        + `Rename the folder to '${String(id)}', or set manifest.id to '${directory.id}'.`,
    );
  }
}
