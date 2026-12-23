// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The `isolated` project's load of the platform: ONE bundle, built new for every
// run that has a file of that project (#36646).
//
// Every isolated file starts with an empty module registry, and used to load the
// platform module by module: 760 to 950 modules through vite, about 7 s a file,
// more than half of the suite's worker time. This plugin has esbuild write the
// same modules into a few hundred shared chunks once, and hands the test files
// those, which Node loads natively.
//
// ## What the bundle is made of
//
// - Its entries are every file outside this package that a file under `test/`
//   imports, by package name or by relative path, and every workspace package
//   that this package's `dependencies` reach. The second half is what the platform
//   imports by a NAME it holds in a variable (the capability providers), which no
//   scan can read.
// - It reads what the unbundled load reads: the project's own `resolve.alias`
//   (so a pin to source holds for every import inside the bundle too), else the
//   package's built `dist/`. Packages under `node_modules` stay outside it.
// - It is written to a folder of its own under the system temp directory, never
//   reused, and removed when the run's process exits. A run that was killed leaves
//   its folder behind; the next run on that machine removes it.
//
// ## When it is built
//
// In `setup` below, a `globalSetup` of the `isolated` project alone. vitest awaits
// it once, in its own process, before the first worker starts, and only for a
// project that has a file in the run. So `vitest list --filesOnly`, and a run of
// only `shared-showcase` files, build nothing and work in a checkout where nothing
// is built, while a run that needs the bundle and cannot have it ends there, red.
// ⛔ Not in `configResolved`: that also runs for a command that runs no test.
//
// ## One copy of every module
//
// A registry, or an error class used with `instanceof`, must not exist twice, once
// in the bundle and once beside it. So nothing of this repository outside this
// package is ever loaded beside the bundle: `resolveId` below refuses such an
// import in a test file, `osImport` refuses one the platform makes by name, and
// both say what to do. ⛔ Neither falls back to the unbundled load.
//
// Two things a bundled file cannot do, because Node keeps one instance of a
// natively loaded module per process: get a second copy of the platform through
// `vi.resetModules()`, and mock a module inside it. `transform` below refuses both
// and names the list in `vitest.config.ts` that keeps a file on the old load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SourceMap } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, stop } from 'esbuild';
import ts from 'typescript';

/** `packages/qa/dogfood`, resolved from this module's own location. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const DIR_PREFIX = 'os-dogfood-platform-';
const BUNDLE_FILE = new RegExp(`/${DIR_PREFIX}[^/]+/[^/]+\\.mjs$`);
const WORKSPACE_SPECIFIER = /^@(?:objectstack|object-ui)\//;
const SCRIPT = /\.[cm]?[jt]sx?$/;
const LABEL = '[platform bundle]';
const PLUGIN = 'dogfood-platform-bundle';

/** What esbuild must do as the unbundled load does: Node's own conditions, no annotation trusted. */
const LIKE_NODE = {
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: `node${process.versions.node}`,
  // An explicit empty list drops esbuild's own `module` condition, which Node does not have.
  conditions: [],
  ignoreAnnotations: true,
  tsconfigRaw: {},
  absWorkingDir: REPO,
  logLevel: 'silent',
};

const inside = (dir, file) => file.startsWith(dir + path.sep);
/** A file of this repository, `node_modules` excluded. */
const inRepo = (file) => inside(REPO, file) && !file.includes(`${path.sep}node_modules${path.sep}`);
const fromRepo = (file) => path.relative(REPO, file).split(path.sep).join('/');
const packageNameOf = (specifier) => specifier.split('/').slice(0, 2).join('/');
const buildCommand = (name) => `pnpm turbo run build --filter=${name}`;

function manifestOf(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
}

/** The name of the package `file` belongs to. */
function ownerOf(file) {
  for (let dir = path.dirname(file); inside(REPO, dir); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return manifestOf(dir).name;
  }
  return undefined;
}

/** Whether `name` is linked into a `node_modules` that a module in `fromDir` can see. */
function isLinked(name, fromDir) {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

/**
 * Remove the folders of runs that were killed. A folder's name carries its run's host
 * and process id. One that cannot be removed, such as another user's, stays.
 */
function removeLeftovers(tmp) {
  const own = new RegExp(`^${DIR_PREFIX}(.*)-(\\d+)-[^-]+$`);
  for (const name of fs.readdirSync(tmp)) {
    const [, host, pid] = own.exec(name) ?? [];
    if (host !== os.hostname()) continue;
    try {
      process.kill(Number(pid), 0);
      continue;
    } catch (e) {
      if (e.code !== 'ESRCH') continue;
    }
    try {
      fs.rmSync(path.join(tmp, name), { recursive: true, force: true });
    } catch {
      // It costs disk space, and no run reads it.
    }
  }
}

/** `import(<not a literal>)` in `source`: where each call starts, and where its first argument does. */
function importsByVariable(file, source) {
  const found = [];
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false);
  (function walk(node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      !ts.isStringLiteralLike(node.arguments[0])
    ) {
      found.push([node.expression.getStart(parsed), node.arguments.pos]);
    }
    ts.forEachChild(node, walk);
  })(parsed);
  return found;
}

/**
 * The module the bundle calls for an import whose specifier is only known at run
 * time: the bundle's own copy when it has one, else the file that `require.resolve`
 * names from the importing module. For a registry package with two entries that is
 * the `require` one, where Node's own `import()` would take the `import` one: Node
 * has no stable call that resolves an import from another module's place. `names`
 * and `files` map a specifier and an absolute file to a chunk. ⛔ Text only: vite bundles this file with the config, so a
 * function of it printed into the text would carry names vite made up.
 */
const osImportSource = ({ names, files }) => `
import fs from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const names = new Map(${JSON.stringify([...names])});
const files = new Map(${JSON.stringify([...files])});
const REPO = ${JSON.stringify(REPO + path.sep)};
/** A workspace package that a node_modules above \`file\` links, by its specifier. */
function linkedPackage(spec, file) {
  if (!${WORKSPACE_SPECIFIER}.test(spec)) return undefined;
  const name = spec.split('/').slice(0, 2).join('/');
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) return name;
    if (dir === path.dirname(dir)) return undefined;
  }
}
function refuse(parent, specifier, why) {
  const error = new Error(\`${LABEL} \${fileURLToPath(parent)} imports \${specifier}, \${why}\`);
  // The platform turns a failed provider import into a warning. The run must still end red.
  void Promise.reject(error);
  throw error;
}
export async function osImport(parent, specifier, options) {
  const spec = String(specifier);
  if (names.has(spec)) return import(names.get(spec));
  if (isBuiltin(spec) || spec.startsWith('data:')) return import(spec, options);
  let url;
  if (spec.startsWith('file:')) url = spec;
  else if (path.isAbsolute(spec)) url = pathToFileURL(spec).href;
  else if (spec.startsWith('.')) url = new URL(spec, parent).href;
  else {
    try {
      url = pathToFileURL(createRequire(parent).resolve(spec)).href;
    } catch {
      const name = linkedPackage(spec, fileURLToPath(parent));
      if (name) refuse(parent, spec, \`which is linked but has no built entry. Build it: ${buildCommand('${name}')}\`);
      return import(spec, options);
    }
  }
  let file = fileURLToPath(new URL(url));
  try { file = fs.realpathSync(file); } catch { return import(url, options); }
  if (files.has(file)) return import(files.get(file));
  if (file.startsWith(REPO) && !file.includes(path.sep + 'node_modules' + path.sep)) {
    refuse(parent, spec, \`which is \${file}, a file of this repository that is not in the platform bundle. \` +
      'Loaded beside the bundle, it would bring second copies of the modules it shares with it. ' +
      'Declare its package in the dependencies of packages/qa/dogfood/package.json, which puts it in the bundle.');
  }
  return import(url, options);
}
`;

/** Build the bundle. Returns the chunk for each file the suite may import from outside this package. */
async function buildBundle(alias) {
  removeLeftovers(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${DIR_PREFIX}${os.hostname()}-${process.pid}-`));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

  const missing = new Map();
  const lose = (specifier, importer) => missing.set(packageNameOf(specifier), importer);
  /** Resolve as the project does: its alias list first, then Node's algorithm. */
  const resolve = async (b, { path: specifier, resolveDir, importer, kind }) => {
    const pin = alias.find(({ find }) => (find instanceof RegExp ? find.test(specifier) : find === specifier));
    if (pin) return { path: specifier.replace(pin.find, pin.replacement), errors: [] };
    return b.resolve(specifier, { resolveDir, importer, kind, pluginData: 'resolving' });
  };

  // ── 1. The entries ────────────────────────────────────────────────────────
  /** file -> the package names that lead to it */
  const entries = new Map();
  const names = new Map();
  const files = new Map();
  const chunkOf = (file) => `./${fromRepo(file).replace(SCRIPT, '').replaceAll('/', '__')}.mjs`;
  const addEntry = (file, specifier) => {
    entries.set(file, chunkOf(file));
    files.set(file, chunkOf(file));
    if (WORKSPACE_SPECIFIER.test(specifier)) names.set(specifier, chunkOf(file));
  };
  const testDir = path.join(HERE, 'test');
  const resolved = new Map();
  await build({
    ...LIKE_NODE,
    entryPoints: fs
      .readdirSync(testDir, { recursive: true })
      .filter((file) => SCRIPT.test(file))
      .map((file) => path.join(testDir, file)),
    outdir: dir,
    write: false,
    plugins: [
      {
        name: 'dogfood-platform-entries',
        setup(b) {
          b.onResolve({ filter: /^(?:@|\.\.\/)/ }, async (args) => {
            if (args.pluginData === 'resolving') return undefined;
            const byName = WORKSPACE_SPECIFIER.test(args.path);
            if (!byName && args.path.startsWith('@')) return { path: args.path, external: true };
            const key = byName ? args.path : path.resolve(args.resolveDir, args.path);
            if (!byName && inside(HERE, key)) return undefined;
            if (!resolved.has(key)) resolved.set(key, resolve(b, args));
            const found = await resolved.get(key);
            if (found.errors.length > 0) lose(args.path, fromRepo(args.importer));
            else addEntry(found.path, args.path);
            return { path: args.path, external: true };
          });
          b.onResolve({ filter: /^[^./@]/ }, (args) => (args.pluginData ? undefined : { path: args.path, external: true }));
          // The packages this one's dependencies reach, under the name the platform would import.
          b.onStart(async () => {
            const queue = [HERE];
            const seen = new Set(queue);
            while (queue.length > 0) {
              const from = queue.pop();
              const { dependencies, optionalDependencies, peerDependencies } = manifestOf(from);
              for (const name of Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })) {
                const link = path.join(from, 'node_modules', name);
                if (!WORKSPACE_SPECIFIER.test(name)) continue;
                if (!fs.existsSync(link)) {
                  // An optional package nobody installed is not expected here.
                  if (dependencies?.[name]) lose(name, fromRepo(path.join(from, 'package.json')));
                  continue;
                }
                const home = fs.realpathSync(link);
                if (seen.has(home)) continue;
                seen.add(home);
                queue.push(home);
                const request = { resolveDir: from, importer: path.join(from, 'package.json') };
                const found = await resolve(b, { ...request, path: name, kind: 'dynamic-import' });
                if (found.errors.length > 0) {
                  lose(name, fromRepo(request.importer));
                  continue;
                }
                addEntry(found.path, name);
                // A host loads a package by the file `require.resolve` names; that is the same package.
                const required = await b.resolve(name, { ...request, kind: 'require-resolve', pluginData: 'resolving' });
                if (required.errors.length === 0) files.set(required.path, chunkOf(found.path));
              }
            }
          });
        },
      },
    ],
  });
  refuseMissing(missing);

  // ── 2. The bundle ─────────────────────────────────────────────────────────
  resolved.clear();
  const { metafile } = await build({
    ...LIKE_NODE,
    entryPoints: [...entries].map(([file, chunk]) => ({ in: file, out: chunk.slice(2, -4) })),
    outdir: dir,
    outExtension: { '.js': '.mjs' },
    splitting: true,
    metafile: true,
    // Read when a failure is reported, and only then: see `mapFrame`.
    sourcemap: 'linked',
    sourcesContent: false,
    define: {
      'import.meta.url': '__osSelf.url',
      'import.meta.dirname': '__osSelf.dirname',
      'import.meta.filename': '__osSelf.filename',
    },
    plugins: [
      {
        name: 'dogfood-platform',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, async (args) => {
            if (args.pluginData === 'resolving' || args.kind === 'entry-point') return undefined;
            if (args.path === 'os-import') return { path: './os-import.mjs', external: true };
            if (args.path.startsWith('node:')) return { path: args.path, external: true };
            const byName = WORKSPACE_SPECIFIER.test(args.path);
            const key = `${args.kind} ${args.resolveDir} ${args.path}`;
            if (!resolved.has(key)) resolved.set(key, resolve(b, args));
            const found = await resolved.get(key);
            if (found.errors.length > 0) {
              const optional = args.kind === 'dynamic-import' && !isLinked(packageNameOf(args.path), args.resolveDir);
              if (byName && !optional) lose(args.path, fromRepo(args.importer));
              // Left for Node to refuse, at the moment the import runs.
              return { path: args.path, external: true };
            }
            // A package from the registry stays outside, named by its file: the bundle's folder sees no `node_modules`.
            return { path: found.path, external: found.external || !inRepo(found.path) };
          });
          // The bundle moves the code. A module that finds files from its own URL keeps
          // that URL, and an import by variable still starts from the module it is in.
          b.onLoad({ filter: SCRIPT }, async ({ path: file }) => {
            let source = await fs.promises.readFile(file, 'utf8');
            const calls = /\bimport\s*\(\s*(?!['"])/.test(source) ? importsByVariable(file, source) : [];
            if (calls.length === 0 && !source.includes('import.meta')) return undefined;
            for (const [start, argument] of calls.reverse()) {
              source = `${source.slice(0, start)}__osImport(__osSelf.url, ${source.slice(argument)}`;
            }
            const self = { url: pathToFileURL(file).href, dirname: path.dirname(file), filename: file };
            // On the first line, so that every line keeps its number.
            const head = `${calls.length > 0 ? "import { osImport as __osImport } from 'os-import';" : ''}const __osSelf = ${JSON.stringify(self)};`;
            return { contents: head + source, loader: { js: 'js', ts: 'ts', sx: 'tsx' }[file.slice(-2)] };
          });
        },
      },
    ],
  }).catch((e) => {
    const lines = (e.errors ?? []).map(({ text, location }) => {
      const owner = location && ownerOf(path.join(REPO, location.file));
      return `  ${location ? `${location.file}:${location.line}: ` : ''}${text}${owner ? `\n    package ${owner}, built by: ${buildCommand(owner)}` : ''}`;
    });
    throw new Error(`${LABEL} the platform could not be bundled, so no isolated test can run.\n${lines.join('\n') || e.message}`);
  });
  refuseMissing(missing);
  const commonjs = Object.keys(metafile.inputs).filter((file) => metafile.inputs[file].format === 'cjs');
  if (commonjs.length > 0) {
    throw new Error(`${LABEL} CommonJS files cannot be bundled with their named exports: ${commonjs.join(', ')}`);
  }
  fs.writeFileSync(path.join(dir, 'os-import.mjs'), osImportSource({ names, files }));
  // esbuild's own process would sit beside the workers for the whole run.
  await stop();
  return { dir, entries, metafile };
}

function refuseMissing(missing) {
  if (missing.size === 0) return;
  const lines = [...missing].map(
    ([name, importer]) => `  ${name} (imported by ${importer}) is not linked or has no built entry. Run \`pnpm install\`, then: ${buildCommand(name)}`,
  );
  throw new Error(`${LABEL} no isolated test can run: ${missing.size} package(s) of the platform are missing.\n${lines.join('\n')}`);
}

/** Put a stack frame that names a chunk back at the package's own source file and line. */
function mapFrame(frame, maps) {
  if (!BUNDLE_FILE.test(frame.file)) return;
  if (!maps.has(frame.file)) {
    const map = fs.existsSync(`${frame.file}.map`) && JSON.parse(fs.readFileSync(`${frame.file}.map`, 'utf8'));
    maps.set(frame.file, map && new SourceMap(map));
  }
  const { originalSource, originalLine, originalColumn } =
    maps.get(frame.file)?.findEntry?.(frame.line - 1, frame.column - 1) ?? {};
  if (!originalSource) return;
  const file = path.resolve(path.dirname(frame.file), originalSource);
  Object.assign(frame, { file, line: originalLine + 1, column: originalColumn + 1 });
}

/** Calls that need a module registry the bundle does not take part in. */
const NEEDS_OWN_COPY = /\bvi\s*\.\s*(resetModules|mock|doMock)\s*\(\s*(?:['"]([^'"]*)['"])?/g;

/**
 * The `globalSetup` of the `isolated` project: "a test of it is about to run". vitest
 * loads this file a second time to call it, so the plugin of the project does the work.
 */
export async function setup(project) {
  await project.vite.config.plugins.find(({ name }) => name === PLUGIN).api.bundleOnce();
}

/** The vite plugin of the `isolated` project. */
export function platformBundle() {
  let alias;
  let bundle;
  const build = async () => {
    const started = performance.now();
    const built = await buildBundle(alias);
    const modules = Object.keys(built.metafile.inputs).length;
    console.log(`${LABEL} ${modules} modules, ${Math.round(performance.now() - started)} ms`);
    return built;
  };
  /** One build per run, whoever asks first and however many ask at once. */
  const bundleOnce = () => (bundle ??= build());
  return {
    name: PLUGIN,
    enforce: 'pre',
    api: { bundleOnce },
    config: () => ({
      test: { globalSetup: [fileURLToPath(import.meta.url)], server: { deps: { external: [BUNDLE_FILE] } } },
    }),
    configResolved(config) {
      alias = config.resolve.alias;
    },
    configureVitest({ vitest, project }) {
      // vitest maps the frames of a test's error, but neither those of its `cause` nor of an
      // unhandled error, which it reports through the root project whatever file it came from.
      const maps = new Map();
      for (const { config } of [vitest, project]) config.onStackTrace = (_error, frame) => mapFrame(frame, maps);
      if (vitest.config.watch) {
        vitest.logger.warn(`${LABEL} built once, for the first isolated file. Restart after a change outside packages/qa/dogfood.`);
      }
      if (vitest.config.changed || vitest.config.related?.length) {
        vitest.logger.warn(`${LABEL} --changed and related see no change outside packages/qa/dogfood. Name the test files instead.`);
      }
    },
    async resolveId(source, importer, options) {
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!found || !inRepo(found.id) || inside(HERE, found.id) || found.id.includes('?')) return found;
      // Built by now, except under `--changed` and `related`: they read the imports to choose the files.
      const { dir, entries } = await bundleOnce();
      const chunk = entries.get(found.id);
      if (chunk) return path.join(dir, chunk);
      throw new Error(
        `${LABEL} this file imports ${source}, which is ${fromRepo(found.id)}, a file that is not in the platform bundle. ` +
          'Loaded beside the bundle, it would bring second copies of the modules it shares with it. The bundle holds what the ' +
          'files under packages/qa/dogfood/test import with a literal specifier: write the import that way.',
      );
    },
    transform(code, id) {
      if (!inside(HERE, id) || !code.includes('vi')) return;
      for (const [call, method, target] of code.replace(/^\s*(?:\/\/|\*).*$/gm, '').matchAll(NEEDS_OWN_COPY)) {
        // A mock of this package's own module works: vite loads that one.
        if (method !== 'resetModules' && target?.startsWith('./')) continue;
        throw new Error(
          `${LABEL} ${fromRepo(id)} calls ${call.trim()}…): the platform is loaded from one bundle that Node keeps for the ` +
            'whole process, so this gives no fresh copy and mocks nothing inside it. Add the test file to OWN_MODULE_COPY in ' +
            'packages/qa/dogfood/vitest.config.ts, with the reason in one line; it then loads the platform module by module.',
        );
      }
    },
  };
}
