// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { defineConfig, type Options } from 'tsup';

import { dropSourcesContent } from '../../scripts/tsup-drop-sources-content.mjs';

/**
 * esbuild's plugin type, read off tsup's own option rather than imported from
 * `esbuild`: this package does not depend on esbuild directly (tsup does), so
 * a bare `'esbuild'` specifier resolves for no type checker that reads this
 * file — and `scripts/pure-schema-construction.test.ts` puts it in front of one.
 */
type Plugin = NonNullable<Options['esbuildPlugins']>[number];

/**
 * The three marked constructors, each with its purity argument:
 *  - `lazySchema(fn)` allocates a Proxy, defers `fn` to first use;
 *  - `strictObject(shape, …)` builds a closed zod object (construction only —
 *    the unknown-key error closure runs at parse time, not now);
 *  - `defineMetadataForm(cfg)` parses STATIC author-time data through `FormViewSchema`
 *    — pure computation whose only observable effect is a throw on invalid
 *    static input, which this package's own build (`gen:schema` under
 *    OS_EAGER_SCHEMAS) and tests still exercise.
 */
const PURE_CONSTRUCTORS: ReadonlySet<string> = new Set(['lazySchema', 'strictObject', 'defineMetadataForm']);

/** A file that never names a marked constructor is handed back untouched, unparsed. */
const NAMES_A_PURE_CONSTRUCTOR = /\b(?:lazySchema|strictObject|defineMetadataForm)\b/;

const PURE_ANNOTATION = '/* @__PURE__ */ ';

/**
 * Insert the PURE annotation in front of every CALL of a marked constructor in
 * `source`, and nowhere else. Returns `undefined` when the file names none of
 * them, so the loader can leave the file to esbuild's own reading.
 *
 * ## Why a parse, and not a line or token heuristic
 *
 * Only a real call may be marked. A marked name also appears inside string
 * literals, template text, comments and JSDoc, and an annotation written there
 * changes the text itself: inside a string it ships in the published bundle as
 * part of the value (a D3 migration `reason` quoting `z.strictObject(…)` did,
 * so `os migrate meta` would have printed the marker inside an author-facing
 * sentence), and inside a block comment it terminates the outer comment and
 * breaks the parse (measured on `shared/strict-object.ts:48`).
 *
 * The rule this replaced split the file into lines and skipped the ones that
 * START like a comment. It could not see a string, a template, a trailing
 * comment or a function declaration on a code line. A bare `ts.createScanner`
 * pass cannot either, on its own: whether `/` starts a regular expression and
 * whether `}` resumes a template are grammar questions the scanner answers only
 * when the parser asks it to rescan. Measured over this package's `src` (1727
 * real calls): a scanner loop without those rescans mis-lexes every regex
 * literal containing a quote and loses 191 real calls, while marking two
 * mentions inside a JSDoc `@example`. So the TypeScript parser drives the
 * scanner here, and the marked positions are read off the syntax tree:
 *
 *  - a `CallExpression` whose callee is one of the three names, bare
 *    (`lazySchema(…)`) or as the member of a property access
 *    (`z.strictObject(…)`);
 *  - the annotation goes at the START of that call expression — the one place
 *    esbuild honours it. `z./* PURE *\/ strictObject(…)` (the old rule's
 *    output for a member call) is dropped by esbuild and marks nothing;
 *  - string and template TEXT, comments, JSDoc and declarations are not call
 *    expressions, so nothing in them is ever touched. A call inside a template
 *    SUBSTITUTION is code, and is marked like any other.
 *
 * The output differs from `source` by inserted annotations only: removing
 * every inserted `PURE_ANNOTATION` gives `source` back byte-identical.
 */
export function annotatePureCalls(source: string, fileName: string): string | undefined {
  if (!NAMES_A_PURE_CONSTRUCTOR.test(source)) return undefined;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  // A Set: a marked call chained off another (`lazySchema(f).strictObject(…)`)
  // starts where the inner one does, and one annotation there is the mark.
  const starts = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee
        : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)
          ? callee.name
          : undefined;
      if (name && PURE_CONSTRUCTORS.has(name.text)) starts.add(node.getStart(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  let out = '';
  let from = 0;
  for (const at of [...starts].sort((a, b) => a - b)) {
    out += source.slice(from, at) + PURE_ANNOTATION;
    from = at;
  }
  return out + source.slice(from);
}

/**
 * The built-ins that WRITE to their first argument. An initializer that hands
 * one of them an object it did not just create (`Object.assign(FooSchema, {
 * create })`) changes that object, which stays reachable through its own name;
 * dropping the unused declaration would drop the write with it.
 */
const MUTATES_FIRST_ARGUMENT: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperty',
  'Object.defineProperties',
  'Object.setPrototypeOf',
  'Reflect.set',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.setPrototypeOf',
]);

const PURE_IIFE_OPEN = `${PURE_ANNOTATION}(() => (`;
const PURE_IIFE_CLOSE = '))()';

/** Strip the type-only wrappers TypeScript allows around an expression. */
function unwrapTypeOnly(node: ts.Expression): ts.Expression {
  let n = node;
  while (
    ts.isParenthesizedExpression(n) ||
    ts.isAsExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    ts.isNonNullExpression(n) ||
    ts.isTypeAssertionExpression(n)
  ) {
    n = n.expression;
  }
  return n;
}

/**
 * An expression whose evaluation no bundler can read as a side effect, so a
 * wrapper around it would only add bytes: literals, names, functions, and
 * object and array literals built from those.
 */
function isTriviallyPure(node: ts.Expression): boolean {
  const n = unwrapTypeOnly(node);
  if (
    ts.isStringLiteral(n) ||
    ts.isNumericLiteral(n) ||
    ts.isBigIntLiteral(n) ||
    ts.isNoSubstitutionTemplateLiteral(n) ||
    ts.isRegularExpressionLiteral(n) ||
    ts.isIdentifier(n) ||
    ts.isArrowFunction(n) ||
    ts.isFunctionExpression(n) ||
    n.kind === ts.SyntaxKind.TrueKeyword ||
    n.kind === ts.SyntaxKind.FalseKeyword ||
    n.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return true;
  if (ts.isArrayLiteralExpression(n)) return n.elements.every((e) => !ts.isSpreadElement(e) && isTriviallyPure(e));
  if (ts.isObjectLiteralExpression(n)) {
    return n.properties.every((p) => {
      if (ts.isShorthandPropertyAssignment(p)) return true;
      if (ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) {
        return !ts.isComputedPropertyName(p.name);
      }
      if (!ts.isPropertyAssignment(p)) return false;
      if (ts.isComputedPropertyName(p.name) && !ts.isStringLiteral(p.name.expression)) return false;
      return isTriviallyPure(p.initializer);
    });
  }
  return false;
}

/**
 * A call of one of {@link PURE_CONSTRUCTORS} whose arguments are trivially
 * pure (`lazySchema(() => …)`): its own annotation already covers it whole.
 */
function isMarkedConstructorCall(node: ts.Expression): boolean {
  const n = unwrapTypeOnly(node);
  if (!ts.isCallExpression(n)) return false;
  const callee = n.expression;
  const name = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)
      ? callee.name.text
      : undefined;
  return name !== undefined && PURE_CONSTRUCTORS.has(name) && n.arguments.every((a) => isTriviallyPure(a));
}

/** A first argument this call created itself: a write to it reaches nothing else. */
function isFreshValue(node: ts.Expression | undefined): boolean {
  if (node === undefined) return true;
  const n = unwrapTypeOnly(node);
  return (
    ts.isObjectLiteralExpression(n) ||
    ts.isArrayLiteralExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isFunctionExpression(n) ||
    ts.isCallExpression(n) ||
    ts.isNewExpression(n)
  );
}

/**
 * Whether `init` (outside the functions it defines) hands a built-in in
 * {@link MUTATES_FIRST_ARGUMENT} an object it did not create.
 */
function writesToAnExistingObject(init: ts.Expression): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found || ts.isFunctionLike(n)) return;
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        MUTATES_FIRST_ARGUMENT.has(`${callee.expression.text}.${callee.name.text}`) &&
        !isFreshValue(n.arguments[0])
      ) {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(init);
  return found;
}

/**
 * Wrap the initializer of every MODULE-SCOPE variable in a PURE-annotated
 * arrow that is called at once — `const X = PURE (() => (init))()` — so a
 * consumer's bundler may drop a declaration its entry never reads, whatever
 * the initializer is built from. Returns `undefined` when nothing is wrapped.
 *
 * ## Why every initializer, and not more marked constructors
 *
 * A PURE annotation covers the CALL it marks, not that call's arguments, its
 * receiver or the calls chained on its result. A module-scope constant derived
 * from another one — `new Set([...PageComponentType.options,
 * ...Object.keys(ComponentPropsMap)])` — evaluates a spread and two property
 * reads, so a bundler keeps it, and with it every schema it names, in every
 * bundle of the module that declares it. Measured on objectstack `ce4d8c7d`
 * with rolldown 1.2.15 (the console's bundler): a consumer importing only
 * `resolveI18nLabel` from `./ui` kept 235 KB gzipped of this package before
 * this pass, and under 1 KB after it. An arrow called at once with no
 * arguments is the one call whose purity covers everything inside it, so one
 * annotation covers the whole initializer, chains and spreads included.
 *
 * ## What may not be wrapped
 *
 * Dropping an unused declaration is unobservable only while evaluating its
 * initializer writes to nothing that outlives it. Two writes do:
 *
 *  - a built-in in {@link MUTATES_FIRST_ARGUMENT} handed an object the
 *    initializer did not create: `export const ApiEndpoint =
 *    Object.assign(ApiEndpointSchema, { create })` adds `create` to
 *    `ApiEndpointSchema` itself. Those initializers are left as they are;
 *  - a call that registers into a store some other code reads later. Two
 *    families do, at module scope, and both are wrapped because dropping one
 *    loses nothing a reader can ask for:
 *    - `withRefusalHead(prescription, head)` (6 constants in
 *      `data/query.zod.ts`) puts the head of a refusal constant in a
 *      process-wide map on `globalThis`. Only code that raises that same
 *      constant reads the map, and that code reads the constant, so a bundle
 *      that can raise the text keeps the initializer that registered it;
 *    - every strict object (`strictObject`, `strictObjectError` and the schema
 *      helpers built on them) pushes its declaration into a process-wide
 *      store. Only this package's tests and `scripts/build-schemas.ts` read
 *      the store, and they load the sources, never a bundle of them.
 *
 * `scripts/pure-schema-construction.test.ts` holds that account. It lists
 * every module-level store a function in this package's sources writes (by
 * name, through a member chain, a type-only cast, `globalThis`, or the result
 * of a module-level function such as `registry()`), each with its reason; it
 * marks the stores that are registrations; and it reads every module-scope
 * initializer and refuses one whose load-time calls reach a registration by a
 * name that store's reason does not cover (a module-scope
 * `registerMetadataTypeSchema(…)` reds it). Calls are matched by name, not
 * resolved, and a helper that writes only to its own parameter is not a
 * store, so this is a guard against the known shapes, not a proof.
 *
 * Function bodies are not touched: they run when called, not at load.
 */
export function wrapModuleScopeInitializers(source: string, fileName: string): string | undefined {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const spans: Array<[number, number]> = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      if (init === undefined || isTriviallyPure(init) || isMarkedConstructorCall(init) || writesToAnExistingObject(init)) {
        continue;
      }
      spans.push([init.getStart(file), init.end]);
    }
  }
  if (spans.length === 0) return undefined;
  let out = '';
  let from = 0;
  for (const [start, end] of spans) {
    out += source.slice(from, start) + PURE_IIFE_OPEN + source.slice(start, end) + PURE_IIFE_CLOSE;
    from = end;
  }
  return out + source.slice(from);
}

/** Both passes: wrap the initializers, then mark the constructor calls inside and outside them. */
export function markPureConstruction(source: string, fileName: string): string | undefined {
  const wrapped = wrapModuleScopeInitializers(source, fileName);
  return annotatePureCalls(wrapped ?? source, fileName) ?? wrapped;
}

/**
 * [#10031] Annotate deferred schema construction as pure IN THE EMITTED
 * BUNDLES, so a CONSUMER's bundler may drop the schema consts its entry never
 * reaches (`sideEffects: false` in package.json is the other half — it lets a
 * wholly-unreached module go; this lets an unreached top-level const go).
 *
 * Why a load-time transform and not source annotations: esbuild PRESERVES
 * PURE-annotation comments (the at-double-underscore-PURE marker) from its
 * input into the output but does NOT re-emit them for calls marked via the
 * `pure` option (measured on esbuild 0.28.2 — `pure` only feeds its own
 * tree-shaking), so the annotation has to exist at parse time. Injecting it
 * here keeps the ~600 call sites out of the source diff and applies uniformly
 * — including to files a source sweep could not touch while sibling claims
 * hold them.
 *
 * Why the marked calls are really pure: `lazySchema(fn)` allocates a Proxy and
 * defers `fn` to first property access — dropping an unused one loses nothing
 * observable (per-entry runtime probe on #10031: no spec module mutates
 * globals/env/registries at module scope; the one former module-scope effect,
 * the metadata-url-spelling agreement assertion, is now the build-time
 * `check:meta-url-spelling` gate).
 *
 * WHERE the annotation goes is `annotatePureCalls` above: real calls only,
 * never text; `wrapModuleScopeInitializers` then covers each module-scope
 * initializer whole (its docblock says why, and what it leaves alone). `scripts/pure-schema-construction.test.ts` builds the
 * `./migrations` entry through this plugin and holds its published
 * `MIGRATIONS_BY_MAJOR` equal to the source value.
 */
export const pureSchemaConstruction: Plugin = {
  name: 'pure-schema-construction',
  setup(build) {
    build.onLoad({ filter: /src[\\/].*\.(ts|mts)$/ }, async (args) => {
      const source = await readFile(args.path, 'utf8');
      const contents = markPureConstruction(source, args.path);
      if (contents === undefined) return undefined;
      return { contents, loader: 'ts' };
    });
  },
};

const entries = [
  'src/index.ts',
  'src/data/index.ts',
  'src/system/index.ts',
  'src/kernel/index.ts',
  'src/automation/index.ts',
  'src/api/index.ts',
  // The API-protocol declarations that embed the ASSEMBLED package body, split
  // off `./api` so the browser-facing entry stops linking the whole metadata
  // vocabulary and the datasource/driver validators (maintainer ruling on
  // #18576, letter B). See `src/api-assembled/index.ts`.
  'src/api-assembled/index.ts',
  'src/ui/index.ts',
  'src/ai/index.ts',
  'src/security/index.ts',
  'src/contracts/index.ts',
  'src/integration/index.ts',
  'src/studio/index.ts',
  'src/marketplace/index.ts',
  'src/qa/index.ts',
  'src/identity/index.ts',
  'src/shared/index.ts',
  // [#10096] Schema-free fine-grained entry for the `/meta` URL-spelling
  // contract: its whole graph is two pure modules, so the chunks it links are
  // a few hundred bytes by construction (`check:browser-reachable-entries`
  // holds it zod-free across every chunk it reaches).
  'src/meta-spelling/index.ts',
  // [#40029] The zod-free helpers and constants a browser consumer's first load
  // needs (`resolveI18nLabel`, the filter-operator vocabulary, the locale tags,
  // …): re-exports only, so its graph is the few plain modules they live in.
  // `check:browser-reachable-entries` holds it zod-free across every chunk it
  // reaches, like `./meta-spelling` above.
  'src/browser-safe/index.ts',
  // The ADR-0087 migration chain + change manifest, off the root entry: its
  // registry is mostly `os migrate meta` guidance text, and its import-time work
  // kept all of it in every bundle of whichever entry carried it (#20646).
  'src/migrations/index.ts',
];

/**
 * [#11072] The entries whose module graph reaches the driver-config
 * validators, i.e. the entries whose Node bundles statically import
 * `pg-connection-string` (measured per bundle head; `./shared` left the set
 * when its graph stopped reaching the driver schemas). Each gets a SECOND,
 * `browser`-conditioned output under `dist/browser/` in which the postgres
 * URL refinement's pg-grammar arm is swapped for its dependency-free browser
 * twin — `pg-connection-string`'s `parse` statically resolves `require('fs')`
 * and breaks every browser bundler that reaches it (maintainer ruling
 * 2026-08-22, Option A: declare the boundary in the exports map; Node-side
 * behaviour and the Node outputs are untouched).
 *
 * Keep this list equal to the poisoned set: `check:browser-reachable-entries`
 * refuses a `browser`-conditioned bundle that still links the parser or any
 * Node builtin, refuses a NON-conditioned bundle that links either (a browser
 * bundler resolves those very files), and carries a positive control on the
 * Node side — so both drift directions go red at this producer.
 */
const browserConditionedEntries = [
  'src/index.ts',
  'src/data/index.ts',
  'src/system/index.ts',
  'src/kernel/index.ts',
  // `./api-assembled` carries the package read API's assembled-stage
  // declarations: their record body reaches the datasource declaration, and
  // with it the driver-config validators. Same seam, same swap, same
  // degradation the 2026-08-22 ruling accepted — not a second mechanism.
  //
  // ⛔ `./api` is NOT here any more, and must not come back. It joined this set
  // when those declarations lived in it; the #18576 ruling (letter B) moved
  // them to `./api-assembled`, so `./api`'s graph no longer reaches the pg
  // grammar and its ordinary bundles are what a browser bundler loads — which
  // `check:browser-reachable-entries` rule 2 now judges directly.
  'src/api-assembled/index.ts',
];

/**
 * [#11072] The one audited import whose target differs between the Node and
 * the browser builds: the pg-grammar arm, resolved to its browser twin
 * (`pg-url-grammar.browser.ts`) everywhere except on the Node side of the
 * `browser`-conditioned entries.
 *
 * Keyed to the seam module's specifier, NOT to `pg-connection-string`
 * itself, on purpose: a blanket alias of the package would silently degrade
 * any FUTURE import site nobody audited, whereas this swap covers exactly
 * the one audited seam and a new direct import lands in the browser-reachable
 * bundles where `check:browser-reachable-entries` refuses it at this producer.
 */
const SERVER_ONLY_GRAMMAR_ARM = /[\\/]pg-url-grammar\.server$/;

/** The esbuild namespace of the Node-side copies, and the entry-point spelling that selects it. */
const NODE_SIDE = 'node-side';
const NODE_SIDE_ENTRY = `${NODE_SIDE}:`;

/** Marks a resolution asked on behalf of a Node-side module, so the browser swap stands aside for it. */
const NODE_SIDE_RESOLVE = { nodeSide: true };

/** The output name of an entry: `src/data/index.ts` → `data/index`. */
const outName = (entry: string): string => entry.replace(/^src\//, '').replace(/\.ts$/, '');

/**
 * [#8133] Every JS output of this package, as ONE esbuild module graph, so
 * that a module two entries reach is ONE module in ONE shared chunk, and the
 * symbol it defines is the same object through either entry
 * (`@objectstack/spec`'s `defineConnector` IS `@objectstack/spec/integration`'s).
 *
 * The per-entry layout this replaced inlined each entry's whole graph into its
 * own bundle, so a consumer importing several subpaths bundled several copies
 * of every schema they share: measured on `@objectstack/spec@18.0.0`, the
 * symbols objectui's console imports cost 1,542 KB gzipped from that layout and
 * 452 KB from one graph, and `FieldSchema` was defined in 14 published files.
 * `sideEffects: false` and `pureSchemaConstruction` (#10031) let a bundler drop
 * what one entry never reaches; they cannot merge copies across entries. Only
 * shared chunks can.
 *
 * ## Why one graph needs two copies of a few modules
 *
 * A browser bundler loads the ordinary bundles of every entry outside
 * `browserConditionedEntries`, so those must never link the pg-grammar arm's
 * Node-only dependency (`check:browser-reachable-entries`, rule 2). With
 * per-entry bundles, tree-shaking kept it out. With shared chunks it cannot:
 * esbuild assigns a module to a chunk by FILE-LEVEL reachability, so an entry
 * links every chunk its import graph touches, used or not — measured with a
 * bare `splitting: true`, `./shared` and `./migrations` linked the chunk that
 * imports `pg-connection-string`, the #11072 breakage. So the browser swap
 * above applies to the whole graph, and the Node outputs of the
 * `browser`-conditioned entries are built from a NODE-SIDE copy of exactly the
 * modules that reach the seam (measured: 28 of 459 at the time of writing; the
 * entry files themselves, the barrels above the driver configs, the conversion
 * and migration registries) — every other module is shared by every output,
 * Node and browser alike.
 *
 * Which modules reach the seam is not a list kept here. It is measured on each
 * build, by a metafile pre-pass over the Node graph of those entries, and the
 * pre-pass refuses when the seam is no longer in it — in which case the
 * `browser` conditions are moot and withdrawing them is a decision, not
 * something this plugin should paper over.
 *
 * Behaviour is unchanged for every output: the Node outputs of the conditioned
 * entries still run the pg grammar; every other output still never runs it
 * (the per-entry bundles of those entries linked no pg grammar at all, which
 * `check:browser-reachable-entries` held), and now carries its browser twin
 * where a chunk it shares reaches the driver configs. The same symbol is the
 * same object across all outputs except the exports of the node-side modules,
 * which keep one object per side.
 */
const oneModuleGraph: Plugin = {
  name: 'one-module-graph',
  async setup(build) {
    const cwd = build.initialOptions.absWorkingDir ?? process.cwd();
    // A copy, never an edit in place: tsup hands the SAME entry object to the
    // ESM and the CJS run, so an in-place edit would hide these entries from
    // whichever run starts second.
    const points = { ...(build.initialOptions.entryPoints as Record<string, string>) };
    const nodeSideSources: string[] = [];
    for (const [out, source] of Object.entries(points)) {
      if (out.startsWith('browser/') || !browserConditionedEntries.includes(source)) continue;
      points[out] = NODE_SIDE_ENTRY + source;
      nodeSideSources.push(source);
    }
    build.initialOptions.entryPoints = points;
    const nodeSide = nodeSideSources.length > 0 ? await modulesReachingTheSeam(build, cwd, nodeSideSources) : new Set();
    const toKey = (path: string): string => relative(cwd, path).split(sep).join('/');

    build.onResolve({ filter: new RegExp(`^${NODE_SIDE_ENTRY}`) }, (args) =>
      args.kind === 'entry-point' ? { path: args.path.slice(NODE_SIDE_ENTRY.length), namespace: NODE_SIDE } : undefined,
    );
    build.onResolve({ filter: SERVER_ONLY_GRAMMAR_ARM, namespace: 'file' }, (args) =>
      args.pluginData?.nodeSide === true ? undefined : { path: join(dirname(args.importer), 'pg-url-grammar.browser.ts') },
    );
    // An import made by a node-side module: resolved as usual, minus the swap,
    // then kept on the node side only when its target reaches the seam.
    build.onResolve({ filter: /.*/, namespace: NODE_SIDE }, async (args) => {
      const resolved = await build.resolve(args.path, {
        kind: args.kind,
        importer: args.importer,
        resolveDir: args.resolveDir,
        namespace: 'file',
        pluginData: NODE_SIDE_RESOLVE,
      });
      if (resolved.errors.length > 0) return { errors: resolved.errors };
      if (!resolved.external && resolved.namespace === 'file' && nodeSide.has(toKey(resolved.path))) {
        return { path: toKey(resolved.path), namespace: NODE_SIDE };
      }
      const { path, external, namespace, sideEffects, suffix } = resolved;
      return { path, external, namespace, sideEffects, suffix };
    });
    build.onLoad({ filter: /.*/, namespace: NODE_SIDE }, async (args) => {
      const file = join(cwd, args.path);
      const source = await readFile(file, 'utf8');
      return { contents: markPureConstruction(source, file) ?? source, loader: 'ts', resolveDir: dirname(file) };
    });
  },
};

/**
 * The source modules, keyed by their path relative to `cwd`, from which the
 * seam is reachable in the Node graph of `sources` — the set that needs a
 * node-side copy. Refuses when the seam is not in that graph.
 */
async function modulesReachingTheSeam(
  build: Parameters<Plugin['setup']>[0],
  cwd: string,
  sources: readonly string[],
): Promise<ReadonlySet<string>> {
  const { metafile } = await build.esbuild.build({
    entryPoints: [...sources],
    absWorkingDir: cwd,
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    outdir: 'node-side-probe',
    logLevel: 'silent',
  });
  const importers = new Map<string, string[]>();
  const reached = new Set<string>();
  for (const [file, input] of Object.entries(metafile.inputs)) {
    for (const imported of input.imports) {
      if (imported.external) continue;
      if (imported.original !== undefined && SERVER_ONLY_GRAMMAR_ARM.test(imported.original)) reached.add(imported.path);
      importers.set(imported.path, [...(importers.get(imported.path) ?? []), file]);
    }
  }
  if (reached.size === 0) {
    throw new Error(
      `one-module-graph: no module of the Node graph of ${sources.join(', ')} imports the pg-grammar arm ` +
        `(${SERVER_ONLY_GRAMMAR_ARM}). Either the seam moved — update SERVER_ONLY_GRAMMAR_ARM — or these ` +
        'entries no longer reach the driver-config validators, and their `browser` conditions are moot: ' +
        'withdrawing them is a decision, not something this build should paper over.',
    );
  }
  const pending = [...reached];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    for (const importer of importers.get(file) ?? []) {
      if (!reached.has(importer)) {
        reached.add(importer);
        pending.push(importer);
      }
    }
  }
  return reached;
}

/**
 * Generate DTS separately to avoid memory issues — this pass is by far the
 * heaviest thing this package's build does, and `package.json` runs it under an
 * explicit `--max-old-space-size` for a reason worth stating where the next
 * author will look.
 *
 * ⚠️ THE HEAP CEILING MUST FIT THE SMALLEST CONTAINER THIS BUILD RUNS IN.
 * `--max-old-space-size` is a promise to V8 that the memory is there: below it,
 * V8 defers major GCs and lets the resident set grow. A ceiling ABOVE the
 * container's memory therefore does not "allow a big build", it converts a
 * recoverable JS heap error into a kernel SIGKILL — the process is killed at
 * the container limit long before V8 ever considers the ceiling reached, and
 * exit 137 carries no diagnostic at all.
 *
 * That is not hypothetical: at a 12288 ceiling this pass was killed on every
 * Vercel docs deploy for two days (`@objectstack/spec:build` exit 137), because
 * the docs site is built by `turbo run build --filter=@objectstack/docs` inside
 * one fixed-memory build container and this package is its only workspace
 * dependency — so this pass meets the container's limit ALONE, with no
 * parallelism to cap.
 *
 * 6144 is the largest ceiling whose WORST case still fits: V8 cannot exceed
 * it, and the pass's non-heap overhead measures ~250 MB, so the bound is
 * ~6.4 GB inside an 8 GB container.
 *
 * ONE `ts.Program` FOR ALL ENTRIES — held by a patch, not by tsup. tsup 8.5.1
 * runs this pass through its bundled rollup-plugin-dts 6.1.1, whose
 * `createPrograms` groups entries by a directory key. tsup always passes the
 * tsconfig path, and on that path every entry after the first was keyed by its
 * OWN directory (the same code is in rollup-plugin-dts 6.5.1). So each entry
 * above got its own program, which parsed, bound and emitted its whole
 * reachable graph again: the peak grew with entries × graph, not with the
 * graph. `patches/tsup@8.5.1.patch` (wired in `pnpm-workspace.yaml`'s
 * `patchedDependencies`) keys every entry by the tsconfig's directory, so the
 * entries share one program (18 when the table below was measured, 19 since the
 * `./migrations` split). The patch names the exact tsup version, and
 * `pnpm install` refuses a patch that matches no installed package, so a tsup
 * bump cannot drop it silently. ⇒ On a tsup bump, re-derive the patch or
 * retire it, then re-measure this table. If this pass ever shows one program
 * per entry again, the entries are back to one program each.
 *
 * `noCheck`: rollup-plugin-dts forces `noEmitOnError`, which makes the program
 * also semantically CHECK each file it emits — a type check
 * the `typecheck` script (`tsc --noEmit` over this same tsconfig, run by the
 * required `TypeScript Type Check` job) already performs once. `noCheck` drops
 * only that duplicate. Syntactic, option, global and declaration diagnostics
 * still fail the pass, so a declaration that cannot be emitted still stops the
 * build; a plain type error in `src/` is `typecheck`'s to report, not this
 * pass's.
 *
 * Measured on 8113763026's source, DTS pass alone at the 6144 ceiling, inside a
 * cgroup capped at 8192 MB. Live heap is the largest heap V8 kept after a
 * mark-compact (`--trace-gc`); peak RSS is the peak anonymous RSS of the whole
 * process tree; wall times are shared-box readings:
 *
 *     pass (both with noCheck)            programs   live heap   peak RSS   wall
 *     one program per entry (unpatched)      18       4997 MB    5694 MB    153s
 *     one program (patched, this tree)        1        882 MB    3537 MB     41s
 *
 * The patched run did only 4 mark-compacts, so its live-heap figure is a
 * lower bound; its largest heap before a mark-compact was 1677 MB. The whole
 * `build` script went 189s → 87s. For scale, `tsc --noEmit` over the whole
 * package peaked at 1103 MB live on 8cdbe0c6e5.
 *
 * BYTE-STABLE FOR ONE TREE, ORDER-SENSITIVE ACROSS TREES. TypeScript prints
 * union members, and the members of object types derived from them, in
 * type-creation order, and in one shared program that order follows emit
 * order. The bundled rollup-plugin-dts emitted each file when rollup
 * transformed it, in the order rollup's async loads happened to finish, so
 * two builds of one commit wrote different bytes and chunk names (18 of 134
 * files on 1f13eb31, #30061). The same `patches/tsup@8.5.1.patch` now emits
 * every source file once, in the program's own file order, before rollup
 * reads any of them. Two builds of one tree are byte-identical, chunk names
 * included, and `scripts/dts-emit-order.pin.test.ts` pins that.
 *
 * The order is still the PROGRAM's. A change that moves the program's file
 * order (an entry added or reordered, an import moved, a module split in two)
 * can reorder members in files it never touched. The one-program pass also
 * reordered top-level statements and `import`/`export` specifiers against the
 * per-entry programs, and named one shared chunk after a different module
 * (`data-engine` → `analytics.zod`). Normalise all of those (sort union and
 * property-only type-literal members, statements and specifiers; strip chunk
 * hashes; pair chunks by content), and the unpatched and patched trees are the
 * same tree: 130 files, 0 differing. ⇒ Compare the declaration trees of two
 * DIFFERENT sources in that order-insensitive form, never by a byte digest; a
 * byte digest answers only "same source, same bytes?".
 *
 * If this pass starts failing with `ERR_WORKER_OUT_OF_MEMORY`, the live type
 * graph has outgrown 6144 — that is a loud, actionable failure and the point of
 * the ceiling. ⛔ Do not "fix" it by raising the number past what the build
 * container has; that trades this error back for the silent exit 137. First
 * check that the pass still builds ONE program (above). Then shrink the graph,
 * or split the pass across entries. A split redraws the shared chunks and
 * changes what publishes, so it needs that reviewed first.
 */
const isDts = process.env.BUILD_DTS === 'true';

// The per-entry options. The DTS pass reads exactly these (declarations once
// per entry, one program — the docblock above). Exported for
// `scripts/pure-schema-construction.test.ts`, which builds single entries with
// them; the published JS is `jsConfig` below, which derives from them.
export const mainConfig: Options = {
  entry: entries,
  splitting: false,
  sourcemap: true,
  clean: !isDts, // Only clean on main build, not on DTS pass
  // Only generate DTS on the explicit pass, without JS; `noCheck` per the docblock above.
  dts: !isDts ? false : { only: true, compilerOptions: { noCheck: true } },
  format: ['esm', 'cjs'],
  target: 'es2020',
  treeshake: true,
  esbuildPlugins: [pureSchemaConstruction],
  esbuildOptions: dropSourcesContent,
};

/**
 * Every JS output, as one module graph with shared chunks (`oneModuleGraph`,
 * #8133): each entry at `dist/<entry>`, and the `browser`-conditioned outputs
 * (#11072) at `dist/browser/<entry>` — the same entry shapes, formats and
 * target, differing only in the grammar-arm swap. No DTS of their own: the
 * browser build's public API is identical by construction (the swapped module
 * keeps the contract), so the exports map points `browser.types` at the main
 * declarations. Chunks land at the `dist/` root, `chunk-<hash>.mjs` and
 * `chunk-<hash>.js`; nothing outside this package may name one — the exports
 * map is the only contract, and it is unchanged.
 *
 * `oneModuleGraph` goes FIRST: its node-side modules must be loaded by its own
 * `onLoad`, not by `pureSchemaConstruction`'s file-namespace reading, and it
 * annotates them the same way.
 */
const jsConfig: Options = {
  ...mainConfig,
  entry: Object.fromEntries([
    ...entries.map((entry) => [outName(entry), entry]),
    ...browserConditionedEntries.map((entry) => [`browser/${outName(entry)}`, entry]),
  ]),
  splitting: true,
  esbuildPlugins: [oneModuleGraph, pureSchemaConstruction],
};

// The DTS pass re-runs only the per-entry config; the JS pass is the one graph.
export default defineConfig(isDts ? mainConfig : jsConfig);
