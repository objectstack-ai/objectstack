// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 40 — compiles the package type graph once: the lib, `@objectstack/spec`, `@objectstack/verify` and `vitest` declaration files are parsed and bound once per parse mode in this worker and shared by one TypeScript Program per scaffolded project and mode (the on-ramp's Starter and blank, each `os init` template, as written and under NodeNext, and the control), after two plain-node scaffolds of the on-ramp's bin; no CI reading yet, local reading 27.5 s of test time on a shared container x 1.25, rounded up

/**
 * PIN (#40698) — a new project from either scaffolder type-checks under
 * `moduleResolution: "NodeNext"`, and still under the `bundler` resolution its
 * own `tsconfig.json` declares.
 *
 * ## The defect
 *
 * A Starter from `npm create objectstack` passed its own `tsc --noEmit`, but a
 * person who moved it to NodeNext (what plain Node ESM needs) got 19 errors
 * before writing a line of their own, every one in a file the scaffolder wrote
 * at the project root: `objectstack.config.ts` imported its barrels as
 * directories (`./src/objects`) and the starter test imported without
 * extensions (`./objectstack.config`). NodeNext refuses both (TS2834 / TS2835);
 * `bundler` accepts both, so the scaffold's own `typecheck` never saw them.
 * Every `src/**` barrel line already carried `.js`. `os init` rendered the
 * same two shapes into its config, its starter test and its starter app.
 *
 * ## What is run
 *
 * The on-ramp's real `bin/` scaffolds the Starter (the default) and `-t blank`;
 * `os init`'s own renderers write each of its templates with the
 * `package.json` and `tsconfig.json` it really writes (`"type": "module"` is
 * what puts a NodeNext project's `.ts` files in ESM mode at all). Each project
 * is compiled in process, one TypeScript Program per project and mode, from
 * its own `tsconfig.json`: as written, and with `module` and
 * `moduleResolution` overridden to NodeNext, the override `tsc -p . --module
 * nodenext --moduleResolution nodenext` applies. The verdict is `tsc`'s: no
 * error diagnostic.
 *
 * The projects live under this package's `node_modules` (git-ignored), the
 * placement `scaffold-emission-typechecks.test.ts` documents: the scaffolded
 * imports of `@objectstack/spec`, `@objectstack/verify` and `vitest` resolve
 * to the workspace's builds by the ordinary upward walk, the stand-in for an
 * install. TS2307 on one of them means its `dist/` is not built: run
 * `pnpm --filter '@objectstack/cli^...' build`.
 *
 * ## The control
 *
 * A copy of the blank project with one planted directory import must fail
 * under the NodeNext override with TS2834 or TS2835 and pass as written.
 * Green there would mean the override never reached the compiler, and every
 * NodeNext verdict below would be the `bundler` one under another name.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  TEMPLATES,
  renderScaffoldPackageJson,
  renderScaffoldTsconfig,
  sanitizeNamespace,
  SCAFFOLD_TSCONFIG_INCLUDE_WITH_ROOT_CONFIG,
  writeTemplateSrcFiles,
} from '../src/commands/init.js';
import { childEnv } from './helpers/serve-process.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// One `path.resolve(HERE, …)` call per line: `check:cross-package-test-inputs`
// reconstructs this read by SOURCE SCAN.
const ON_RAMP_BIN = path.resolve(HERE, '../../..', 'packages/create-objectstack/bin/create-objectstack.js');

const TMP_ROOT = fs.mkdtempSync(path.join(HERE, '..', 'node_modules', '.scaffold-nodenext-'));
afterAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

const PROJECT_NAME = 'my-app';

type Mode = 'as written' | 'NodeNext';
const MODES: readonly Mode[] = ['as written', 'NodeNext'];

/** The options `--module nodenext --moduleResolution nodenext` lay over the project's own. */
const NODENEXT: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
};

/** Declaration files outside the projects, parsed once per parse options and shared. */
const SHARED_DECLARATIONS = new Map<string, ts.SourceFile>();

const FORMAT_HOST: ts.FormatDiagnosticsHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: () => process.cwd(),
  getNewLine: () => '\n',
};

/** `tsc --noEmit -p <root>`, with the NodeNext override in that mode. */
function typecheck(root: string, mode: Mode): { errors: number; output: string } {
  const configErrors: ts.Diagnostic[] = [];
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.json'),
    { noEmit: true, ...(mode === 'NodeNext' ? NODENEXT : {}) },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => configErrors.push(d) },
  );
  if (!parsed) return { errors: configErrors.length || 1, output: ts.formatDiagnostics(configErrors, FORMAT_HOST) };

  const host = ts.createCompilerHost(parsed.options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreate) => {
    if (!path.relative(root, fileName).startsWith('..')) return read(fileName, languageVersionOrOptions, onError, shouldCreate);
    const key = `${fileName}\u0000${JSON.stringify(languageVersionOrOptions)}`;
    let file = SHARED_DECLARATIONS.get(key);
    if (file === undefined) {
      file = read(fileName, languageVersionOrOptions, onError, shouldCreate);
      if (file !== undefined) SHARED_DECLARATIONS.set(key, file);
    }
    return file;
  };
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    host,
    configFileParsingDiagnostics: ts.getConfigFileParsingDiagnostics(parsed),
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  return {
    errors: diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error).length,
    output: ts.formatDiagnostics(diagnostics, FORMAT_HOST),
  };
}

/** The on-ramp's real bin, as a person runs it, with nothing installed. */
function scaffoldWithOnRamp(name: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [ON_RAMP_BIN, name, ...args, '--skip-install', '--skip-skills'],
      { cwd: TMP_ROOT, maxBuffer: 8 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`create-objectstack ${name} ${args.join(' ')} failed:\n${stdout}${stderr}`));
        else resolve(path.join(TMP_ROOT, name));
      },
    );
  });
}

/** One `os init` template, written by the command's own renderers. */
function emitInitTemplate(templateKey: string): string {
  const template = TEMPLATES[templateKey];
  const namespace = sanitizeNamespace(PROJECT_NAME);
  const root = fs.mkdtempSync(path.join(TMP_ROOT, `init-${templateKey}-`));
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  fs.writeFileSync(path.join(root, 'package.json'), json(renderScaffoldPackageJson(PROJECT_NAME, template)));
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    json(renderScaffoldTsconfig({ rootDir: '.', include: [...SCAFFOLD_TSCONFIG_INCLUDE_WITH_ROOT_CONFIG] })),
  );
  fs.writeFileSync(path.join(root, 'objectstack.config.ts'), template.configContent(PROJECT_NAME, namespace));
  writeTemplateSrcFiles(template.srcFiles, root, PROJECT_NAME, namespace);
  return root;
}

const projects = new Map<string, string>();

beforeAll(async () => {
  projects.set('create-objectstack (Starter)', await scaffoldWithOnRamp('starter-app', []));
  projects.set('create-objectstack -t blank', await scaffoldWithOnRamp('blank-app', ['-t', 'blank']));
  for (const key of Object.keys(TEMPLATES)) projects.set(`os init -t ${key}`, emitInitTemplate(key));
}, 120_000);

const CASES = [
  'create-objectstack (Starter)',
  'create-objectstack -t blank',
  ...Object.keys(TEMPLATES).map((key) => `os init -t ${key}`),
].flatMap((project) => MODES.map((mode) => [project, mode] as const));

describe('[#40698] a new project type-checks under NodeNext and under its own tsconfig', () => {
  it('a planted directory import fails under NodeNext with TS2834/TS2835, and passes as written (control)', () => {
    const control = path.join(TMP_ROOT, 'control');
    fs.cpSync(projects.get('create-objectstack -t blank')!, control, { recursive: true });
    fs.writeFileSync(
      path.join(control, 'src', 'canary.ts'),
      "import * as canaryObjects from './objects';\n\nexport const canary = Object.keys(canaryObjects);\n",
    );

    const nodeNext = typecheck(control, 'NodeNext');
    expect(nodeNext.errors, `the planted import compiled under NodeNext:\n${nodeNext.output}`).toBeGreaterThan(0);
    expect(nodeNext.output).toMatch(/src[\\/]canary\.ts\(1,\d+\): error TS283[45]/);

    const asWritten = typecheck(control, 'as written');
    expect(asWritten.errors, `the planted import fails as written too:\n${asWritten.output}`).toBe(0);
  }, 120_000);

  it('the roster holds both on-ramp templates and every `os init` template', () => {
    expect(projects.size).toBe(2 + Object.keys(TEMPLATES).length);
    expect(Object.keys(TEMPLATES).length).toBeGreaterThan(0);
  });

  it.each(CASES)('%s: `tsc --noEmit` reports no error (%s)', (project, mode) => {
    const { errors, output } = typecheck(projects.get(project)!, mode);
    expect(errors, `${project} fails \`tsc --noEmit\` (${mode}):\n${output}`).toBe(0);
  }, 120_000);
});
