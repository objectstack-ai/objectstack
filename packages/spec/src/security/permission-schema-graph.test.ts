// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * #42813: the permission schemas do not carry the object, field, action and
 * view schemas with them.
 *
 * The console parses its permission answer (`EffectiveObjectPermissionSchema`)
 * before it draws any page, so everything `permission.zod.ts` imports as a
 * value is downloaded in front of the first screen. One import of
 * `data/object.zod.ts`, for the API operation enum, put 135 modules there; the
 * enum now has a module of its own. This walks the value imports so an edge
 * back to that graph cannot return unseen.
 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The relative module specifiers a file imports or re-exports as values (type-only forms are erased). */
function relativeValueImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const st of source.statements) {
    if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st))) continue;
    if (!st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier) || !st.moduleSpecifier.text.startsWith('.')) continue;
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      if (clause?.isTypeOnly) continue;
      const named = clause?.namedBindings;
      if (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.every((el) => el.isTypeOnly)) continue;
    } else {
      if (st.isTypeOnly) continue;
      const clause = st.exportClause;
      if (clause && ts.isNamedExports(clause) && clause.elements.every((el) => el.isTypeOnly)) continue;
    }
    const base = resolve(dirname(file), st.moduleSpecifier.text.replace(/\.js$/, ''));
    const target = [`${base}.ts`, resolve(base, 'index.ts')].find((candidate) => existsSync(candidate));
    if (!target) throw new Error(`${file}: cannot resolve ${st.moduleSpecifier.text}`);
    out.push(target);
  }
  return out;
}

function reachableFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [resolve(SRC, entry)];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...relativeValueImports(file));
  }
  return new Set([...seen].map((file) => file.slice(SRC.length + 1).replace(/\\/g, '/')));
}

const HEAVY = ['data/object.zod.ts', 'data/field.zod.ts', 'ui/action.zod.ts', 'ui/view.zod.ts'];

describe('security/permission.zod.ts import graph (#42813)', () => {
  it('reaches none of the object, field, action and view schemas', () => {
    const reached = reachableFrom('security/permission.zod.ts');
    // The walk is real: it followed the enum's own module and what that reads.
    expect(reached).toContain('data/api-operation.zod.ts');
    expect(reached).toContain('data/api-operation-vocabulary.ts');
    expect(HEAVY.filter((module) => reached.has(module))).toEqual([]);
  });

  it('counter-probe: the same walk finds all four from the object schema', () => {
    const reached = reachableFrom('data/object.zod.ts');
    expect(HEAVY.filter((module) => !reached.has(module))).toEqual([]);
  });
});
