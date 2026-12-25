// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * sql-driver-source-exports -- call what a workspace TypeScript module exports,
 * read from its SOURCE, with nothing built.
 *
 * The lint job installs and does not build, so a gate there cannot import
 * `@objectstack/driver-sql`: its `exports` point at `dist/`. Without this, a gate
 * that needs an answer the driver computes (which indexes schema sync adds on
 * its own, how wide a column is) has to copy the rule, and the copy drifts.
 *
 * {@link sourceExports} returns an object whose members are the module's own
 * exports. A module is transpiled and evaluated when a member of it is first
 * read, and never before: evaluating the whole of `@objectstack/spec/data` for
 * one predicate costs four seconds, and the driver's `index.ts` cannot be
 * evaluated as a script at all.
 *
 *   - a relative specifier reads the `.ts` file beside the importer;
 *   - `@objectstack/<pkg>[/<subpath>]` reads `packages/<pkg>/src/[<subpath>/]index.ts`;
 *   - a barrel (a module that re-exports) is never evaluated for a name it only
 *     passes on: the name is looked up in the module that declares it;
 *   - anything else (a node builtin, an installed package) is a real `require`
 *     from the importing file.
 *
 * A name no module declares, or a module that is not there, THROWS. An answer of
 * `undefined` would read as "the driver adds nothing", which is the silent pass
 * a gate must not report.
 *
 * ## Inert on import
 *
 * No CLI and no top-level statement that runs anything but the `typescript`
 * load, per `check:entry-guard`. Its tests are the `the driver's own answers`
 * battery of `check-keyed-text-bounds.mjs --self-test`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { requireDefaultExport } from './import-prerequisite.mjs';
import { parseSourceFile } from './ts-parse.mjs';

const ts = await requireDefaultExport('typescript', () => import('typescript'), import.meta.url);

const WORKSPACE = /^@objectstack\/([^/]+)(?:\/(.+))?$/;

/**
 * @param {string} rootDir  the repository root to read
 * @returns {(path: string) => Record<string, any>}  a reader over one shared
 *   module cache; `path` is repo-relative
 */
export function sourceExports(rootDir) {
  const root = resolve(rootDir);
  /** file -> its evaluated `module.exports` */
  const evaluated = new Map();
  /** file -> { declared: Set, named: Map<exported, {from, name}>, stars: string[] } */
  const surfaces = new Map();
  /** file -> the lazy view handed to importers */
  const views = new Map();

  const resolveSource = (specifier, importer) => {
    const workspace = WORKSPACE.exec(specifier);
    if (workspace !== null) return join(root, 'packages', workspace[1], 'src', workspace[2] ?? '', 'index.ts');
    if (!specifier.startsWith('.')) return null;
    const base = join(dirname(importer), specifier).replace(/\.js$/, '');
    const hit = [`${base}.ts`, join(base, 'index.ts')].find((candidate) => existsSync(candidate));
    if (hit === undefined) throw new Error(`${importer} imports '${specifier}', and no TypeScript source stands there`);
    return hit;
  };

  const surfaceOf = (file) => {
    const known = surfaces.get(file);
    if (known !== undefined) return known;
    const surface = { declared: new Set(), named: new Map(), stars: [] };
    surfaces.set(file, surface);
    for (const s of parseSourceFile(file, readFileSync(file, 'utf8')).statements) {
      if (ts.isExportDeclaration(s)) {
        if (s.isTypeOnly) continue;
        const from = s.moduleSpecifier === undefined ? null : resolveSource(s.moduleSpecifier.text, file);
        if (s.exportClause === undefined) { if (from !== null) surface.stars.push(from); continue; }
        if (!ts.isNamedExports(s.exportClause)) { surface.declared.add(s.exportClause.name.text); continue; }
        for (const e of s.exportClause.elements) {
          if (e.isTypeOnly) continue;
          if (from === null) surface.declared.add(e.name.text);
          else surface.named.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
        }
        continue;
      }
      if (!s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) surface.declared.add(d.name.text);
      } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) && s.name) {
        surface.declared.add(s.name.text);
      }
    }
    return surface;
  };

  /** The module that DECLARES `name`, followed through re-exports, or null. */
  const declarationOf = (file, name, visited = new Set()) => {
    if (visited.has(`${file}\0${name}`)) return null;
    visited.add(`${file}\0${name}`);
    const surface = surfaceOf(file);
    if (surface.declared.has(name)) return { file, name };
    const passed = surface.named.get(name);
    if (passed !== undefined) return declarationOf(passed.from, passed.name, visited);
    for (const star of surface.stars) {
      const hit = declarationOf(star, name, visited);
      if (hit !== null) return hit;
    }
    return null;
  };

  const evaluate = (file) => {
    const known = evaluated.get(file);
    if (known !== undefined) return known.exports;
    const module = { exports: {} };
    evaluated.set(file, module); // before the body runs, so an import cycle sees the partial module, as in Node
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const installed = createRequire(file);
    const require = (specifier) => {
      const source = resolveSource(specifier, file);
      return source === null ? installed(specifier) : view(source);
    };
    new Function('module', 'exports', 'require', '__filename', '__dirname', `${outputText}\n//# sourceURL=${file}`)(
      module, module.exports, require, file, dirname(file),
    );
    return module.exports;
  };

  function view(file) {
    const known = views.get(file);
    if (known !== undefined) return known;
    if (!existsSync(file)) throw new Error(`no TypeScript source at ${file}`);
    const made = new Proxy({}, {
      get(_target, name) {
        if (name === '__esModule') return true;
        if (typeof name === 'symbol') return undefined;
        const at = declarationOf(file, name);
        if (at === null) throw new Error(`${file} exports no value named '${name}'`);
        return evaluate(at.file)[at.name];
      },
    });
    views.set(file, made);
    return made;
  }

  return (path) => view(join(root, path));
}
