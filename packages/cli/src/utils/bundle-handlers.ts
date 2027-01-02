// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The function form of `handler` (#13718, ruling 8026148607): a hook, an action,
 * a job or an upgrade script names a function that a file in `logic/` exports, and this module
 * bundles the function with what it imports into the slot's `body`. So does the
 * script step of a flow in a syncable package (`../sync/logic.ts`), which hands
 * its steps over as `flowSteps`; the flow of an app's own code does not.
 *
 *   defineHook({ …, handler: keepStock, capabilities: ['api.read'], timeoutMs: 5000 })
 *     becomes
 *   { …, timeoutMs: 5000, body: { language: 'js', source, capabilities: ['api.read'], timeoutMs: 5000 } }
 *
 * A `memoryMb` beside the function moves into the body with `capabilities`.
 *
 * ## One place, for every door
 *
 * It runs where the config is loaded (`loadConfig`, and `os serve`'s own load),
 * so `os build`, `os validate`, `os lint`, `os verify`, `os dev` and `os serve`
 * read one stack with one text in it. A definition that cannot be bundled is
 * left as it was written and comes back as a {@link HandlerRefusal}; the
 * commands that ship or judge the app stop on it.
 *
 * ## From the function to its file
 *
 * The config is itself a bundle by the time its functions are values, so a
 * function does not know its file. {@link logicExportsPlugin} makes each file
 * under `src/logic/` or `src/PACKAGE/logic/` hand its own exports to a table
 * while the config is loaded, and the table is looked up by the function's
 * identity. That is also why only a direct export can be a handler: nothing
 * else is in the table, and nothing else can be imported by the entry the
 * bundler is given.
 *
 * ## The text
 *
 * esbuild bundles the entry `import { NAME } from './src/logic/FILE'` into one
 * closed function, so a shared file may have a top-level `input` or `ctx` of
 * its own. The text depends on the sources and the esbuild version alone: the
 * options are fixed, the app's tsconfig is not read, and paths are relative to
 * the app. The version is pinned in this package's `package.json`.
 *
 * It has no indentation and no comments, and keeps the names of the sources, so
 * an error of the sandbox still says which function it was in. Each statement
 * begins a line ({@link inLines}), so a line number and the text of a line say
 * where something failed, also to a reader that has no source map.
 *
 * ## The two forms
 *
 * On an action and a job a function in `handler` is always this form. On a hook
 * it is this form when `capabilities` stands beside it; a hook function without
 * `capabilities` is lowered from its text as before (`./lower-callables.ts`),
 * with a warning when it is an export of a `logic/` file.
 */

import fs from 'node:fs';
import { builtinModules, SourceMap } from 'node:module';
import path from 'node:path';
import { injectFileScopePlugin, loadTsConfig, tsconfigPathsToRegExp } from 'bundle-require';
import type { Metafile, OnLoadArgs, OnLoadResult, Plugin, PluginBuild } from 'esbuild';
import ts from 'typescript';
import { FLOW_SCRIPT_CAPABILITIES, ScriptConfigSchema, flowScriptCapabilityRefusal } from '@objectstack/spec/automation';
import { HookSchema } from '@objectstack/spec/data';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { JobSchema, UpgradeScriptSchema } from '@objectstack/spec/system';
import { ActionSchema } from '@objectstack/spec/ui';
import { bodyChecksum, decodedMapSource } from './body-maps.js';
import { detectFreeIdentifiers } from './detect-free-identifiers.js';
import { sandboxRefusalReason, type SandboxRefusalId } from './extract-hook-body.js';
import { metadataFileInfix } from './metadata-file-name.js';
import { traceContext, type HandlerSlot } from './trace-context-capabilities.js';

/**
 * The esbuild version the text of a bundled body is defined by: the exact
 * version `package.json` depends on (a test holds the two together). An app can
 * override it, for a security fix for example, and still builds; it is then told
 * that its text can differ from the text another machine makes.
 */
export const HANDLER_BUNDLER_VERSION = '0.28.2';

const KB = 1024;
/** Above this a hook is remarked on: its text is parsed on every record it fires for. */
const HOOK_REMARK_BYTES = 8 * KB;
const MAX_BYTES: Readonly<Record<HandlerSlot, number>> = { hook: 32 * KB, action: 192 * KB, job: 192 * KB, 'upgrade script': 192 * KB, flow: 192 * KB };

const SCRIPT_FILE_RE = /\.[cm]?[jt]sx?$/;

/** A function, and the `logic/` file and name it is exported under. */
export interface LogicExport {
  /** Absolute path of the file. */
  readonly file: string;
  readonly name: string;
}
export type LogicExports = ReadonlyMap<unknown, LogicExport>;

/** One `handler` function that was bundled into a `body`. */
export interface BundledHandler {
  readonly slot: HandlerSlot;
  readonly name: string;
  /** App-relative path of the file that exports the function, with `/`. */
  readonly file: string;
  readonly export: string;
  readonly bytes: number;
  /** Every file in the bundle, app-relative: the ones the type check judges (`./typecheck-handlers.ts`). */
  readonly files: readonly string[];
  /** The type of the `ctx` the slot hands to the function, as TypeScript text. */
  readonly context: string;
  /** The definition with its `body`, as the bundled stack holds it. */
  readonly definition: Readonly<Record<string, unknown>>;
  /** The sha256 of `body.source`, by which its map is found. */
  readonly checksum: string;
  /**
   * The source map of `body.source` (version 3, as a JSON text): line 1 of the
   * map is line 1 of the source as stored, and `sources` are app-relative
   * paths. `os build` writes it beside the artifact (`./body-maps.ts`);
   * `body` never carries it.
   */
  readonly map: string;
}

/** Why one definition could not be bundled. */
export interface HandlerRefusal {
  readonly slot: HandlerSlot;
  /** The name of the definition. */
  readonly name: string;
  /** The definition and its function, then the reason: complete on its own. */
  readonly message: string;
}

/** What is said about a definition that is not refused. */
export interface HandlerRemark extends HandlerRefusal {
  /** `--strict` of `os lint` and `os validate` counts a `warning`; an `info` stays advisory (`os lint`: a suggestion). */
  readonly severity: 'warning' | 'info';
}

export interface HandlerBundling {
  readonly bundled: readonly BundledHandler[];
  readonly refusals: readonly HandlerRefusal[];
  readonly warnings: readonly HandlerRemark[];
}

const NOTHING_BUNDLED: HandlerBundling = { bundled: [], refusals: [], warnings: [] };

// ── Where a file stands in the app ──────────────────────────────────────────

/** `src/logic/a.ts` or `src/PACKAGE/logic/a.ts`, judged on an app-relative path with `/`. */
const LOGIC_FILE_RE = /^src\/(?:([^/]+)\/)?logic\/.+$/;

/**
 * `file` relative to `root`, with `/` on every platform, or `null` when it lies
 * outside. `p` is the platform's path module, a parameter so that the Windows
 * reading is tested on every machine.
 */
export function appRelative(root: string, file: string, p: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'> = path): string | null {
  const rel = p.relative(root, file);
  if (rel === '' || p.isAbsolute(rel)) return null;
  const posix = rel.split(p.sep).join('/');
  return posix === '..' || posix.startsWith('../') ? null : posix;
}

/** The `logic/` folder a file is in: the app's (`null`), a package's (its folder), or none (`undefined`). */
export function logicOwner(relative: string | null): string | null | undefined {
  const match = relative === null ? null : LOGIC_FILE_RE.exec(relative);
  return match ? (match[1] ?? null) : undefined;
}

/** Where the functions of handlers live, and the files a bundle may take in. */
export interface LogicLayout {
  /** The folder every imported file is in, relative to the root, with its `/`. */
  readonly sources: string;
  /** The `logic/` folder a file is in, as {@link logicOwner} answers it. */
  ownerOf(relative: string | null): string | null | undefined;
}

const APP_LAYOUT: LogicLayout = { sources: 'src/', ownerOf: logicOwner };

/** [ADR-0171] A syncable package, whose root is its own folder: `logic/`, and nothing outside it. */
export const SYNCED_PACKAGE_LAYOUT: LogicLayout = {
  sources: 'logic/',
  ownerOf: (relative) => (relative?.startsWith('logic/') ? null : undefined),
};

/** The app root of a config file, as the bundler reports paths: with symbolic links resolved. */
export function appRootOf(configPath: string): string {
  const dir = path.dirname(path.resolve(configPath));
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
}

function hasLogicFolder(root: string): boolean {
  const src = path.join(root, 'src');
  try {
    if (fs.statSync(path.join(src, 'logic'), { throwIfNoEntry: false })?.isDirectory()) return true;
    return fs.readdirSync(src, { withFileTypes: true }).some((entry) =>
      entry.isDirectory() && fs.statSync(path.join(src, entry.name, 'logic'), { throwIfNoEntry: false })?.isDirectory());
  } catch {
    return false;
  }
}

/** The file-name endings of definition files (`hook`, `action`, `object`, …), from the metadata type registry. */
const definitionInfixes = new Set(
  DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => metadataFileInfix(entry.type)).filter((infix) => infix !== null),
);

function isDefinitionFile(relative: string): boolean {
  const infix = /\.([^./]+)\.[cm]?[jt]sx?$/.exec(relative)?.[1];
  return infix !== undefined && definitionInfixes.has(infix);
}

// ── The table of exports, made while the config is loaded ───────────────────

const TABLE_MODULE = 'objectstack:logic-exports';
/**
 * The name of the table wherever the load declares it. esbuild renames a local
 * variable that shares a name with a top-level one, in the author's functions
 * too, so a plain name here would change the text of inline handlers.
 */
const TABLE = '__objectstackLogicExports';

/**
 * The statements that hand a file's own functions to the table. Only what the
 * file declares itself: a function it exports again is handed over by the file
 * that has it. Its names are used as they are and not through a namespace
 * import, for which esbuild would declare one more top-level name.
 */
function registration(file: string, table: string): string {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const declared = new Set<string>();
  const exported = new Map<string, string>();
  let hasDefault = false;
  for (const statement of sf.statements) {
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) ?? [] : [];
    const has = (kind: ts.SyntaxKind): boolean => modifiers.some((modifier) => modifier.kind === kind);
    if (has(ts.SyntaxKind.DefaultKeyword) || (ts.isExportAssignment(statement) && !statement.isExportEquals)) hasDefault = true;
    const names = ts.isFunctionDeclaration(statement) && statement.name && statement.body ? [statement.name.text]
      : ts.isVariableStatement(statement) && !has(ts.SyntaxKind.DeclareKeyword)
        ? statement.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [d.name.text] : []))
        : [];
    for (const name of names) {
      declared.add(name);
      if (has(ts.SyntaxKind.ExportKeyword) && !has(ts.SyntaxKind.DefaultKeyword)) exported.set(name, name);
    }
  }
  for (const statement of sf.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || !statement.exportClause) continue;
    if (statement.isTypeOnly || !ts.isNamedExports(statement.exportClause)) continue;
    for (const { name, propertyName, isTypeOnly } of statement.exportClause.elements) {
      const local = (propertyName ?? name).text;
      if (isTypeOnly || !declared.has(local)) continue;
      if (name.text === 'default') hasDefault = true;
      else exported.set(name.text, local);
    }
  }
  const members = [...exported].map(([name, local]) => `${JSON.stringify(name)}: ${local}`);
  if (hasDefault) members.push(`default: ${TABLE}Default`);
  return `import { ${TABLE} } from ${table};\n`
    + (hasDefault ? `import { default as ${TABLE}Default } from ${JSON.stringify(`./${path.basename(file)}`)};\n` : '')
    + `${TABLE}.push([${JSON.stringify(file)}, { ${members.join(', ')} }]);`;
}

/**
 * An esbuild plugin for the load of `configPath`, or `undefined` for an app
 * with no `logic/` folder, whose load stays exactly as it was. Read the table
 * back with {@link takeLogicExports}.
 */
export function logicExportsPlugin(configPath: string): Plugin | undefined {
  const root = appRootOf(configPath);
  if (!hasLogicFolder(root)) return undefined;
  const entry = path.join(root, path.basename(configPath));
  return {
    name: 'objectstack:logic-exports',
    setup(build) {
      // bundle-require gives each file its own `__dirname`, `__filename` and
      // `import.meta.url` in an `onLoad` of its own, and esbuild runs one
      // `onLoad` per file: run bundle-require's for the files taken here.
      let withFileScope: ((args: OnLoadArgs) => OnLoadResult) | undefined;
      injectFileScopePlugin().setup({
        initialOptions: {},
        onLoad: (_options: unknown, load: (args: OnLoadArgs) => OnLoadResult) => { withFileScope = load; },
      } as unknown as PluginBuild);

      build.onResolve({ filter: /^objectstack:logic-exports$/ }, (args) => ({ path: args.path, namespace: TABLE_MODULE }));
      build.onLoad({ filter: /.*/, namespace: TABLE_MODULE }, () => ({
        contents: `export const ${TABLE} = [];`, loader: 'js',
      }));
      build.onLoad({ filter: SCRIPT_FILE_RE, namespace: 'file' }, (args) => {
        const isEntry = args.path === entry;
        if (!isEntry && logicOwner(appRelative(root, args.path)) === undefined) return undefined;
        const loaded = withFileScope?.(args);
        if (!loaded) return undefined;
        const table = JSON.stringify(TABLE_MODULE);
        const tail = isEntry
          ? `export { ${TABLE} } from ${table};`
          : registration(args.path, table);
        return { ...loaded, contents: `${String(loaded.contents)}\n;${tail}\n` };
      });
    },
  };
}

/**
 * The table of a loaded config module, and the module without it. The table is
 * no export of the author's: left in place it would become a stack key.
 */
export function takeLogicExports(mod: any): { mod: any; logicExports: LogicExports } {
  const logicExports = new Map<unknown, LogicExport>();
  const table = mod?.[TABLE] as Array<[string, Record<string, unknown>]> | undefined;
  if (!Array.isArray(table)) return { mod, logicExports };
  for (const [file, exports] of table) {
    // A name of its own reads better in a message than `default`.
    for (const name of Object.keys(exports).sort((a, b) => Number(a === 'default') - Number(b === 'default'))) {
      const value = exports[name];
      if (typeof value === 'function' && !logicExports.has(value)) logicExports.set(value, { file, name });
    }
  }
  const { [TABLE]: _table, ...rest } = mod;
  return { mod: rest, logicExports };
}

// ── Bundling one function ───────────────────────────────────────────────────

/** A reason a function cannot be a body. The caller adds whose function it is. */
class Refusal extends Error {}

interface Bundle {
  /** What `body.source` holds. */
  source: string;
  map: string;
  files: string[];
  /** What is said about its size, when it is large and not refused. */
  sizeRemark?: string;
}

const BUILTIN_MODULES = new Set(builtinModules);

/** Top level of nothing but types and `export const NAME = LITERAL`: a file of constants. */
function isConstantFile(file: string): boolean {
  if (file.endsWith('.json')) return true;
  if (!SCRIPT_FILE_RE.test(file)) return false;
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const literal = (node: ts.Expression): boolean => {
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      return literal(node.expression);
    }
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) return true;
    if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)) return true;
    if (ts.isPrefixUnaryExpression(node)) return literal(node.operand);
    if (ts.isArrayLiteralExpression(node)) return node.elements.every(literal);
    return ts.isObjectLiteralExpression(node) && node.properties.every((property) =>
      ts.isPropertyAssignment(property) && !ts.isComputedPropertyName(property.name) && literal(property.initializer));
  };
  return sf.statements.every((statement) => {
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return true;
    if (ts.isImportDeclaration(statement)) return statement.importClause?.isTypeOnly === true;
    if (ts.isExportDeclaration(statement)) return statement.isTypeOnly;
    return ts.isVariableStatement(statement)
      && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0
      && statement.declarationList.declarations.every((d) => d.initializer !== undefined && literal(d.initializer));
  });
}

/** The first import cycle met on the way from `first`, as the files it goes through, or `undefined`. */
function importCycle(inputs: Metafile['inputs'], first: string): string[] | undefined {
  const done = new Set<string>();
  const trail: string[] = [];
  const visit = (file: string): string[] | undefined => {
    const at = trail.indexOf(file);
    if (at >= 0) return [...trail.slice(at), file];
    if (done.has(file)) return undefined;
    trail.push(file);
    for (const { path: next } of inputs[file]?.imports ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    trail.pop();
    done.add(file);
    return undefined;
  };
  return visit(first);
}

/** Refuse an import that a body cannot carry; `importer` and the target are app-relative. */
function importRules(root: string, layout: LogicLayout, owner: string | null, tsconfigAliases: readonly RegExp[]): Plugin {
  return {
    name: 'objectstack:handler-imports',
    setup(build) {
      const refuse = (text: string) => ({ errors: [{ text }] });
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData === 'resolved' || args.kind === 'entry-point') return undefined;
        const importer = args.namespace === 'file' ? appRelative(root, args.importer) ?? args.importer : '';
        const imports = `${importer} imports`;
        const spec = args.path;
        if (!/^\.{1,2}(?:\/|$)/.test(spec) && !path.isAbsolute(spec)) {
          if (spec.startsWith('node:') || BUILTIN_MODULES.has(spec.split('/', 1)[0])) {
            return refuse(`${imports} \`${spec}\`, a Node module. A script runs in a sandbox that has none.`);
          }
          if (spec.startsWith('#') || tsconfigAliases.some((rx) => rx.test(spec))) {
            return refuse(`${imports} \`${spec}\`, a path alias. Import the file by its relative path.`);
          }
          return refuse(`${imports} the package \`${spec}\`. A script runs in a sandbox without packages; `
            + 'a type is fine, as `import type`.');
        }
        const found = await build.resolve(spec, {
          importer: args.importer, resolveDir: args.resolveDir, kind: args.kind, pluginData: 'resolved',
        });
        if (found.errors.length > 0) return { errors: found.errors };
        const relative = appRelative(root, found.path);
        const target = relative ?? found.path;
        if (relative === null || !relative.startsWith(layout.sources)) {
          return refuse(`${imports} ${target}, which is outside \`${layout.sources}\`.`);
        }
        const targetOwner = layout.ownerOf(relative);
        if (targetOwner !== undefined && targetOwner !== null && targetOwner !== owner) {
          return refuse(`${imports} ${target}, which belongs to the package in \`src/${targetOwner}/\`. `
            + 'Move what both need to `src/logic/`.');
        }
        if (isDefinitionFile(relative)) {
          return refuse(`${imports} ${target}, a definition file. Move the shared value to a file in \`logic/\`.`);
        }
        if (targetOwner === undefined && !isConstantFile(found.path)) {
          return refuse(`${imports} ${target}, which is not in \`logic/\` and holds more than constants. `
            + 'Move the function to a file in `logic/`.');
        }
        return { path: found.path };
      });
    },
  };
}

const PARAMETERS: Readonly<Record<HandlerSlot, string>> = { hook: 'ctx', action: 'input, ctx', job: 'ctx', 'upgrade script': 'ctx', flow: 'ctx' };

/** Bundle one exported function and judge the text it becomes. Throws {@link Refusal}. */
async function bundleFunction(
  root: string,
  from: LogicExport,
  slot: HandlerSlot,
  capabilities: readonly string[],
  tsconfigAliases: readonly RegExp[],
  layout: LogicLayout,
): Promise<Bundle> {
  const { build } = await import('esbuild');
  const file = appRelative(root, from.file) as string;
  const result = await build({
    stdin: {
      contents: `import { ${from.name} as handler } from ${JSON.stringify(`./${file}`)};\n__handler = handler;\n`,
      resolveDir: root,
      sourcefile: 'handler',
      loader: 'js',
    },
    absWorkingDir: root,
    bundle: true,
    write: false,
    outfile: 'handler.js',
    format: 'iife',
    platform: 'neutral',
    target: 'es2022',
    charset: 'utf8',
    treeShaking: true,
    legalComments: 'none',
    // `inLines` brings the lines back. ⛔ Not `lineLimit`: that breaks a long string in the middle, with a backslash.
    minifyWhitespace: true,
    sourcemap: 'external',
    sourcesContent: false,
    tsconfigRaw: '{}',
    metafile: true,
    logLevel: 'silent',
    plugins: [importRules(root, layout, layout.ownerOf(file) ?? null, tsconfigAliases)],
  }).catch((error: { errors?: Array<{ text: string; location?: { file: string; line: number } | null }> }) => {
    if (!Array.isArray(error.errors)) throw error;
    const lines = error.errors.map(({ text, location }) => {
      // An import refusal names its file already; add the line to it.
      if (!location) return text;
      return text.startsWith(`${location.file} imports`)
        ? text.replace(location.file, `${location.file}:${location.line}`)
        : `${location.file}:${location.line}: ${text}`;
    });
    throw new Refusal([...new Set(lines)].join('\n'));
  });

  const cycle = importCycle(result.metafile.inputs, file);
  if (cycle) throw new Refusal(`import cycle: ${cycle.join(' → ')}. Move what both need into a third file.`);

  const output = (ending: string): string => result.outputFiles.find((f) => f.path.endsWith(ending))?.text ?? '';
  const parsedMap = JSON.parse(output('.map')) as { mappings: string; sources: string[] };
  const { code, mappings } = inLines(output('.js'), parsedMap.mappings);
  const source = `let __handler;\n${code}return await __handler(${PARAMETERS[slot]});`;
  // One line stands before the bundle.
  parsedMap.mappings = `;${mappings}`;
  parsedMap.sources = parsedMap.sources.map(decodedMapSource);

  const problems = judge(source, parsedMap, slot, capabilities);
  const bytes = Buffer.byteLength(source, 'utf8');
  const largest = (): string => {
    const parts = Object.entries(Object.values(result.metafile.outputs).find((o) => Object.keys(o.inputs).length > 0)?.inputs ?? {})
      .sort(([, a], [, b]) => b.bytesInOutput - a.bytesInOutput).slice(0, 3);
    return `The largest files: ${parts.map(([f, { bytesInOutput }]) => `${f} (${kilobytes(bytesInOutput)})`).join(', ')}.`;
  };
  if (bytes > MAX_BYTES[slot]) {
    problems.push(`the bundle is ${kilobytes(bytes)}, and ${slot === 'action' || slot === 'upgrade script' ? 'an' : 'a'} ${slot} may have `
      + `${kilobytes(MAX_BYTES[slot])}. ${largest()}`);
  }
  if (problems.length > 0) throw new Refusal(problems.join('\n'));
  const sizeRemark = slot === 'hook' && bytes > HOOK_REMARK_BYTES
    ? `the bundle is ${kilobytes(bytes)}. A hook runs for every record, and its text is read each time: keep it under `
      + `${kilobytes(HOOK_REMARK_BYTES)}. ${largest()}`
    : undefined;
  const files = Object.keys(result.metafile.inputs).filter((input) => input.startsWith(layout.sources)).sort();
  return { source, map: JSON.stringify(parsedMap), files, sizeRemark };
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The first number of a segment of a source map, and what stands after it. */
function firstNumber(segment: string): { value: number; rest: string } {
  let [value, shift, i] = [0, 0, 0];
  for (let more = true; more; i++, shift += 5) {
    const digit = BASE64.indexOf(segment[i]);
    value += (digit & 31) << shift;
    more = (digit & 32) !== 0;
  }
  return { value: value & 1 ? -(value >> 1) : value >> 1, rest: segment.slice(i) };
}

/** A number of a source map that is not below zero. */
function encoded(value: number): string {
  let text = '';
  let left = value << 1;
  do {
    const digit = left & 31;
    left >>= 5;
    text += BASE64[left > 0 ? digit | 32 : digit];
  } while (left > 0);
  return text;
}

/**
 * A bundle that esbuild printed without blanks, with each statement on a line
 * of its own, and its mappings for that. In one long line a line number says
 * nothing, the log would show the start of the bundle for every error, and a
 * check that reads the text to the end of a line would read all of it.
 *
 * A line break before a statement changes nothing of what the code does. Of the
 * mappings only the columns change: the other numbers of a segment are counted
 * from the segment before it, across lines.
 */
export function inLines(code: string, mappings: string): { code: string; mappings: string } {
  const sf = ts.createSourceFile('handler.js', code, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const starts: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStatement(node) && !ts.isBlock(node) && !ts.isEmptyStatement(node)) starts.push(node.getStart(sf));
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const lines: string[] = [];
  const mapped: string[] = [];
  const mappedBefore = mappings.split(';');
  let next = 0;
  let offset = 0;
  // ⛔ Not by the lines of TypeScript: it also ends one at U+2028, and a source map does not.
  for (const [index, line] of code.split('\n').entries()) {
    const columns = [0];
    for (; next < starts.length && starts[next] <= offset + line.length; next++) {
      const column = starts[next] - offset;
      if (column > columns[columns.length - 1]) columns.push(column);
    }
    offset += line.length + 1;
    const segments: string[][] = columns.map(() => []);
    let [column, piece, before] = [0, 0, 0];
    for (const segment of (mappedBefore[index] ?? '').split(',')) {
      if (segment === '') continue;
      const { value, rest } = firstNumber(segment);
      column += value;
      while (piece + 1 < columns.length && columns[piece + 1] <= column) {
        piece++;
        before = 0;
      }
      const own = column - columns[piece];
      segments[piece].push(encoded(own - before) + rest);
      before = own;
    }
    columns.forEach((from, i) => {
      lines.push(line.slice(from, columns[i + 1]));
      mapped.push(segments[i].join(','));
    });
  }
  return { code: lines.join('\n'), mappings: mapped.join(';') };
}

const kilobytes = (bytes: number): string => `${Math.round((bytes / KB) * 10) / 10} KB`;

/** Names whose use an inline handler is refused for with a reason of its own. */
const NAMED_REFUSALS: Readonly<Record<string, SandboxRefusalId>> = {
  fetch: 'fetch', process: 'process', require: 'require', eval: 'eval',
};

/** Context members an inline hook handler is refused for: the member a value is read off, and its name. */
const MEMBER_REFUSALS: ReadonlyArray<{ member: string; id: SandboxRefusalId; hookContext?: true }> = [
  { member: 'ctx.api.sudo', id: 'sudo' },
  { member: 'ctx.api.object().create', id: 'create' },
  { member: 'ctx.dispatch.scope', id: 'dispatch.scope' },
  { member: 'ctx.submitted', id: 'submitted' },
  { member: 'ctx.ql', id: 'ql', hookContext: true },
  { member: 'ctx.transaction', id: 'transaction', hookContext: true },
];

/**
 * What an inline handler is judged for, asked of the bundle's syntax tree, and
 * the capabilities it uses. The inline check reads text and falls back to a
 * runtime module when it is wrong; here a wrong reading would stop a build, so
 * a word in a string, a comment, or a field named `submitted` must not count.
 */
function judge(source: string, map: unknown, slot: HandlerSlot, declared: readonly string[]): string[] {
  const head = `(async (${PARAMETERS[slot]}) => {`;
  const text = `${head}${source}\n})`;
  const sourceMap = new SourceMap(map as ConstructorParameters<typeof SourceMap>[0]);
  const sf = ts.createSourceFile('handler.js', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const at = (offset: number): string => {
    const { line, character } = sf.getLineAndCharacterOfPosition(offset);
    const entry = sourceMap.findEntry(line, character) as { originalSource?: string; originalLine?: number };
    return entry.originalSource === undefined ? '' : `${entry.originalSource}:${(entry.originalLine ?? 0) + 1}: `;
  };
  const problems = new Map<string, string>();
  const problem = (key: string, offset: number, reason: string): void => {
    if (!problems.has(key)) problems.set(key, `${at(offset)}${reason}`);
  };

  const { free, unparsed } = detectFreeIdentifiers(text.slice(1, -1));
  if (unparsed) throw new Error('the bundle of a handler function was not read back as a function');
  const missing = new Set(free);
  const visit = (node: ts.Node, ownArguments: boolean): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      problem('import', node.getStart(sf), sandboxRefusalReason('import', slot));
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const { text: name } = node.expression;
      if (name === 'globalThis') problem(name, node.getStart(sf), sandboxRefusalReason('globalThis', slot));
      const read = `${name}.${node.name.text}`;
      if (missing.has(read)) problem(read, node.getStart(sf), missingName(read));
    } else if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression)
      && node.expression.text === 'Function') {
      problem('Function', node.getStart(sf), sandboxRefusalReason('new Function', slot));
    } else if (ts.isIdentifier(node) && missing.has(node.text) && isNameUse(node)
      && !(node.text === 'arguments' && ownArguments)) {
      const refusal = Object.prototype.hasOwnProperty.call(NAMED_REFUSALS, node.text) ? NAMED_REFUSALS[node.text] : undefined;
      problem(node.text, node.getStart(sf), refusal ? sandboxRefusalReason(refusal, slot) : missingName(node.text));
    }
    const inner = ownArguments || (ts.isFunctionLike(node) && !ts.isArrowFunction(node));
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(sf, false);

  const trace = traceContext(text, slot);
  for (const { member, id, hookContext } of MEMBER_REFUSALS) {
    if (hookContext && slot === 'action') continue;
    const use = trace.members.find((m) => m.name === member);
    if (use) problem(member, use.offset, sandboxRefusalReason(id, slot));
  }
  for (const { name, spelled, offset } of trace.capabilities) {
    if (declared.includes(name)) continue;
    const refused = slot === 'flow' && !(FLOW_SCRIPT_CAPABILITIES as readonly string[]).includes(name) ? flowScriptCapabilityRefusal(name) : undefined;
    problem(name, offset, refused ? `calls \`${spelled}\`. ${refused}` : `calls \`${spelled}\`, which needs \`${name}\`. `
      + (slot === 'hook' && name === 'email.send'
        ? 'A hook cannot send mail, because a message cannot be taken back if the write rolls back: send it from an '
          + 'action, a job or a flow.'
        : `Add '${name}' to \`capabilities\`.`));
  }
  return [...problems.values()];
}

function missingName(name: string): string {
  return `\`${name}\` is not defined in the sandbox a script runs in.`
    + (name === 'console' ? ' Log with `ctx.log`, and add \'log\' to `capabilities`.' : '')
    + (name.startsWith('Intl') ? ' Of `Intl` it has `Intl.DateTimeFormat` only.' : '');
}

/** Is this identifier a use of a name, and not a key, a member or a label? */
function isNameUse(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)
    || ts.isGetAccessor(parent) || ts.isSetAccessor(parent)) return parent.name !== node;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  return !ts.isLabeledStatement(parent) && !ts.isBreakOrContinueStatement(parent);
}

// ── Every definition of a stack ─────────────────────────────────────────────

type Definition = Record<string, unknown>;

const isRecord = (value: unknown): value is Definition =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A copy that keeps what a spread drops: the marks a stack producer leaves are not enumerable. */
function copyWith<T extends object>(value: T, changes: Definition, without: readonly string[] = []): T {
  const copy = Object.create(Object.getPrototypeOf(value) as object | null, Object.getOwnPropertyDescriptors(value)) as Definition;
  for (const key of without) delete copy[key];
  for (const [key, change] of Object.entries(changes)) {
    Object.defineProperty(copy, key, { value: change, enumerable: true, writable: true, configurable: true });
  }
  return copy as T;
}

/** Map each definition of a collection (a list, or a map by name); the collection itself when none changed. */
function mapCollection(collection: unknown, each: (item: Definition, key?: string) => Definition): unknown {
  if (Array.isArray(collection)) {
    const next = collection.map((item) => (isRecord(item) ? each(item) : item));
    return next.some((item, i) => item !== collection[i]) ? next : collection;
  }
  if (!isRecord(collection)) return collection;
  const changes: Definition = {};
  for (const [key, item] of Object.entries(collection)) {
    if (!isRecord(item)) continue;
    const next = each(item, key);
    if (next !== item) changes[key] = next;
  }
  return Object.keys(changes).length > 0 ? copyWith(collection, changes) : collection;
}

type Visit = (slot: HandlerSlot, item: Definition, name: string, packageIndex: number, object?: string) => Definition;

/** `ctx` of the slot, by the context types of `@objectstack/spec`. An action on no named object may run on any. */
function contextOf(slot: HandlerSlot, item: Definition, object: unknown = item.objectName): string {
  if (slot === 'job') return 'JobContext';
  if (slot === 'upgrade script') return 'UpgradeScriptContext';
  if (slot === 'flow') return 'FlowScriptContext<any>';
  const names = (value: unknown): string =>
    [value].flat().map((name) => (name === '*' ? 'string' : `'${String(name).replace(/[\\']/g, '\\$&')}'`)).join(' | ');
  if (slot === 'action') return `ActionContext<${typeof object === 'string' ? names(object) : 'string'}, any>`;
  return `${item.batch === true ? 'BatchHookContext' : 'HookContext'}<${names(item.object)}, ${names(item.events)}>`;
}

/** Replace the hook, action, job and upgrade script definitions of a stack, in each place a stack or a package holds them. */
function mapDefinitions(config: Definition, visit: Visit): Definition {
  const mapBody = (body: Definition, packageIndex: number): Definition => {
    const changes: Definition = {};
    const set = (key: string, next: unknown): void => { if (next !== body[key]) changes[key] = next; };
    const each = (slot: HandlerSlot, object?: string) => (item: Definition, key?: string): Definition =>
      visit(slot, item, `"${String(item.name ?? key ?? '(no name)')}"${object === undefined ? '' : ` of object "${object}"`}`,
        packageIndex, object);
    set('hooks', mapCollection(body.hooks, each('hook')));
    set('jobs', mapCollection(body.jobs, each('job')));
    set('upgradeScripts', mapCollection(body.upgradeScripts, each('upgrade script')));
    set('actions', mapCollection(body.actions, each('action')));
    set('flowSteps', mapCollection(body.flowSteps, each('flow')));
    set('objects', mapCollection(body.objects, (object, key) => {
      const actions = mapCollection(object.actions, each('action', String(object.name ?? key)));
      return actions === object.actions ? object : copyWith(object, { actions });
    }));
    return Object.keys(changes).length > 0 ? copyWith(body, changes) : body;
  };
  const stack = mapBody(config, -1);
  if (!Array.isArray(config.packages)) return stack;
  const packages = config.packages.map((entry: unknown, i) => {
    if (!isRecord(entry) || !isRecord(entry.manifest)) return entry;
    const manifest = mapBody(entry.manifest, i);
    return manifest === entry.manifest ? entry : copyWith(entry, { manifest });
  });
  return packages.some((entry, i) => entry !== (config.packages as unknown[])[i]) ? copyWith(stack, { packages }) : stack;
}

/** Does this package go by the name of the folder `src/FOLDER/`? */
function goesBy(entry: unknown, folder: string): boolean {
  const manifest = isRecord(entry) && isRecord(entry.manifest) ? entry.manifest : {};
  const inner = isRecord(manifest.manifest) ? manifest.manifest : manifest;
  return [inner.id, inner.name, inner.namespace].some((name) =>
    typeof name === 'string' && name.split(/[./@]/).some((part) => part === folder));
}

/**
 * Is this definition's code a function to bundle? A hook function says so with
 * `capabilities` beside it; without them it is the older inline form.
 */
function namesHandlerFunction(slot: HandlerSlot, item: Definition): boolean {
  return typeof item.handler === 'function' && (slot !== 'hook' || item.capabilities !== undefined);
}

/**
 * The definitions of `config` that still wait for a build to write their
 * `body`, for a load that has no sources to bundle from.
 */
export function unbundledHandlers(config: unknown): string[] {
  const found = new Set<string>();
  if (isRecord(config)) {
    mapDefinitions(config, (slot, item, name) => {
      if (item.body === undefined && namesHandlerFunction(slot, item)) found.add(`${slot} ${name}`);
      return item;
    });
  }
  return [...found];
}

const DEFINITION_SCHEMAS = { hook: HookSchema, action: ActionSchema, job: JobSchema, 'upgrade script': UpgradeScriptSchema, flow: ScriptConfigSchema };

/**
 * What the schemas say about the bodies that bundling wrote: a refusal code or
 * a text key the definition does not declare, a write the platform keeps to
 * itself. `os build` and `os validate` parse the whole stack after bundling and
 * hear it there; `os serve` does not, and asks here.
 */
export function bundledBodyProblems(bundled: readonly BundledHandler[]): string[] {
  return bundled.flatMap(({ slot, name, definition }) =>
    (DEFINITION_SCHEMAS[slot].safeParse(definition).error?.issues ?? [])
      .filter((issue) => issue.path[0] === 'body')
      .map((issue) => `${slot} ${name}: ${issue.message}`));
}

/**
 * Bundle every `handler` function of the new form in `config`. Answers the
 * config itself, the same object, when it has none.
 */
export async function bundleHandlers(
  config: any,
  configPath: string,
  logicExports: LogicExports,
  layout: LogicLayout = APP_LAYOUT,
): Promise<{ config: any; bundling: HandlerBundling }> {
  if (!isRecord(config)) return { config, bundling: NOTHING_BUNDLED };

  /** One definition object, wherever the stack repeats it (a package's body and the flattened list share it). */
  interface Found { slot: HandlerSlot; item: Definition; name: string; object?: string; packages: Set<number> }
  const found = new Map<Definition, Found>();
  /** Hooks of the older form whose function stands in `logic/`: most likely a forgotten `capabilities`. */
  const older = new Map<Definition, string>();
  mapDefinitions(config, (slot, item, name, packageIndex, object) => {
    if (!namesHandlerFunction(slot, item)) {
      if (slot === 'hook' && item.body === undefined && logicExports.has(item.handler)) older.set(item, name);
      return item;
    }
    const entry = found.get(item) ?? { slot, item, name, object, packages: new Set<number>() };
    if (packageIndex >= 0) entry.packages.add(packageIndex);
    found.set(item, entry);
    return item;
  });
  if (found.size === 0 && older.size === 0) return { config, bundling: NOTHING_BUNDLED };

  const root = appRootOf(configPath);
  const bundled: BundledHandler[] = [];
  const refusals: HandlerRefusal[] = [];
  const warnings: HandlerRemark[] = [];
  const replaced = new Map<Definition, Definition>();
  const tsconfig = loadTsConfig(root)?.data as { compilerOptions?: { paths?: Record<string, string[]> } } | undefined;
  const aliases = tsconfigPathsToRegExp(tsconfig?.compilerOptions?.paths ?? {}) as RegExp[];

  // The package a `src/FOLDER/logic/` belongs to: the one that goes by the
  // folder's name, else the first that takes a handler from it.
  const packages = Array.isArray(config.packages) ? config.packages as unknown[] : [];
  const owners = new Map<string, number>();
  const ownerOf = (folder: string, asking: number): number => {
    let owner = owners.get(folder);
    if (owner === undefined) {
      const named = packages.findIndex((entry) => goesBy(entry, folder));
      owners.set(folder, (owner = named >= 0 ? named : asking));
    }
    return owner;
  };

  const describe = (slot: HandlerSlot, name: string, from: LogicExport | undefined): string =>
    `${slot} ${name}${from ? ` (${appRelative(root, from.file)}, ${from.name})` : ''}`;
  for (const [item, name] of older) {
    warnings.push({
      slot: 'hook',
      name,
      severity: 'warning',
      message: `${describe('hook', name, logicExports.get(item.handler))}: without \`capabilities\` the function is not `
        + 'bundled. The build takes its text alone, as of an inline function, and one that uses an import stays outside '
        + 'the sandbox. To bundle it, add what it may use, for example '
        + "`capabilities: ['api.read']`, or `capabilities: []` when it uses nothing.",
    });
  }

  const [first] = found.values();
  const { version } = await import('esbuild');
  if (first && version !== HANDLER_BUNDLER_VERSION) {
    warnings.push({
      slot: first.slot,
      name: first.name,
      severity: 'warning',
      message: `This app installs esbuild ${version}, and the CLI bundles \`handler\` functions with esbuild `
        + `${HANDLER_BUNDLER_VERSION}. The text of a bundled function can differ from the text another machine makes.`,
    });
  }

  await Promise.all([...found.values()].map(async ({ slot, item, name, object, packages: inPackages }) => {
    const from = logicExports.get(item.handler);
    const file = from ? appRelative(root, from.file) as string : undefined;
    const who = describe(slot, name, from);
    const refuse = (reason: string): void => {
      for (const line of reason.split('\n')) refusals.push({ slot, name, message: `${who}: ${line}` });
    };
    const capabilities = item.capabilities;
    if (!Array.isArray(capabilities)) {
      refuse(`add \`capabilities\` beside \`handler\`, for example \`capabilities: ['api.read']\`, or \`capabilities: []\` `
        + 'when the script uses nothing.');
      return;
    }
    if (!from || file === undefined) {
      refuse('`handler` must be a function that a file in `logic/` exports by name. Write `export async function NAME` '
        + 'in `src/logic/` and use NAME here.');
      return;
    }
    // Two scripts for one definition, or a slot that would never run it: the
    // definition's own schema says so, and needs both keys to say it.
    if (item.body !== undefined || item.target !== undefined || item.pull !== undefined) return;
    const folder = layout.ownerOf(file);
    for (const index of inPackages) {
      if (typeof folder !== 'string' || ownerOf(folder, index) === index) continue;
      refuse(`the function belongs to the package in \`src/${folder}/\`, and another package names it. Move it to `
        + '`src/logic/`.');
      return;
    }
    try {
      const { source, map, files, sizeRemark } = await bundleFunction(root, from, slot, capabilities as string[], aliases, layout);
      const { timeoutMs, memoryMb } = item;
      const body = {
        language: 'js',
        source,
        capabilities: [...capabilities] as string[],
        // The limit of a job and of an upgrade script is the key beside the body, which refuses a second one.
        ...(slot !== 'job' && slot !== 'upgrade script' && timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(memoryMb !== undefined ? { memoryMb } : {}),
      };
      const definition = copyWith(item, { body }, ['handler', 'capabilities', 'memoryMb', ...(slot === 'action' ? ['timeoutMs'] : [])]);
      replaced.set(item, definition);
      bundled.push({
        slot, name, file, export: from.name, bytes: Buffer.byteLength(source, 'utf8'), checksum: bodyChecksum(source),
        files, context: contextOf(slot, item, object), definition, map,
      });
      // A large hook is a choice its author may make, up to the limit that refuses.
      if (sizeRemark) warnings.push({ slot, name, severity: 'info', message: `${who}: ${sizeRemark}` });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refuse(error.message);
    }
  }));

  // The work above ends in any order; what is said about it does not.
  const byMessage = (a: HandlerRefusal, b: HandlerRefusal): number => (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);
  refusals.sort(byMessage);
  warnings.sort(byMessage);
  bundled.sort((a, b) => (`${a.slot} ${a.name}` < `${b.slot} ${b.name}` ? -1 : 1));
  const next = replaced.size > 0
    ? mapDefinitions(config, (_slot, item) => replaced.get(item) ?? item)
    : config;
  return { config: next, bundling: { bundled, refusals, warnings } };
}
