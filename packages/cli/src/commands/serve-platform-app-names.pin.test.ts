// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pin: **`PLATFORM_PROVIDED_APP_NAMES` (`@objectstack/spec/system`) equals the
 * apps `os serve`'s stock platform-app loop registers.**
 *
 * The author-time translation rule resolves an `apps.APP` key for an app the
 * stack does not declare against that set: the platform's own apps, served
 * beside the stack's. This loop in `serve.ts` is the one authors run (`os dev`
 * spawns `serve --dev`), so an app package added to it is served at once; if
 * the set does not follow, `os validate` refuses at `error` a translation key
 * the server applies. `plugin-dev`'s `dev-plugin-literal-imports.pin.test.ts`
 * holds the `DevPlugin` twin of the loop to the same set.
 *
 * Read through the TypeScript parser, never the source text: the loop's
 * `[package, 'create…AppPlugin']` tuples are array literals of two string
 * literals, so a comment naming a package is never read as an entry. Each
 * package's plugin is then started against a recording manifest service and
 * the app names it registers must be that set exactly. Case ① is the lit
 * control: a walk that finds nothing cannot pass ② vacuously.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { PLATFORM_PROVIDED_APP_NAMES } from '@objectstack/spec/system';
// Static, so each package's first load is paid at collection, never inside the clocked case.
import * as setupAppPackage from '@objectstack/setup';
import * as accountAppPackage from '@objectstack/account';
import * as workbenchAppPackage from '@objectstack/workbench';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(HERE, 'serve.ts');
const SOURCE = ts.createSourceFile(FILE, readFileSync(FILE, 'utf8'), ts.ScriptTarget.Latest, true);

/** `[package, factory]` of every `['@objectstack/x', 'createXAppPlugin']` tuple in serve.ts. */
function appLoopEntries(root: ts.Node): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node)) {
      const [pkg, factory] = node.elements;
      if (
        pkg !== undefined &&
        factory !== undefined &&
        ts.isStringLiteral(pkg) &&
        ts.isStringLiteral(factory) &&
        /^create\w*AppPlugin$/.test(factory.text)
      ) {
        out.push([pkg.text, factory.text]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

const ENTRIES = appLoopEntries(SOURCE);

/** Every package the loop may name, loaded statically above. */
const APP_PACKAGES: Readonly<Record<string, Record<string, unknown>>> = {
  '@objectstack/setup': setupAppPackage,
  '@objectstack/account': accountAppPackage,
  '@objectstack/workbench': workbenchAppPackage,
};

describe('PLATFORM_PROVIDED_APP_NAMES — equals the apps `os serve`\'s stock boot loop registers', () => {
  it('① lit control: the walk finds the loop and its three packages', () => {
    expect(ENTRIES.map(([pkg]) => pkg).sort()).toEqual(['@objectstack/account', '@objectstack/setup', '@objectstack/workbench']);
  });

  it('② every app the loop\'s packages register is in the registry, and nothing else is', async () => {
    const registered: string[] = [];
    const ctx = {
      getService: (name: string) =>
        name === 'manifest'
          ? {
              register: (manifest: { apps?: Array<{ name: string }> }) =>
                registered.push(...(manifest.apps ?? []).map((app) => app.name)),
            }
          : undefined,
    };
    for (const [pkg, factory] of ENTRIES) {
      const mod = APP_PACKAGES[pkg];
      expect(mod, `${pkg} joined serve.ts's platform-app loop: add its import here and its app to PLATFORM_PROVIDED_APP_NAMES`).toBeDefined();
      const plugin = (mod![factory] as () => { start(ctx: unknown): Promise<void> })();
      await plugin.start(ctx);
    }
    expect(registered.length, 'the recording manifest service saw no app').toBeGreaterThan(0);
    expect([...registered].sort()).toEqual([...PLATFORM_PROVIDED_APP_NAMES].sort());
  });
});
