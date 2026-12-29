/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The value names `@objectstack/spec/browser-safe` serves, read from its source, and for every other spec entry
 * the ones it serves as the same declaration: the input of `eslint.config.js`'s browser-safe import guard, which
 * keeps ui code from reaching a schema barrel (and zod) for a helper the zod-free entry already serves.
 * Derived, never copied, so a name added to the entry is held the day it lands; any shape it cannot read throws.
 * Why: objectstack-ai/objectstack#40029.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** `packages/spec` of this repository, located from this file. */
export const SPEC_ROOT = fileURLToPath(new URL('../../packages/spec', import.meta.url));

/** The entry whose names the guard holds. */
export const BROWSER_SAFE_ENTRY = '@objectstack/spec/browser-safe';

const SPEC_PACKAGE = '@objectstack/spec';

/**
 * Each JS entry of the spec package, mapped to its source file
 * (`./data` -> `src/data/index.ts`, `.` -> `src/index.ts`), the mapping spec's
 * `tsup.config.ts` builds them by. A JSON or `package.json` entry is not code
 * and is skipped.
 *
 * @param {string} specRoot
 * @returns {Map<string, string>} entry specifier -> absolute source path
 */
export function specEntrySources(specRoot = SPEC_ROOT) {
  const manifest = JSON.parse(fs.readFileSync(path.join(specRoot, 'package.json'), 'utf8'));
  const entries = new Map();
  for (const key of Object.keys(manifest.exports ?? {})) {
    if (key.endsWith('.json')) continue;
    const sub = key === '.' ? '' : key.replace(/^\.\//, '');
    const file = path.join(specRoot, 'src', sub, 'index.ts');
    if (!fs.existsSync(file)) {
      throw new Error(
        `browser-safe-value-names: ${SPEC_PACKAGE}'s exports map names "${key}", but ${file} does not exist. ` +
          'This reader maps an entry "./<x>" to "src/<x>/index.ts"; teach it the new layout.',
      );
    }
    entries.set(sub ? `${SPEC_PACKAGE}/${sub}` : SPEC_PACKAGE, file);
  }
  if (!entries.has(BROWSER_SAFE_ENTRY)) {
    throw new Error(`browser-safe-value-names: ${SPEC_PACKAGE}'s exports map has no "./browser-safe" entry.`);
  }
  return entries;
}

/**
 * The value names `browser-safe/index.ts` re-exports, sorted.
 *
 * @param {string} specRoot
 * @returns {string[]}
 */
export function browserSafeValueNames(specRoot = SPEC_ROOT) {
  const file = specEntrySources(specRoot).get(BROWSER_SAFE_ENTRY);
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = new Set();
  for (const statement of source.statements) {
    const reExport =
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause);
    if (!reExport) {
      // The entry's contract is "re-exports only, never a second declaration".
      // Anything else is a shape this reader would misread, so it refuses.
      const { line } = source.getLineAndCharacterOfPosition(statement.getStart(source));
      throw new Error(
        `browser-safe-value-names: ${path.relative(specRoot, file)}:${line + 1} is not a named re-export ` +
          '(`export { a } from "..."`). The entry re-exports only; teach this reader the new shape before adding one.',
      );
    }
    if (statement.isTypeOnly) continue;
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly) continue;
      names.add(element.name.text);
    }
  }
  if (names.size === 0) {
    throw new Error(`browser-safe-value-names: read no value name from ${file}; the guard would hold nothing.`);
  }
  return [...names].sort();
}

const homesCache = new Map();

/**
 * For each other spec entry that serves at least one browser-safe value name
 * as the SAME declaration, those names, sorted. Entries serving none are left
 * out. Computed once per process and spec root.
 *
 * @param {string} specRoot
 * @returns {Map<string, string[]>} entry specifier -> names
 */
export function browserSafeNamesByEntry(specRoot = SPEC_ROOT) {
  const cached = homesCache.get(specRoot);
  if (cached) return cached;

  const entries = specEntrySources(specRoot);
  const names = browserSafeValueNames(specRoot);

  const options = {
    noEmit: true,
    noLib: true,
    types: [],
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  // Relative specifiers only: spec's own source is the whole question, and
  // leaving `zod` and friends unresolved keeps node_modules out of the parse.
  host.resolveModuleNameLiterals = (literals, containingFile) =>
    literals.map((literal) =>
      literal.text.startsWith('.')
        ? ts.resolveModuleName(literal.text, containingFile, options, host)
        : { resolvedModule: undefined },
    );
  const program = ts.createProgram([...entries.values()], options, host);
  const checker = program.getTypeChecker();

  /** @param {string} file */
  const resolvedExports = (file) => {
    const sourceFile = program.getSourceFile(file);
    const moduleSymbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
    if (!moduleSymbol) throw new Error(`browser-safe-value-names: the checker could not read ${file} as a module.`);
    const out = new Map();
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      out.set(symbol.name, symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
    }
    return out;
  };

  const served = resolvedExports(entries.get(BROWSER_SAFE_ENTRY));
  const result = new Map();
  for (const [entry, file] of entries) {
    if (entry === BROWSER_SAFE_ENTRY) continue;
    const exports = resolvedExports(file);
    const hits = names.filter((name) => served.has(name) && exports.get(name) === served.get(name));
    if (hits.length > 0) result.set(entry, hits);
  }
  if (result.size === 0) {
    throw new Error(
      'browser-safe-value-names: no other spec entry serves any browser-safe name as the same declaration. ' +
        'Every name is a re-export from a home entry, so the resolution itself has stopped working.',
    );
  }
  homesCache.set(specRoot, result);
  return result;
}

/**
 * The `paths` entries for ESLint's `no-restricted-imports`, one per spec entry
 * that serves a browser-safe value name. `allowTypeImports` is per ENTRY in
 * ESLint's core rule, and covers `import type { X }` and an inline
 * `import { type X }` specifier alike, so a type-only import is never flagged
 * and a sibling entry on the same path (with its own rules for types) keeps
 * them.
 *
 * @param {string} specRoot
 */
export function browserSafeRestrictedImportPaths(specRoot = SPEC_ROOT) {
  return [...browserSafeNamesByEntry(specRoot)].map(([name, importNames]) => ({
    name,
    importNames,
    allowTypeImports: true,
    message:
      `Import it from '${BROWSER_SAFE_ENTRY}' instead: that entry serves the same object without a schema in ` +
      `its module graph. This entry's barrel reaches the schema graph and zod, so importing a plain helper ` +
      `from it puts those bytes back on the console's first load. A type-only import costs no bytes and is fine.`,
  }));
}
