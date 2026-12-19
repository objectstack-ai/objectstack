// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * #40029 batch 11 — the main entry's import graph names no zod-bearing
 * `@objectstack/spec` subpath.
 *
 * A static import is an edge a browser bundle follows whether or not anything
 * calls the function behind it: the console build kept `@objectstack/spec/data`
 * and `@objectstack/spec/security`, and zod's schema graph with them, on every
 * page load because this entry imported `CurrencyConfigSchema` and
 * `EffectiveObjectPermissionSchema`, while nothing on that load called
 * `inferFormulaReturn` or `toEvalPermissions`. Those two now ship as their own
 * entries (`./formula-return`, `./eval-permissions`), and this test walks the
 * value imports reachable from `src/index.ts` so the edge cannot come back.
 *
 * What the main entry may import from spec: `@objectstack/spec/browser-safe`
 * (the zod-free entry) and the bare `@objectstack/spec`, which `normalize.ts`
 * and `seed-eval.ts` read `ExpressionSchema` from; every first-load host
 * already loads that one through its own readers. Any other subpath, or `zod`
 * itself, is refused here.
 */

const SRC = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(SRC, '..');

const ALLOWED_SPEC = new Set(['@objectstack/spec', '@objectstack/spec/browser-safe']);

/** The module specifiers a file imports or re-exports AS VALUES (type-only forms are erased). */
function valueSpecifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const st of source.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const clause = st.importClause;
      if (!clause) {
        out.push(st.moduleSpecifier.text); // a side-effect import is an edge too
        continue;
      }
      if (clause.isTypeOnly) continue;
      const named = clause.namedBindings;
      const valueNamed =
        named === undefined
          ? false
          : ts.isNamespaceImport(named) || named.elements.some((el) => !el.isTypeOnly);
      if (clause.name || valueNamed) out.push(st.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      if (st.isTypeOnly) continue;
      const clause = st.exportClause;
      if (clause && ts.isNamedExports(clause) && clause.elements.every((el) => el.isTypeOnly)) continue;
      out.push(st.moduleSpecifier.text);
    }
  }
  return out;
}

function resolveRelative(from: string, spec: string): string {
  const base = resolve(dirname(from), spec);
  return base.endsWith('.ts') ? base : `${base.replace(/\.js$/, '')}.ts`;
}

/** Every module reachable from `entry` through value imports, and the packages they import. */
function walk(entry: string): { modules: Set<string>; external: Map<string, string[]> } {
  const modules = new Set<string>();
  const external = new Map<string, string[]>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (modules.has(file)) continue;
    modules.add(file);
    for (const spec of valueSpecifiers(file)) {
      if (spec.startsWith('.')) {
        queue.push(resolveRelative(file, spec));
      } else {
        external.set(spec, [...(external.get(spec) ?? []), file.slice(SRC.length + 1)]);
      }
    }
  }
  return { modules, external };
}

describe('formula main entry: no zod-bearing spec subpath on its import graph (#40029)', () => {
  const { modules, external } = walk(resolve(SRC, 'index.ts'));

  it('walks the whole engine, not a stub (counter-probe)', () => {
    // A walker that stops at the entry would pass every assertion below.
    expect(modules.has(resolve(SRC, 'cel-engine.ts'))).toBe(true);
    expect(modules.has(resolve(SRC, 'validate.ts'))).toBe(true);
    expect(modules.has(resolve(SRC, 'normalize.ts'))).toBe(true);
    expect([...external.keys()]).toContain('@objectstack/spec/browser-safe');
  });

  it('imports no @objectstack/spec subpath but browser-safe and the bare entry, and no zod', () => {
    const refused = [...external.entries()]
      .filter(([spec]) => (spec.startsWith('@objectstack/spec') && !ALLOWED_SPEC.has(spec)) || /^zod(\/|$)/.test(spec))
      .map(([spec, by]) => `${spec} (imported by ${by.join(', ')})`);
    expect(refused).toEqual([]);
  });

  it('does not reach the two schema-bound entries', () => {
    expect(modules.has(resolve(SRC, 'eval-permissions.ts'))).toBe(false);
    expect(modules.has(resolve(SRC, 'formula-return.ts'))).toBe(false);
  });

  it('the detector sees a value edge and ignores a type-only one', () => {
    // eval-permissions.ts imports the schema as a value and `./types` as a type.
    const specs = valueSpecifiers(resolve(SRC, 'eval-permissions.ts'));
    expect(specs).toContain('@objectstack/spec/security');
    expect(specs).not.toContain('./types');
  });
});

describe('formula entries: published, built, and sharing one engine (#40029)', () => {
  const manifest = JSON.parse(readFileSync(resolve(PKG, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
  };
  const tsupText = readFileSync(resolve(PKG, 'tsup.config.ts'), 'utf8');

  it.each([
    ['./eval-permissions', 'src/eval-permissions.ts'],
    ['./formula-return', 'src/formula-return.ts'],
  ])('%s is exported and built from %s', (subpath, entry) => {
    expect(Object.keys(manifest.exports)).toContain(subpath);
    expect(tsupText).toContain(`'${entry}'`);
  });

  it('builds with splitting on, so the entries share one CEL engine instead of each carrying a copy', () => {
    expect(tsupText).toMatch(/^\s*splitting:\s*true,/m);
  });
});
