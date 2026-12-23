// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * #42813: the packages a list or record page is drawn with carry no spec
 * schema graph.
 *
 * Every object list and record page downloads these packages before its first
 * paint. A bundler follows a static import whether or not anything calls what
 * it names, so one constant read from `@objectstack/spec/ui` puts the whole
 * schema graph there: that is what made both pages slower than in 19.0.0.
 * A value comes from `@objectstack/spec/browser-safe`; a schema comes from the
 * package's own `src/spec*Schemas.ts`, which is only ever loaded with
 * `import()` and has a chunk of its own in `vite.config.ts`.
 */
const UI = resolve(import.meta.dirname, '../../../..');
const PACKAGES = ['plugin-detail', 'plugin-form', 'plugin-grid', 'plugin-list', 'plugin-view'] as const;
const SCHEMAS_MODULE_RE = /^src\/spec[A-Za-z]*Schemas\.ts$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return /^(__tests__|__fixtures__|node_modules|dist)$/.test(entry.name) ? [] : sources(file);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec|stories|d)\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

/** The modules a file imports or re-exports as values (type-only forms are erased). */
function valueImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false);
  const out: string[] = [];
  for (const st of source.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const clause = st.importClause;
      if (clause?.isTypeOnly) continue;
      const named = clause?.namedBindings;
      if (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.every((el) => el.isTypeOnly)) continue;
      out.push(st.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      if (st.isTypeOnly) continue;
      const clause = st.exportClause;
      if (clause && ts.isNamedExports(clause) && clause.elements.every((el) => el.isTypeOnly)) continue;
      out.push(st.moduleSpecifier.text);
    }
  }
  return out;
}

const isSchemaEntry = (specifier: string) =>
  /^@objectstack\/spec(\/|$)/.test(specifier) && specifier !== '@objectstack/spec/browser-safe';

describe.each(PACKAGES)('%s, on every list and record page (#42813)', (name) => {
  const root = resolve(UI, 'packages', name);
  const files = sources(resolve(root, 'src')).map((file) => ({ path: relative(root, file).replace(/\\/g, '/'), imports: valueImports(file) }));

  it('reads no value from a spec entry that holds schemas, outside its own lazily loaded schema module', () => {
    // The walk is real: the package has source, and the entry it may read is seen where it is read.
    expect(files.length).toBeGreaterThan(3);
    const refused = files
      .filter(({ path }) => !SCHEMAS_MODULE_RE.test(path))
      .flatMap(({ path, imports }) => imports.filter(isSchemaEntry).map((specifier) => `${path} imports ${specifier}`));
    expect(refused).toEqual([]);
  });

  it('imports its schema module only with `import()`', () => {
    const statically = files.flatMap(({ path, imports }) =>
      imports.filter((specifier) => /(^|\/)spec[A-Za-z]*Schemas(\.js|\.ts)?$/.test(specifier) && !/^\.\/?loadSpec/.test(specifier)).map((specifier) => `${path} imports ${specifier}`));
    expect(statically).toEqual([]);
  });
});

describe('the detector (#42813)', () => {
  it('sees a value import of a schema entry, and passes a type-only one', () => {
    const schemas = resolve(UI, 'packages/plugin-grid/src/specUiSchemas.ts');
    expect(valueImports(schemas).filter(isSchemaEntry)).toEqual(['@objectstack/spec/ui']);
    const typesOnly = resolve(UI, 'packages/plugin-grid/src/useGroupedData.ts');
    expect(readFileSync(typesOnly, 'utf8')).toContain("import type { ListViewGroupHeaderRow } from '@objectstack/spec/ui';");
    expect(valueImports(typesOnly).filter(isSchemaEntry)).toEqual([]);
  });
});

describe('the lazy chunks take the spec schemas before any page chunk can (#42813)', () => {
  const config = readFileSync(resolve(UI, 'apps/console/vite.config.ts'), 'utf8');
  const group = (name: string) => {
    const line = config.split('\n').find((l) => l.includes(`{ name: '${name}',`));
    expect(line, `vite.config.ts declares no one-line group named ${name}`).toBeDefined();
    return { line: line as string, priority: Number(/priority: (\d+)/.exec(line as string)?.[1]) };
  };

  it('`vendor-objectstack-lazy` outranks every lazy tail, and is split by the `import()`s that reach each module', () => {
    const lazy = group('vendor-objectstack-lazy');
    expect(lazy.line).toContain('entriesAware: true');
    for (const tail of ['framework-lazy', 'ui-components-lazy', 'infrastructure-lazy', 'plugin-grid']) {
      expect(lazy.priority, tail).toBeGreaterThan(group(tail).priority);
    }
    expect(group('framework-lazy').line).toContain('entriesAware: true');
  });
});
