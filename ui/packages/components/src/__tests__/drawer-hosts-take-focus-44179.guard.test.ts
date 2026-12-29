/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44179 — every bottom drawer goes through `FocusedDrawerContent`.
 *
 * vaul's drawer takes no keyboard focus unless its host asks for it, and a host
 * that forgets looks right on screen. So no source under `packages/` or `apps/`
 * names the bare `DrawerContent` or imports `vaul`, except the primitive, the
 * wrapper and the hosts listed in `OWN_FOCUS`.
 *
 * It reads identifiers, not text, so a comment may name `DrawerContent`. Tests
 * are not read: a control may well draw the bare one.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, '../../../..');

/** The primitive, its barrel and the wrapper: the only files that hand `DrawerContent` on. */
const OWNERS = [
  'packages/components/src/ui/drawer.tsx',
  'packages/components/src/ui/index.ts',
  'packages/components/src/custom/focused-drawer-content.tsx',
];
/** Hosts that ask for the focus themselves: the action dialog, whose opener is an action and not a control it draws (objectstack#44072). */
const OWN_FOCUS = ['packages/app-shell/src/hooks/useActionModal.tsx'];

const SKIP = new Set(['node_modules', 'dist', '__tests__', 'coverage']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** True when the source names the bare `DrawerContent` or loads `vaul` itself. */
function drawsBareDrawer(text: string): boolean {
  if (!/\bDrawerContent\b|['"]vaul['"]/.test(text)) return false;
  const file = ts.createSourceFile('source.tsx', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const visit = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && node.text === 'DrawerContent')
    || (ts.isStringLiteral(node) && node.text === 'vaul')
    || ts.forEachChild(node, visit) === true;
  return visit(file);
}

describe('every bottom drawer takes the keyboard focus (objectstack#44179)', () => {
  it('no other source draws the bare `DrawerContent` or imports `vaul`', () => {
    const hits = [...sources(join(UI, 'packages')), ...sources(join(UI, 'apps'))]
      .filter((path) => drawsBareDrawer(readFileSync(path, 'utf8')))
      .map((path) => relative(UI, path).replaceAll('\\', '/'))
      .sort();
    // Red with a new file: draw `FocusedDrawerContent` from `@object-ui/components` there instead.
    // Red with a file missing: it no longer needs its place on the list, so take it off.
    expect(hits).toEqual([...OWNERS, ...OWN_FOCUS].sort());
  });

  it('CONTROL: the reader sees a use and an import, and passes a comment and the wrapper', () => {
    expect(drawsBareDrawer("import { DrawerContent as C } from '@object-ui/components';")).toBe(true);
    expect(drawsBareDrawer('const a = <UI.DrawerContent />;')).toBe(true);
    expect(drawsBareDrawer("import { Drawer } from 'vaul';")).toBe(true);
    expect(drawsBareDrawer('// the shipped DrawerContent\nconst a = <FocusedDrawerContent />;')).toBe(false);
  });
});
