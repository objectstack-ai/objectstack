/**
 * The `organization` namespace (objectstack#42238): its shape, and how it sits
 * beside the packs it was cut out of — the four properties
 * `developer-namespace.test.ts` holds for the `developer` namespace, plus the
 * one this namespace adds: it is PART of a group, so what stayed resident is
 * pinned too.
 *
 *   1. LAZY BY CONSTRUCTION. `namespaces/organization/index.ts` reaches its
 *      catalogues through one literal `import()` each and nothing else, so each
 *      is a chunk of its own and none is in the console's first load.
 *   2. CUT, NOT COPIED. Every catalogue holds exactly the management pages'
 *      keys of `organization`; no pack holds any of them any more, and the keys
 *      read outside those pages (roles, the create dialog's errors, the list's
 *      pending invitations, the switcher) are still in every pack.
 *   3. THE ALL-PACKS DOOR IS COMPLETE. `locales/index.ts` hands out each
 *      language as its pack merged with its catalogue; the package entry's
 *      `en` is the resident pack alone.
 *   4. THE LOADER refuses a language it ships nothing for, and memoises.
 *
 * What a page observes while the namespace loads is app-shell's
 * `organizationNamespaceGate-42238.test.tsx`'s.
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
import enNs from '../namespaces/organization/en.js';
import zhHansNs from '../namespaces/organization/zh-Hans.js';
import zhHantNs from '../namespaces/organization/zh-Hant.js';
import jaNs from '../namespaces/organization/ja.js';
import koNs from '../namespaces/organization/ko.js';
import deNs from '../namespaces/organization/de.js';
import frNs from '../namespaces/organization/fr.js';
import esNs from '../namespaces/organization/es.js';
import ptBrNs from '../namespaces/organization/pt-BR.js';
import ruNs from '../namespaces/organization/ru.js';
import arNs from '../namespaces/organization/ar.js';
import {
  ORGANIZATION_LANGUAGE_CODES,
  ORGANIZATION_NAMESPACE_GROUPS,
  ORGANIZATION_NAMESPACE_PROBE_KEY,
  isOrganizationCatalogueLoaded,
  loadOrganizationCatalogue,
} from '../namespaces/organization/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = join(HERE, '..', 'namespaces', 'organization', 'index.ts');

type Tree = Record<string, unknown>;
const PACKS: Record<string, Tree> = {
  en: enPack, 'zh-Hans': zhHansPack, 'zh-Hant': zhHantPack, ja: jaPack, ko: koPack, de: dePack,
  fr: frPack, es: esPack, 'pt-BR': ptBrPack, ru: ruPack, ar: arPack,
};
const CATALOGUES: Record<string, Tree> = {
  en: enNs, 'zh-Hans': zhHansNs, 'zh-Hant': zhHantNs, ja: jaNs, ko: koNs, de: deNs,
  fr: frNs, es: esNs, 'pt-BR': ptBrNs, ru: ruNs, ar: arNs,
};

/**
 * The `organization.*` keys read OUTSIDE the management pages, which must stay
 * resident: the workspace switcher and indicator, `ORG_ROLE_LABELS`, the create
 * dialog and the organizations list.
 */
const RESIDENT_GROUPS = [
  'organization.roles',
  'organization.errors',
  'organization.viewPlans',
  'organization.pendingInvitations',
  'organization.invitations.expiresAt',
  'organization.current',
  'organization.switcher',
] as const;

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

describe('organization namespace — lazy by construction', () => {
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
    expect(staticSpecifiers).toContain('../packNamespace.js');
  });

  it('ships one catalogue per built-in language (the platform locale table)', () => {
    expect([...ORGANIZATION_LANGUAGE_CODES].sort()).toEqual([...BUILT_IN_LANGUAGE_CODES].sort());
  });
});

describe('organization namespace — cut out of the packs, not copied', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: the catalogue holds the moved keys only', (code) => {
    const catalogue = CATALOGUES[code];
    expect(Object.keys(catalogue)).toEqual(['organization']);
    // Every top-level entry under `organization` is one of the declared groups,
    // and every declared group is there.
    const declared = ORGANIZATION_NAMESPACE_GROUPS.map((group) => group.replace(/^organization\./, '')).sort();
    expect(Object.keys(catalogue.organization as Tree).sort()).toEqual(declared);
    expect(typeof lookup(catalogue, ORGANIZATION_NAMESPACE_PROBE_KEY)).toBe('string');
    // The resident leaf of the split `invitations` group is not here.
    expect(lookup(catalogue, 'organization.invitations.expiresAt')).toBeUndefined();
  });

  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: no pack holds a moved key; the resident ones stay', (code) => {
    const packLeaves = new Set(leaves(PACKS[code]));
    for (const leaf of leaves(CATALOGUES[code])) expect(packLeaves.has(leaf), leaf).toBe(false);
    expect(lookup(PACKS[code], ORGANIZATION_NAMESPACE_PROBE_KEY)).toBeUndefined();
    for (const group of RESIDENT_GROUPS) expect(lookup(PACKS[code], group), group).toBeDefined();
    expect(Object.keys(lookup(PACKS[code], 'organization.invitations') as Tree)).toEqual(['expiresAt']);
  });

  it('the en catalogue is populated (key parity across languages is all-locales-key-parity\'s)', () => {
    expect(leaves(enNs).length).toBeGreaterThan(100);
  });
});

describe('organization namespace — the all-packs door hands out complete languages', () => {
  it.each(BUILT_IN_LANGUAGE_CODES.map((code) => [code]))('%s: pack keys and namespace keys are both there', (code) => {
    const complete = (builtInLocales as unknown as Record<string, Tree>)[code];
    for (const leaf of leaves(CATALOGUES[code])) expect(lookup(complete, leaf), leaf).toBe(lookup(CATALOGUES[code], leaf));
    for (const group of RESIDENT_GROUPS) expect(lookup(complete, group)).toEqual(lookup(PACKS[code], group));
  });

  it("the package entry's `en` is the resident pack alone", () => {
    expect(lookup(entryEn, ORGANIZATION_NAMESPACE_PROBE_KEY)).toBeUndefined();
    expect(lookup(entryEn, 'organization.accept')).toBeUndefined();
    expect(typeof lookup(entryEn, 'organization.switcher.label')).toBe('string');
  });
});

describe('organization namespace — the loader', () => {
  it('refuses a code it ships no catalogue for', async () => {
    await expect(loadOrganizationCatalogue('tlh')).rejects.toThrow(/organization namespace ships no `tlh` catalogue/);
    expect(isOrganizationCatalogueLoaded('tlh')).toBe(false);
  });

  it('loads a catalogue once and answers the same object after', async () => {
    const first = await loadOrganizationCatalogue('de');
    expect(lookup(first, ORGANIZATION_NAMESPACE_PROBE_KEY)).toBe(lookup(deNs, ORGANIZATION_NAMESPACE_PROBE_KEY));
    expect(isOrganizationCatalogueLoaded('de')).toBe(true);
    await expect(loadOrganizationCatalogue('de')).resolves.toBe(first);
  });
});
