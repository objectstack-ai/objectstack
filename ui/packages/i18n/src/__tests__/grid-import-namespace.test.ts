/**
 * The `grid-import` namespace (`grid.import.*` and `console.identityImport.*`,
 * the import wizard's strings): its shape, and how it sits beside the packs it
 * was cut out of — the properties `organization-lazy-namespace.test.ts` holds
 * for `organization`.
 *
 *   1. LAZY BY CONSTRUCTION. One literal `import()` per catalogue, nothing else.
 *   2. CUT, NOT COPIED. Every catalogue holds exactly the two groups; no pack
 *      holds either any more, and the rest of `grid` and of `console` is still
 *      in every pack.
 *   3. THE ALL-PACKS DOOR IS COMPLETE; the package entry's `en` is the resident
 *      pack alone.
 *   4. THE LOADER refuses a language it ships nothing for, and memoises.
 *
 * What a person sees while it loads is plugin-grid's
 * `importWizardNamespace.test.tsx`'s.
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
import enNs from '../namespaces/grid-import/en.js';
import zhHansNs from '../namespaces/grid-import/zh-Hans.js';
import zhHantNs from '../namespaces/grid-import/zh-Hant.js';
import jaNs from '../namespaces/grid-import/ja.js';
import koNs from '../namespaces/grid-import/ko.js';
import deNs from '../namespaces/grid-import/de.js';
import frNs from '../namespaces/grid-import/fr.js';
import esNs from '../namespaces/grid-import/es.js';
import ptBrNs from '../namespaces/grid-import/pt-BR.js';
import ruNs from '../namespaces/grid-import/ru.js';
import arNs from '../namespaces/grid-import/ar.js';
import {
  GRID_IMPORT_LANGUAGE_CODES,
  GRID_IMPORT_NAMESPACE_GROUPS,
  GRID_IMPORT_NAMESPACE_PROBE_KEY,
  isGridImportCatalogueLoaded,
  loadGridImportCatalogue,
} from '../namespaces/grid-import/index.js';

/** The groups the catalogues hold. */
const GROUPS = ['grid.import', 'console.identityImport'];

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'grid-import', 'index.ts');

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

describe('grid-import namespace — lazy by construction', () => {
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
    expect([...GRID_IMPORT_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('grid-import namespace — cut out of the packs, not copied', () => {
  it('declares the two groups', () => {
    expect(GRID_IMPORT_NAMESPACE_GROUPS).toEqual(GROUPS);
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds the two groups only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue)).toEqual(['grid', 'console']);
    expect(Object.keys(catalogue.grid as Tree)).toEqual(['import']);
    expect(Object.keys(catalogue.console as Tree)).toEqual(['identityImport']);
    expect(typeof lookup(catalogue, GRID_IMPORT_NAMESPACE_PROBE_KEY)).toBe('string');
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds either group; the rest of `grid` and `console` stays', (code) => {
    for (const group of GROUPS) expect(lookup(PACKS[code], group)).toBeUndefined();
    expect(typeof lookup(PACKS[code], 'console.objectView.import')).toBe('string');
    expect(typeof lookup(PACKS[code], 'grid.bulk.confirmDefault')).toBe('string');
  });

  it("the en catalogue is populated (key parity across languages is all-locales-key-parity's)", () => {
    expect(leaves(enNs).length).toBeGreaterThan(150);
  });
});

describe('grid-import namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    for (const group of GROUPS) {
      expect(lookup(complete, group)).toBeTypeOf('object');
      expect(lookup(complete, group)).toEqual(lookup(CATALOGUES[code], group));
    }
    expect(lookup(complete, 'grid.bulk.confirmDefault')).toBe(lookup(PACKS[code], 'grid.bulk.confirmDefault'));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, GRID_IMPORT_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(typeof lookup(entryEn, 'console.errors.somethingWentWrong')).toBe('string');
  });
});

describe('grid-import namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadGridImportCatalogue('tlh')).rejects.toThrow(/grid-import namespace ships no `tlh` catalogue/);
    expect(isGridImportCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadGridImportCatalogue('fr');
    expect(lookup(first, GRID_IMPORT_NAMESPACE_PROBE_KEY)).toBe(lookup(frNs, GRID_IMPORT_NAMESPACE_PROBE_KEY));
    expect(isGridImportCatalogueLoaded('fr')).toBe(true);
    await expect(loadGridImportCatalogue('fr')).resolves.toBe(first);
  });
});
