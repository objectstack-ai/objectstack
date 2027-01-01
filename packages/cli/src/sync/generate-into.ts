// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] `os generate` into a syncable package.
 *
 * Such a package is no part of the project's config: its own `index.ts` holds
 * the namespace and the objects that a scaffold names, its folders are fixed,
 * a file has the name of what it holds, and what reads it is `os push`. So a
 * generated file is wired into `index.ts`, and is kept only when the package
 * passes the check of a push with the file in it.
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { findConfigPath } from '../utils/config.js';
import type { ProjectNamespace } from '../utils/project-namespace.js';
import { stackOf } from './package-source.js';
import { SyncStop, judgeLogicTypes, readLocalPackage, syncablePackages, type LocalPackage } from './session.js';
import { SYNCED_TYPES, SYNCED_TYPES_IN_WORDS, importOf, rowOf, type SyncedType } from './synced-types.js';
import { withBarrelLine } from './write-source.js';

export interface PackageToFill {
  local: LocalPackage;
  row: (typeof SYNCED_TYPES)[number];
  /** The package's `index.ts` read as the project whose namespace and objects a scaffold takes. */
  project: Extract<ProjectNamespace, { kind: 'loaded' }>;
  /** The folder of the type, from the project: `packages/ID/objects`. */
  dir: string;
}

/**
 * The syncable package a run writes into: the one `--package` names, or the
 * only one of a project that has no config. Undefined for any other run.
 * Throws {@link SyncStop} when the named one cannot take the type, or its own
 * files do not pass the check. One that was not named is left alone then, and
 * `passedOver` hears why, unless it just cannot hold the type.
 */
export async function packageToFill(
  projectRoot: string, type: string, asked: { package?: string; dir?: string }, passedOver: (id: string, stop: SyncStop) => void,
): Promise<PackageToFill | undefined> {
  const ids = syncablePackages(projectRoot);
  if (asked.package !== undefined) {
    if (asked.dir !== undefined) throw new SyncStop('--package and --dir each name a place: pass one of them', ['In a syncable package, each type has its own folder.']);
    if (!ids.includes(asked.package)) {
      throw new SyncStop(`this project has no syncable package '${asked.package}'`, [ids.length === 0 ? 'No folder in `packages/` declares `syncable: true`.' : `It has ${ids.sort().join(', ')}.`]);
    }
    return openPackage(projectRoot, asked.package, type);
  }
  if (asked.dir !== undefined || ids.length !== 1 || findConfigPath(projectRoot) || !SYNCED_TYPES.some((row) => row.type === type)) return undefined;
  try {
    return await openPackage(projectRoot, ids[0]!, type);
  } catch (error) {
    if (!(error instanceof SyncStop)) throw error;
    passedOver(ids[0]!, error);
    return undefined;
  }
}

/** The syncable package that a folder of the project lies in. */
export function syncablePackageAt(projectRoot: string, dir: string): string | undefined {
  const [top, inside] = relative(projectRoot, resolve(projectRoot, dir)).split(/[\\/]/);
  return top === 'packages' ? syncablePackages(projectRoot).find((id) => id === inside) : undefined;
}

async function openPackage(projectRoot: string, id: string, type: string): Promise<PackageToFill> {
  const row = SYNCED_TYPES.find((known) => known.type === type);
  if (!row) throw new SyncStop(`packages/${id} is a syncable package, which cannot hold a ${type}`, [`It holds ${SYNCED_TYPES_IN_WORDS} only. Generate the rest without --package, or in a package made in Studio.`]);
  const local = await readLocalPackage(projectRoot, id);
  const manifest = local.source!.manifest.value;
  return {
    local, row, dir: join('packages', id, row.folder),
    project: {
      kind: 'loaded', configPath: join(local.packageDir, 'index.ts'),
      namespace: typeof manifest.namespace === 'string' && manifest.namespace !== '' ? manifest.namespace : undefined,
      config: { ...stackOf(manifest, [...local.source!.docs.values()]), manifest },
    },
  };
}

/** The file of an item in its package: named for the item, not for what was typed. */
export const packageFileName = (type: SyncedType, itemName: string): string => `${itemName}${rowOf(type).ending}`;

/** A file to write into a package. */
export interface PackageFile {
  type: SyncedType;
  name: string;
  exportName: string;
  text: string;
}

/**
 * Write files into the package, export each from its folder and hand the folder
 * to `defineStack`. Resolves the files it made or changed. When the package
 * then fails the check of a push, everything is put back and the reason thrown.
 */
export async function fillPackage(local: LocalPackage, added: readonly PackageFile[]): Promise<Array<{ file: string; isNew: boolean }>> {
  const before = local.folder!;
  let after = before;
  for (const { type, name, exportName, text } of added) {
    const { folder } = rowOf(type);
    const path = `${folder}/${name}`;
    if (before.has(path)) {
      throw new SyncStop(`packages/${local.id}/${path} exists already`, type === 'view' ? ['It holds every list view of that object: add one to its `listViews`.'] : []);
    }
    after = withBarrelLine(local.reader, new Map(after).set(path, text), folder, exportName, name);
  }
  const changed = [...after].filter(([rel, text]) => before.get(rel) !== text);
  const at = (rel: string): string => join(local.packageDir, rel);
  for (const [rel, text] of changed) {
    mkdirSync(dirname(at(rel)), { recursive: true });
    writeFileSync(at(rel), text);
  }
  try {
    judgeLogicTypes(await readLocalPackage(local.projectRoot, local.id));
  } catch (error) {
    for (const [rel] of changed) {
      if (before.has(rel)) writeFileSync(at(rel), before.get(rel)!);
      else rmSync(at(rel), { force: true });
    }
    for (const folder of new Set(added.map(({ type }) => at(rowOf(type).folder)))) if (readdirSync(folder).length === 0) rmSync(folder, { recursive: true });
    throw error;
  }
  return changed.map(([rel]) => ({ file: `packages/${local.id}/${rel}`, isNew: !before.has(rel) }))
    .sort((a, b) => Number(b.isNew) - Number(a.isNew));
}

/** A scaffold that hands its literal to a `define…` helper, as the typed constant that a package's file is. */
export function inPackageForm(type: SyncedType, text: string): string {
  const { written } = rowOf(type);
  const [line, name, helper] = ('as' in written && /^export const (\w+) = (define\w+)\(\{$/m.exec(text)) || [];
  if (!('as' in written) || line === undefined) return text;
  return text.replace(new RegExp(`^import \\{ ${helper} \\} from '@objectstack/spec[a-z/]*';$`, 'm'), importOf(type))
    .replace(line, `export const ${name}: ${written.as} = {`).replace(/\}\);\n$/, '};\n');
}
