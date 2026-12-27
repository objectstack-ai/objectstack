// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { findConfigPath } from './config.js';
import { metadataFileInfix } from './metadata-file-name.js';

/**
 * One metadata file the config's module graph never reached. The shape is
 * `os lint`'s issue, so all three authoring commands report the same record.
 */
export interface UnloadedMetadataFile {
  severity: 'warning';
  rule: 'metadata-file-not-loaded';
  message: string;
  /** The file, relative to the config's directory, `/`-separated. */
  path: string;
}

/** Directories under `src` that hold no metadata of this project. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  'test',
  'tests',
  '__tests__',
  '__mocks__',
  '__fixtures__',
]);

function realPath(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

/** A directory with its own config or manifest is another project's source. */
function isNestedProject(dir: string): boolean {
  return findConfigPath(dir) !== null || fs.existsSync(path.join(dir, 'package.json'));
}

/**
 * The files under the project's `src` that are named as metadata
 * (`NAME.object.ts`, `NAME.hook.ts`, …) and that loading the config never read.
 *
 * A code project's metadata reaches the stack through imports alone: a file its
 * folder's `index.ts` does not export is in no bundle, so the object, hook or
 * permission set in it does not exist at run time, and `tsc` has nothing to
 * say. The suffixes are the registry's own `filePatterns`, and the loaded files
 * are the bundler's own list (`LoadedConfig.loadedFiles`), so neither is
 * spelled a second time here.
 *
 * Bounds:
 *  - a file that IS imported, but whose definition never reaches the stack
 *    (imported for a constant, say), is loaded and stays silent;
 *  - TypeScript files only. The registry also names `.yml` and `.json`
 *    patterns, but such a file can be read from disk by code, which the
 *    bundler's list cannot show.
 *
 * @param configPath absolute path of the config that was loaded
 * @param loadedFiles `LoadedConfig.loadedFiles` from the same load
 */
export function findUnloadedMetadataFiles(
  configPath: string,
  loadedFiles: readonly string[],
): UnloadedMetadataFile[] {
  const typeBySuffix = new Map<string, string>();
  for (const { type } of DEFAULT_METADATA_TYPE_REGISTRY) {
    const infix = metadataFileInfix(type);
    if (infix !== null) typeBySuffix.set(`.${infix}.ts`, type);
  }

  const root = path.dirname(configPath);
  const loaded = new Set(loadedFiles.map(realPath));
  const rows: UnloadedMetadataFile[] = [];

  const walk = (dir: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name) || isNestedProject(full)) continue;
        walk(full);
        continue;
      }
      const type = typeBySuffix.get(/\.[^.]+\.ts$/.exec(entry.name)?.[0] ?? '');
      if (type === undefined || loaded.has(realPath(full))) continue;
      rows.push({
        severity: 'warning',
        rule: 'metadata-file-not-loaded',
        message:
          `named as ${type} metadata, but ${path.basename(configPath)} does not load it, so nothing in the stack `
          + 'comes from this file — export it from the index.ts the config imports, or delete it',
        path: path.relative(root, full).split(path.sep).join('/'),
      });
    }
  };

  const src = path.join(root, 'src');
  if (fs.existsSync(src) && fs.statSync(src).isDirectory()) walk(src);
  return rows;
}
