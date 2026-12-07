// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #20376 — every dynamic `import()` in `dev-plugin.ts` names its package
// LITERALLY, except the one ADR-0132 requires to stay a variable.
//
// ## Why the FORM of the specifier is pinned
//
// Every suite in this family mocks the packages `DevPlugin.init()` loads, so
// `init()` should run in-process. For a literal `import('x')` it does: the
// specifier is rewritten when `dev-plugin.ts` is transformed, and the test's
// `vi.mock('x')` serves it inside the worker. A VARIABLE specifier is resolved
// at CALL time instead, by a round trip to the main vitest process, and that
// happens on every call, not only the first. Measured with a throwaway vite
// plugin logging every `resolveId` and `transform` the main process served,
// around six back-to-back `init()`s with setup and account mocked absent:
//
//   - With the loop importing through `spec[0]` (`dev-plugin.ts` as of
//     `0fcb10184`), the six `init()`s made the main process serve 20
//     requests: a `resolveId` of `@objectstack/setup` and one of
//     `@objectstack/account` on EVERY `init()`, and on the first one also the
//     transform of both packages' `dist` entries and the resolution of their
//     imports. The mount-refusal suite's nine `init()`s made 18 of those
//     `resolveId`s.
//   - With literal specifiers, the same six `init()`s made ZERO. Every
//     specifier this file names, the twelve literal loads beside the loop
//     included, is resolved once, when the file is transformed at collection.
//   - The main process is one process shared by every worker in the run, so
//     a request to it waits on whatever it is doing for OTHER files. On
//     `Test Core (6/6)` (job 108779589417), the mount-refusal suite's first
//     case timed out at 5026 ms and its second took 2336 ms, while its other
//     four took 16-72 ms, in a package run that read `transform 74.29s,
//     import 137.46s, tests 11.87s`.
//
// So re-introducing a variable specifier puts a main-process round trip back
// into every clocked window that boots this plugin, whatever the suite. A
// timeout raised to absorb it would only move the cliff to the next heavier
// shard.
//
// ## The one exception
//
// `@objectstack/organizations` is imported through `organizationsPkg`, with
// `webpackIgnore`, on purpose: ADR-0132's entitlement boundary forbids any
// framework package from declaring it (`no-framework-dependents.pin.test.ts`),
// so no bundler may try to resolve it. In the suites that mock it, its mock
// URL is the raw specifier, so the worker serves it without a round trip.
//
// ## How it reads the file
//
// Through the TypeScript compiler's own parser, never through the source text:
// a dynamic import is a call node whose callee is the `import` keyword, so a
// comment, a string or a regex that mentions `import(` is never read as one,
// and the leading `/* webpackIgnore: true */` is trivia, not part of the
// argument. The lit control (③) proves the walk still finds the literal
// loads, so a walk that found nothing cannot pass ① vacuously.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { PLATFORM_PROVIDED_APP_NAMES } from '@objectstack/spec/system';
// Static, so each package's first load is paid at collection, never inside the clocked case.
import * as setupAppPackage from '@objectstack/setup';
import * as accountAppPackage from '@objectstack/account';
import * as workbenchAppPackage from '@objectstack/workbench';

// `__dirname`, not `import.meta.url`: this package's build config compiles
// `src/**` as CommonJS, where `import.meta` is TS1470. Vitest's evaluator
// provides `__dirname` to every module it runs.
const HERE = __dirname;
const FILE = resolve(HERE, 'dev-plugin.ts');
const SOURCE = ts.createSourceFile(FILE, readFileSync(FILE, 'utf8'), ts.ScriptTarget.Latest, true);

/** Every node of the parsed file, depth first. */
function nodesOf(root: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

const NODES = nodesOf(SOURCE);

/** The first argument of every dynamic `import(…)` call in the file. */
const DYNAMIC_IMPORT_ARGS: ts.Expression[] = NODES
  .filter((n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)
  .map((call) => call.arguments[0]);

/**
 * Only a plain string literal counts as naming its package: it is the form the
 * transform resolves ahead of time. Anything else is resolved at call time.
 */
const LITERAL_ARGS = DYNAMIC_IMPORT_ARGS.filter(ts.isStringLiteral).map((arg) => arg.text);
const VARIABLE_ARGS = DYNAMIC_IMPORT_ARGS.filter((arg) => !ts.isStringLiteral(arg)).map((arg) => arg.getText(SOURCE));

describe('#20376 — dev-plugin.ts loads its packages through literal specifiers', () => {
  it('① every dynamic import names its package literally, except the organizations one', () => {
    expect(VARIABLE_ARGS, 'a variable specifier costs a main-process round trip per call under vitest').toEqual([
      'organizationsPkg',
    ]);
  });

  it('② the exception is the ADR-0132 package, and nothing else hides behind that name', () => {
    const declarations = NODES.filter(
      (n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && n.name.getText(SOURCE) === 'organizationsPkg',
    );
    expect(declarations).toHaveLength(1);
    const init = declarations[0].initializer;
    expect(init !== undefined && ts.isStringLiteral(init) ? init.text : undefined).toBe('@objectstack/organizations');
  });

  it('③ lit control: the walk sees the setup / account / workbench loads, and the loads beside them, as literals', () => {
    for (const pkg of ['@objectstack/setup', '@objectstack/account', '@objectstack/workbench', '@objectstack/objectql']) {
      expect(LITERAL_ARGS, pkg).toContain(pkg);
    }
  });
});

// ## The platform apps a stock boot serves
//
// `PLATFORM_PROVIDED_APP_NAMES` (`@objectstack/spec/system`) is the list the
// author-time translation rule resolves `apps.APP` keys against for an app the
// stack does not declare: the platform's own apps, served beside the stack's.
// It is only true while it equals what this boot loop registers, so the loop is
// read here (the `[package, 'create…AppPlugin', () => import(…)]` tuples, by the
// same parse as above), each package's plugin is started against a recording
// manifest service, and the app names it registers must be that set exactly.
// A package added to the loop has no import above until one is added, and the
// registry has to follow in the same change.

/** Every package the loop may name, loaded statically above. */
const APP_PACKAGES: Readonly<Record<string, Record<string, unknown>>> = {
  '@objectstack/setup': setupAppPackage,
  '@objectstack/account': accountAppPackage,
  '@objectstack/workbench': workbenchAppPackage,
};

/** `[package, factory]` of every `['@objectstack/x', 'createXAppPlugin', …]` tuple in dev-plugin.ts. */
const APP_LOOP_ENTRIES: Array<[string, string]> = NODES.filter(ts.isArrayLiteralExpression).flatMap((node) => {
  const [pkg, factory] = node.elements;
  return pkg !== undefined && factory !== undefined && ts.isStringLiteral(pkg) && ts.isStringLiteral(factory) &&
    /^create\w*AppPlugin$/.test(factory.text)
    ? [[pkg.text, factory.text] as [string, string]]
    : [];
});

describe('PLATFORM_PROVIDED_APP_NAMES — equals the apps the stock boot loop registers', () => {
  it('① lit control: the walk finds the loop and its three packages', () => {
    expect(APP_LOOP_ENTRIES.map(([pkg]) => pkg).sort()).toEqual(['@objectstack/account', '@objectstack/setup', '@objectstack/workbench']);
  });

  it('② every app the loop\'s packages register is in the registry, and nothing else is', async () => {
    const registered: string[] = [];
    const ctx = {
      getService: (name: string) =>
        name === 'manifest'
          ? { register: (manifest: { apps?: Array<{ name: string }> }) => registered.push(...(manifest.apps ?? []).map((app) => app.name)) }
          : undefined,
    };
    for (const [pkg, factory] of APP_LOOP_ENTRIES) {
      const mod = APP_PACKAGES[pkg];
      expect(mod, `${pkg} joined the platform-app loop: add its import here and its app to PLATFORM_PROVIDED_APP_NAMES`).toBeDefined();
      const plugin = (mod![factory] as () => { start(ctx: unknown): Promise<void> })();
      await plugin.start(ctx);
    }
    expect(registered.length, 'the recording manifest service saw no app').toBeGreaterThan(0);
    expect([...registered].sort()).toEqual([...PLATFORM_PROVIDED_APP_NAMES].sort());
  });
});
