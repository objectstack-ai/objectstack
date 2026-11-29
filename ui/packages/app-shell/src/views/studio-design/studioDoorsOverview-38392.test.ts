// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38392 — every door that opens a package's Studio lands on its
 * 概览 Overview, `/studio/<package>/overview` (ruling record 7247357556 on
 * objectstack#37958), not on the object list, `/studio/<package>/data`.
 *
 * Each door's landing is pinned in its own component's test, where it is
 * clicked or read off the rendered link. This file holds the census those
 * pins cannot: it parses every non-test source of `@object-ui/app-shell`
 * (comments are not code, so prose may still name the old address) and
 *
 *  1. refuses any reference to `studioHomePath`, the object list's builder,
 *     outside the files listed below with the reason each keeps it — so a new
 *     door that reaches for it goes red here, and a local alias of it (the
 *     shape Setup → Packages carried) is a reference too;
 *  2. finds each named door's own `studioPackageOverviewPath(...)` call, inside
 *     the element, function or handler that is the door.
 *
 * `/studio/<package>/data` stays a working address for anyone who wants the
 * object list (`studioAddress.test.ts` pins the builder and the route).
 */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '../..');

/** The files that may still build the object list address, and why. */
const KEEPS_OBJECT_LIST: Readonly<Record<string, string>> = {
  'views/studio-design/studioAddress.ts': 'declares the builder, and the Changes drawer review link is spelled on it',
  'views/studio-design/setupMetadataRedirect.ts': 'a retired Setup bookmark, not a door: it lands on the objects it named',
};

const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__', '__mocks__']);
const SOURCE = /\.(?:ts|tsx)$/;
const NOT_SOURCE = /(?:\.test|\.spec|\.stories|\.d)\.(?:ts|tsx)$/;

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(entry)) out.push(...sourcesUnder(full));
    } else if (SOURCE.test(entry) && !NOT_SOURCE.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function parse(rel: string): ts.SourceFile {
  const file = resolve(SRC, rel);
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/** Every identifier in `sf` spelled `name`. */
function identifiers(sf: ts.SourceFile, name: string): ts.Identifier[] {
  const out: ts.Identifier[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === name) out.push(n);
  });
  return out;
}

/** Every call of `name(...)` in `sf`. */
function callsOf(sf: ts.SourceFile, name: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) out.push(n);
  });
  return out;
}

function ancestors(node: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  for (let at = node.parent; at; at = at.parent) out.push(at);
  return out;
}

/** A JSX element (or self-closing one) that carries `data-testid="<id>"`. */
function hasTestId(node: ts.Node, id: string): boolean {
  const attrs = ts.isJsxElement(node)
    ? node.openingElement.attributes
    : ts.isJsxSelfClosingElement(node)
      ? node.attributes
      : null;
  return !!attrs?.properties.some(
    (p) =>
      ts.isJsxAttribute(p) &&
      p.name.getText() === 'data-testid' &&
      !!p.initializer &&
      ts.isStringLiteral(p.initializer) &&
      p.initializer.text === id,
  );
}

function isFunctionNamed(node: ts.Node, name: string): boolean {
  return ts.isFunctionDeclaration(node) && node.name?.text === name;
}

/** The `onCreated={...}` attribute of a `<CreatePackageDialog>`. */
function isCreateDialogLanding(node: ts.Node): boolean {
  if (!ts.isJsxAttribute(node) || node.name.getText() !== 'onCreated') return false;
  const element = node.parent.parent;
  return (ts.isJsxSelfClosingElement(element) || ts.isJsxOpeningElement(element)) && element.tagName.getText() === 'CreatePackageDialog';
}

/** The `href: ...` of a package entry: a property assignment inside the `packages` map. */
function isPackageEntryHref(node: ts.Node): boolean {
  if (!ts.isPropertyAssignment(node) || node.name.getText() !== 'href') return false;
  return ancestors(node).some((a) => ts.isPropertyAssignment(a) && a.name.getText() === 'packages');
}

interface Door {
  door: string;
  file: string;
  /** The node that is the door: the overview call sits inside it. */
  is: (node: ts.Node) => boolean;
  /** When the door is a property, the call must be that property's whole value. */
  within?: (node: ts.Node) => boolean;
}

const DOORS: readonly Door[] = [
  {
    door: '⌘K: a package entry of the Studio scope',
    file: 'chrome/CommandPalette.tsx',
    is: (n) => isFunctionNamed(n, 'useStudioPaletteEntries'),
    within: isPackageEntryHref,
  },
  {
    door: "an app's Design in Studio (and the bare-app fallback of appStudioRoutePath)",
    file: 'utils/appRoute.ts',
    is: (n) => isFunctionNamed(n, 'appStudioDesignPath'),
  },
  {
    door: 'the empty menu: Open in App Studio',
    file: 'console/AppNoAccessEmptyState.tsx',
    is: (n) => hasTestId(n, 'app-empty-menu-open-studio'),
  },
  {
    door: 'Setup → Packages: the detail sheet’s Open in Studio',
    file: 'views/metadata-admin/PackagesPage.tsx',
    is: (n) => hasTestId(n, 'pkg-detail-open-in-studio'),
  },
  {
    door: 'Setup → Packages: the landing after New Package',
    file: 'views/metadata-admin/PackagesPage.tsx',
    is: isCreateDialogLanding,
  },
  {
    door: 'Setup → Packages: the customizations section’s Customize in Studio',
    file: 'views/studio-design/PackageCustomizationsPanel.tsx',
    is: (n) => hasTestId(n, 'pkg-detail-customize'),
  },
];

describe('no door builds the object list address (objectstack#38392)', () => {
  it('studioHomePath is referenced only where the object list is meant', () => {
    const offenders: string[] = [];
    for (const file of sourcesUnder(SRC)) {
      const rel = relative(SRC, file).split('\\').join('/');
      if (rel in KEEPS_OBJECT_LIST) continue;
      const sf = parse(rel);
      for (const id of identifiers(sf, 'studioHomePath')) {
        const { line } = sf.getLineAndCharacterOfPosition(id.getStart());
        offenders.push(`${rel}:${line + 1}`);
      }
    }
    expect(offenders, 'a door into a package lands on studioPackageOverviewPath, not the object list').toEqual([]);
  });

  it('CONTROL: the census sees the files it spares', () => {
    for (const rel of Object.keys(KEEPS_OBJECT_LIST)) {
      expect(identifiers(parse(rel), 'studioHomePath').length, rel).toBeGreaterThan(0);
    }
  });
});

describe('each door builds the package’s 概览 Overview (objectstack#38392)', () => {
  it.each(DOORS.map((d) => [d.door, d] as const))('%s', (_name, door) => {
    const calls = callsOf(parse(door.file), 'studioPackageOverviewPath').filter((call) => {
      const up = ancestors(call);
      if (!up.some(door.is)) return false;
      if (!door.within) return true;
      const holder = up.find(door.within);
      return !!holder && ts.isPropertyAssignment(holder) && holder.initializer === call;
    });
    expect(calls.length, `${door.file}: the door's own studioPackageOverviewPath call`).toBe(1);
  });
});
