/**
 * The `grid-range` namespace (`grid.range.*`, what a list says of a paste or a
 * clear, objectstack#45404): its shape, and how it sits beside the packs — the
 * properties `grid-import-namespace.test.ts` holds for the import wizard.
 *
 *   1. LAZY BY CONSTRUCTION. One literal `import()` per catalogue, nothing else.
 *   2. ONE HOME. Every catalogue holds exactly `grid.range`; no pack holds it,
 *      and the rest of `grid` is in every pack.
 *   3. THE ALL-PACKS DOOR IS COMPLETE; the package entry's `en` is the resident
 *      pack alone.
 *   4. THE LOADER refuses a language it ships nothing for, and memoises.
 *
 * What a person sees while it loads is plugin-grid's
 * `gridRangeNamespace.test.tsx`'s.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { en as entryEn } from '../index.js';
import { BUILT_IN_LANGUAGE_CODES } from '../locales/registry.js';
import { builtInLocales } from '../locales/index.js';
import enPack from '../locales/en.js';
import zhHansPack from '../locales/zh-Hans.js';
import zhHantPack from '../locales/zh-Hant.js';
import jaPack from '../locales/ja.js';
import koPack from '../locales/ko.js';
import dePack from '../locales/de.js';
import frPack from '../locales/fr.js';
import esPack from '../locales/es.js';
import ptBrPack from '../locales/pt-BR.js';
import ruPack from '../locales/ru.js';
import arPack from '../locales/ar.js';
import enNs from '../namespaces/grid-range/en.js';
import zhHansNs from '../namespaces/grid-range/zh-Hans.js';
import zhHantNs from '../namespaces/grid-range/zh-Hant.js';
import jaNs from '../namespaces/grid-range/ja.js';
import koNs from '../namespaces/grid-range/ko.js';
import deNs from '../namespaces/grid-range/de.js';
import frNs from '../namespaces/grid-range/fr.js';
import esNs from '../namespaces/grid-range/es.js';
import ptBrNs from '../namespaces/grid-range/pt-BR.js';
import ruNs from '../namespaces/grid-range/ru.js';
import arNs from '../namespaces/grid-range/ar.js';
import {
  GRID_RANGE_LANGUAGE_CODES,
  GRID_RANGE_NAMESPACE_GROUPS,
  GRID_RANGE_NAMESPACE_PROBE_KEY,
  isGridRangeCatalogueLoaded,
  loadGridRangeCatalogue,
} from '../namespaces/grid-range/index.js';

/** The one group the catalogues hold. */
const GROUP = 'grid.range';

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'grid-range', 'index.ts');

type Tree = Record<string, unknown>;
const PACKS: Record<string, Tree> = {
  en: enPack, 'zh-Hans': zhHansPack, 'zh-Hant': zhHantPack, ja: jaPack, ko: koPack, de: dePack,
  fr: frPack, es: esPack, 'pt-BR': ptBrPack, ru: ruPack, ar: arPack,
};
const CATALOGUES: Record<string, Tree> = {
  en: enNs, 'zh-Hans': zhHansNs, 'zh-Hant': zhHantNs, ja: jaNs, ko: koNs, de: deNs,
  fr: frNs, es: esNs, 'pt-BR': ptBrNs, ru: ruNs, ar: arNs,
};

function leaves(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

function lookup(tree: unknown, path: string): unknown {
  let node: unknown = tree;
  for (const segment of path.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.prototype.hasOwnProperty.call(node, segment)) return undefined;
    node = (node as Tree)[segment];
  }
  return node;
}

describe('grid-range namespace — lazy by construction', () => {
  const source = readFileSync(INDEX_PATH, 'utf8');
  const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true);
  const staticSpecifiers: string[] = [];
  const dynamicSpecifiers: string[] = [];
  const nonLiteralImports: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      staticSpecifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) dynamicSpecifiers.push(arg.text);
      else nonLiteralImports.push(node.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  it('imports one literal `import()` per catalogue, one catalogue per built-in language', () => {
    expect([...dynamicSpecifiers].sort()).toEqual(BUILT_IN_LANGUAGE_CODES.map((code) => `./${code}.js`).sort());
    expect(nonLiteralImports).toEqual([]);
  });

  it('statically imports no catalogue, and builds on the one pack-namespace loader', () => {
    expect(staticSpecifiers.filter((s) => /^\.\/[a-z]{2}(?:-[A-Za-z]+)?\.js$/.test(s))).toEqual([]);
    // Lit control, and the "no second loader" half: the runtime is the shared one.
    expect(staticSpecifiers).toContain('../packNamespace.js');
  });

  it('ships one catalogue per built-in language (the platform locale table)', () => {
    expect([...GRID_RANGE_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('grid-range namespace — in no pack', () => {
  it('declares the one group', () => {
    expect(GRID_RANGE_NAMESPACE_GROUPS).toEqual([GROUP]);
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds `grid.range` only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue)).toEqual(['grid']);
    expect(Object.keys(catalogue.grid as Tree)).toEqual(['range']);
    expect(typeof lookup(catalogue, GRID_RANGE_NAMESPACE_PROBE_KEY)).toBe('string');
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds the group; the rest of `grid` stays', (code) => {
    expect(lookup(PACKS[code], GROUP)).toBeUndefined();
    expect(typeof lookup(PACKS[code], 'grid.bulk.confirmDefault')).toBe('string');
  });

  it("the en catalogue is populated (key parity across languages is all-locales-key-parity's)", () => {
    expect(leaves(enNs).length).toBeGreaterThan(20);
  });
});

describe('grid-range namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    expect(lookup(complete, GROUP)).toEqual(lookup(CATALOGUES[code], GROUP));
    expect(lookup(complete, 'grid.bulk.confirmDefault')).toBe(lookup(PACKS[code], 'grid.bulk.confirmDefault'));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, GRID_RANGE_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(typeof lookup(entryEn, 'console.errors.somethingWentWrong')).toBe('string');
  });
});

describe('grid-range namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadGridRangeCatalogue('tlh')).rejects.toThrow(/grid-range namespace ships no `tlh` catalogue/);
    expect(isGridRangeCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadGridRangeCatalogue('fr');
    expect(lookup(first, GRID_RANGE_NAMESPACE_PROBE_KEY)).toBe(lookup(frNs, GRID_RANGE_NAMESPACE_PROBE_KEY));
    expect(isGridRangeCatalogueLoaded('fr')).toBe(true);
    await expect(loadGridRangeCatalogue('fr')).resolves.toBe(first);
  });
});
