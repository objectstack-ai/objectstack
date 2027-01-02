// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The type check of the functions a build bundled into a `body` (#13718).
 * esbuild drops types without reading them, so a call that the types rule out
 * would ship. This module asks TypeScript about two things:
 *
 *   1. the files that went into a bundle, with the app's own `tsconfig.json`, so
 *      that a build says what the author's editor says. A name that the sandbox
 *      does not have is the bundler's to refuse: it reads the bundle, and not
 *      the functions of a file that no body holds;
 *   2. each function against the slot that names it: a hook hands its function
 *      a hook context, an action an `(input, ctx)`, a job a job context, a step
 *      of a flow a script context.
 *
 * An error in any other file of the app is not reported: that file is not in a
 * body, and `tsc` is the app's own check for it.
 *
 * Object and field names are checked when the app holds the file that
 * `os generate types` writes. Without it `ctx.api` takes any name.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { appRelative, appRootOf, type BundledHandler, type HandlerRefusal } from './bundle-handlers.js';

export interface HandlerTypeCheck {
  readonly refusals: readonly HandlerRefusal[];
  /** One line for a person: what was not checked, or what may be out of date. */
  readonly note?: string;
}

/** The app's options, with the ones that are about emit or style replaced. */
function compilerOptions(own: ts.CompilerOptions): ts.CompilerOptions {
  return {
    ...own,
    // A `.js` file is bundled too: read for its types, judged only when the app says `checkJs`.
    allowJs: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    noEmit: true,
    composite: false,
    incremental: false,
    tsBuildInfoFile: undefined,
    declaration: false,
    declarationMap: false,
    emitDeclarationOnly: false,
    isolatedModules: false,
    isolatedDeclarations: false,
    verbatimModuleSyntax: false,
    erasableSyntaxOnly: false,
    noUnusedLocals: false,
    noUnusedParameters: false,
  };
}

/** The app's `tsconfig.json`: its options, and the files it names that declare types for the others. */
function readTsConfig(root: string): { options: ts.CompilerOptions; declarations: string[] } {
  const defaults: ts.CompilerOptions = {
    strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const file = path.join(root, 'tsconfig.json');
  const parsed = (fs.existsSync(file) ? ts.getParsedCommandLineOfConfigFile(file, {}, host) : undefined)
    ?? ts.parseJsonConfigFileContent({ compilerOptions: {}, include: ['src'] }, ts.sys, root);
  const declares = (name: string): boolean =>
    /\.d\.[cm]?ts$/.test(name) || /^\s*declare\s+(?:module|global)\b/m.test(ts.sys.readFile(name) ?? '');
  return {
    options: compilerOptions(parsed.options.configFilePath === undefined ? defaults : parsed.options),
    declarations: parsed.fileNames.filter(declares),
  };
}

const CALLED_WITH: Readonly<Record<BundledHandler['slot'], string>> = {
  hook: 'a hook calls it as `(ctx)`',
  action: 'an action calls it as `(input, ctx)`',
  job: 'a job calls it as `(ctx)`',
  'upgrade script': 'an upgrade script calls it as `(ctx)`',
  flow: 'a step of a flow calls it as `(ctx)`',
};

/** Check the bundled functions of the app of `configPath`. Nothing bundled, nothing read. */
export function checkHandlerTypes(configPath: string, bundled: readonly BundledHandler[]): HandlerTypeCheck {
  if (bundled.length === 0) return { refusals: [] };
  const root = appRootOf(configPath);
  const { options, declarations } = readTsConfig(root);

  // The type of `ctx` in each slot, in a file that exists in memory only.
  const contexts = path.join(root, 'objectstack-handler-contexts.ts');
  const text = [
    "import type { BatchHookContext, HookContext } from '@objectstack/spec/data';",
    "import type { ActionContext } from '@objectstack/spec/ui';",
    "import type { JobContext } from '@objectstack/spec/system';",
    // Only then: an app may still install a `spec` without it.
    ...(bundled.some(({ slot }) => slot === 'flow') ? ["import type { FlowScriptContext } from '@objectstack/spec/automation';"] : []),
    ...(bundled.some(({ slot }) => slot === 'upgrade script') ? ["import type { UpgradeScriptContext } from '@objectstack/spec/system';"] : []),
    'export declare const anyHook: HookContext;',
    ...bundled.map(({ context }, i) => `export declare const context${i}: ${context};`),
  ].join('\n');
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  const isContexts = (name: string): boolean => path.resolve(name) === contexts;
  host.fileExists = (name) => isContexts(name) || fileExists.call(host, name);
  host.readFile = (name) => (isContexts(name) ? text : readFile.call(host, name));
  host.getSourceFile = (name, ...rest) =>
    (isContexts(name) ? ts.createSourceFile(name, text, rest[0], true) : getSourceFile.call(host, name, ...rest));

  const files = [...new Set(bundled.flatMap((handler) => handler.files))].sort();
  const program = ts.createProgram(
    [contexts, ...files.map((file) => path.join(root, file)), ...declarations],
    options,
    host,
  );
  const checker = program.getTypeChecker();
  const at = (node: ts.Node): string => {
    const sf = node.getSourceFile();
    return `${appRelative(root, sf.fileName) ?? sf.fileName}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}: `;
  };

  const refusals: HandlerRefusal[] = [];
  for (const file of files) {
    const sf = program.getSourceFile(path.join(root, file));
    if (!sf) continue;
    const { slot, name } = bundled.find((handler) => handler.files.includes(file)) as BundledHandler;
    for (const { start = 0, code, messageText } of program.getSemanticDiagnostics(sf)) {
      const line = sf.getLineAndCharacterOfPosition(start).line + 1;
      const reason = ts.flattenDiagnosticMessageText(messageText, ' ').replace(/\s+/g, ' ');
      refusals.push({ slot, name, message: `${file}:${line}: ${reason} (TS${code})` });
    }
  }

  const exported = (file: string, name: string): ts.Symbol | undefined => {
    const sf = program.getSourceFile(file);
    const module = sf && checker.getSymbolAtLocation(sf);
    return module && checker.getExportsOfModule(module).find((symbol) => symbol.name === name);
  };
  const contextType = (name: string): ts.Type =>
    checker.getTypeOfSymbol(exported(contexts, name) as ts.Symbol);
  const anyHook = contextType('anyHook');

  bundled.forEach(({ slot, name, file, export: exportName, context }, i) => {
    const symbol = exported(path.join(root, file), exportName);
    if (!symbol) return;
    const signatures = checker.getTypeOfSymbol(symbol).getCallSignatures();
    const problems = signatures.map((signature) => mismatch(signature, slot, context, contextType(`context${i}`)));
    if (problems.length === 0 || problems.includes(undefined)) return;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const declaration = target.declarations?.[0];
    refusals.push({
      slot, name, message: `${declaration ? at(declaration) : ''}${slot} ${name}: \`${exportName}\` ${problems[0]}`,
    });
  });

  /** Why a call of the slot does not fit `signature`, or `undefined` when it does. */
  function mismatch(signature: ts.Signature, slot: BundledHandler['slot'], context: string, given: ts.Type): string | undefined {
    const takes = signature.getParameters().map((parameter) => {
      const type = checker.getTypeOfSymbol(parameter);
      return checker.getBaseConstraintOfType(type) ?? type;
    });
    const declared = signature.getDeclaration() as ts.SignatureDeclaration | undefined;
    if (declared?.parameters.some((parameter) => parameter.dotDotDotToken)) return undefined;
    const position = slot === 'action' ? 1 : 0;
    const required = declared?.parameters.filter((p) => !p.questionToken && !p.initializer
      && !(ts.isIdentifier(p.name) && p.name.text === 'this')).length ?? 0;
    if (required > position + 1) return `takes ${required} arguments, and ${CALLED_WITH[slot]}.`;
    if (slot === 'action' && takes[0] && isContext(takes[0])) {
      return 'takes the context as its first argument, and an action calls it as `(input, ctx)`.';
    }
    const wanted = takes[position];
    if (!wanted) return undefined;
    const batch = context.startsWith('BatchHookContext');
    const missing = checker.getPropertiesOfType(wanted)
      .filter((member) => !(member.flags & ts.SymbolFlags.Optional))
      .map((member) => member.name)
      // The untyped context of an in-process handler is a fair way to write a hook too, but not one with `batch: true`.
      .filter((member) => !given.getProperty(member) && !(slot === 'hook' && !batch && anyHook.getProperty(member)));
    if (missing.length > 0) {
      return `needs ${missing.map((member) => `\`ctx.${member}\``).join(', ')}, which ${slot === 'action' ? 'an action' : slot === 'flow' ? 'a script step' : slot === 'upgrade script' ? 'an upgrade script' : `a ${slot}`}${batch ? ' with `batch: true`' : ''} does not have.`;
    }
    // A context type of the app's own is held to its members alone: how it
    // spells `api` is its own affair. The platform's type names the object.
    if (!sameContext(wanted, given) || checker.isTypeAssignableTo(given, wanted)) return undefined;
    return `takes \`${checker.typeToString(wanted).replace(/^HookBodyContext/, 'HookContext')}\`, and this ${slot === 'flow' ? 'script step' : slot} gives it \`${context}\`.`;
  }

  /** Are both the same context type of `@objectstack/spec`, for any object and event? */
  function sameContext(a: ts.Type, b: ts.Type): boolean {
    return a.aliasSymbol !== undefined && a.aliasSymbol === b.aliasSymbol
      || a.symbol !== undefined && a.symbol === b.symbol && a.isClassOrInterface() === b.isClassOrInterface()
        && !(a.symbol.flags & ts.SymbolFlags.TypeLiteral);
  }

  /** Has `type` the `api.object` of a script's context? */
  function isContext(type: ts.Type): boolean {
    const api = type.getProperty('api');
    return api !== undefined
      && checker.getNonNullableType(checker.getTypeOfSymbol(api)).getProperty('object') !== undefined;
  }

  if (!appObjectsAreDeclared(program)) {
    return { refusals, note: 'Object and field names in handler functions were not checked: run `os generate types` to check them.' };
  }
  return refusals.length === 0 ? { refusals } : {
    refusals, note: 'After a change to an object, run `os generate types` again: the check reads the file it writes.',
  };
}

/** Does a file of the app add its objects to the `AppObjects` map? */
function appObjectsAreDeclared(program: ts.Program): boolean {
  return program.getRootFileNames().some((name) =>
    /\binterface\s+AppObjects\b/.test(program.getSourceFile(name)?.text ?? ''));
}
