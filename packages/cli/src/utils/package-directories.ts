// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The project's own packages: every `packages/ID/index.ts` beside the config
 * that ends in `export default defineStack({ manifest: { id: 'ID', … } })` is
 * part of the project with no line in `objectstack.config.ts`.
 *
 * Read at the one place a config is bundled (`bundleConfigModule`), so
 * `os build`, `os validate`, `os dev` and `os serve` all see one project. The
 * packages are composed ahead of the config's own stack with
 * `manifest: 'preserve'`: each keeps its id, and the project keeps its own as
 * the artifact's identity.
 *
 * What the entry declares is read from its text, before anything in it runs: a
 * project that has a folder there for a reason of its own keeps building as it
 * did, with none of that folder's code evaluated. A folder whose name is no
 * package id (`packages/web`) is not looked at, a file the config already
 * imports is not read twice, and a project with no such folder loads exactly as
 * it did.
 */

import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { Plugin } from 'esbuild';
import ts from 'typescript';
import { MANIFEST_ID_PATTERN } from '@objectstack/spec/kernel';
import { exportedExpression, importsName, parseSource, propertyKey, unwrapExpression } from '../studio-files/literal-source.js';

/** Where a project keeps its packages, relative to its config. */
export const PACKAGES_DIRECTORY = 'packages';

/**
 * Files as they would be, not as they are: absolute path → contents, `null` for
 * a file that would be gone. How the build judges a Studio publish before one
 * file is written (`src/studio-files/`).
 */
export type FileOverlay = Readonly<Record<string, string | null>>;

/** The overlay in `file`, as `os dev --studio-files` wrote it for its compile. Unreadable is a throw: judging the files on disk instead would answer for another program. */
export function readFileOverlay(file: string): FileOverlay {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as FileOverlay;
}

/** One folder of `packages/` named like a package, with an `index.ts`. */
export interface PackageDirectory {
  readonly id: string;
  readonly entry: string;
  /** The package id its `index.ts` declares; `undefined` when its text declares none. */
  readonly declares: string | undefined;
  /** Whether the overlay changes a file of this folder: a Studio publish into it is being judged. */
  readonly pending: boolean;
}

/** Every `packages/ID/index.ts` of the project at `root`, in id order, whatever it holds. */
export function packageDirectoriesOf(root: string, overlay?: FileOverlay): PackageDirectory[] {
  const packagesRoot = path.join(root, PACKAGES_DIRECTORY);
  const names = new Set<string>();
  const pending = new Set<string>();
  try {
    for (const entry of fs.readdirSync(packagesRoot, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isSymbolicLink()) names.add(entry.name);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
  }
  for (const file of Object.keys(overlay ?? {})) {
    const relative = path.relative(packagesRoot, file);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) pending.add(relative.split(path.sep)[0]!);
  }
  const textOf = (entry: string): string | undefined => {
    const over = overlay?.[entry];
    if (over !== undefined) return over ?? undefined;
    return fs.statSync(entry, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(entry, 'utf8') : undefined;
  };
  return [...new Set([...names, ...pending])]
    .filter((name) => MANIFEST_ID_PATTERN.test(name))
    .sort()
    .flatMap((id) => {
      const entry = path.join(packagesRoot, id, 'index.ts');
      const text = textOf(entry);
      return text === undefined ? [] : [{ id, entry, declares: declaredPackageId(entry, text), pending: pending.has(id) }];
    });
}

/** The folders that are packages of the project: each declares the id it is named after. */
export function projectPackagesOf(root: string): PackageDirectory[] {
  return packageDirectoriesOf(root).filter((directory) => directory.declares === directory.id);
}

/**
 * The id in `export default defineStack({ manifest: { id: '…' } })`, read from
 * the text and never by running it. `defineStack` is the one imported from
 * `@objectstack/spec`, and the id is written there as a plain string.
 */
export function declaredPackageId(file: string, text: string): string | undefined {
  const source = parseSource(file, text);
  const exported = exportedExpression(source, 'default');
  const call = exported && unwrapExpression(exported);
  if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.arguments.length !== 1) return undefined;
  if (!importsName(source, '@objectstack/spec', 'defineStack', call.expression.text)) return undefined;
  const manifest = valueOf(call.arguments[0]!, 'manifest');
  const id = manifest && valueOf(manifest, 'id');
  return id && ts.isStringLiteralLike(id) ? id.text : undefined;
}

function valueOf(node: ts.Expression, key: string): ts.Expression | undefined {
  const literal = unwrapExpression(node);
  if (!ts.isObjectLiteralExpression(literal)) return undefined;
  const property = literal.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propertyKey(p.name) === key);
  return property && unwrapExpression(property.initializer);
}

const FOLDERS_NOTE = 'Loaded with no import in ';

/** What `os build` says of the folders it loaded that the config does not import: nothing in the config says they are there. */
export function packageFoldersNote(configFile: string, folders: readonly string[]): string {
  return `${FOLDERS_NOTE}${configFile}: ${folders.join(', ')}. To leave one out, rename its folder.`;
}

/** {@link packageFoldersNote} in what a compile printed, for `os dev`, which keeps the rest of a passing compile's output to itself. */
export function packageFoldersNoteIn(output: string): string | undefined {
  const line = stripVTControlCharacters(output).split('\n').find((l) => l.includes(FOLDERS_NOTE));
  return line?.slice(line.indexOf(FOLDERS_NOTE)).trimEnd();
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

/** A Studio publish the loader refuses, naming the file and the repair. */
export class PackageDirectoryRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageDirectoryRefusal';
  }
}

/** Why a folder named like a package is not part of the project, naming the file and the repair. */
export function notAPackage(directory: PackageDirectory, declares: unknown = directory.declares): string {
  const file = `${PACKAGES_DIRECTORY}/${directory.id}/index.ts`;
  return typeof declares === 'string' && declares !== directory.id
    ? `${file} declares manifest.id '${declares}', but a package's folder is named after its id. `
      + `Rename the folder to '${declares}', or set manifest.id to '${directory.id}'.`
    : `${file} does not end in \`export default defineStack({ manifest: { id: '${directory.id}', … } })\`, `
      + 'with the id written there.';
}
