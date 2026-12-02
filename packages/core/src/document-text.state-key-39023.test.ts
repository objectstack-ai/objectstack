// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { DOCUMENT_TEXT_STATE_KEY, documentTextState } from './document-text-state.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE_SOURCE = resolve(HERE, 'document-text-state.ts');
const POOL_SOURCE = resolve(HERE, 'document-text-pool.ts');
const EXTRACT_SOURCE = resolve(HERE, 'document-text-extract.ts');

/**
 * One row per state key this package has used, in order: the key and the
 * fingerprint of the shape it stood for. Append a row when the shape changes;
 * ⛔ never edit a row, because a copy of the package that carries an old key
 * expects exactly that row's shape.
 */
const STATE_KEY_LEDGER: ReadonlyArray<readonly [key: string, fingerprint: string]> = [
  ['objectstack.core.documentText.state.v1', '818cdbae06cc49407975443f3c35f00f0202063142c2bfc67e5f36632b5f0ec6'],
  ['objectstack.core.documentText.state.v2', 'cb568409e1cc8ad70f36062dfb7c6d49354c27ee52626aee7bc3b70d77918c37'],
];

/** The named types whose shape the state key stands for: the shared state, and every message on the pool's worker protocol. */
const KEYED_TYPES = [
  { file: STATE_SOURCE, name: 'DocumentTextState' },
  { file: POOL_SOURCE, name: 'ExtractionWorkerRequest' },
  { file: POOL_SOURCE, name: 'ExtractionWorkerMessage' },
] as const;

/** Fixed here, not read from a tsconfig, so a config change never moves the fingerprint. */
const COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  types: ['node'],
  skipLibCheck: true,
  noEmit: true,
};

/** One of this extractor's own modules (never a test). */
function isOwnFile(file: string): boolean {
  const path = resolve(file);
  return dirname(path) === HERE && /^document-text[\w.-]*\.ts$/.test(path.slice(HERE.length + 1)) && !path.endsWith('.test.ts');
}

/** A declaration in one of this extractor's own modules: its shape is expanded, never named. */
function isOwnDeclaration(declaration: ts.Declaration): boolean {
  return isOwnFile(declaration.getSourceFile().fileName);
}

/**
 * The structural text of `type`, derived from the TypeScript checker over the
 * modules themselves: unions sorted, properties sorted with their optionality,
 * literals by value, and every type this extractor declares (`ExtractedContent`,
 * `ExtractionProgress`, `ReadFileExtractionLimits`, ...) expanded to its
 * properties wherever it is reached, so a change to a nested type moves the
 * text too. A type declared anywhere else (`Worker`, `URL`, `Uint8Array`) is
 * written by name only, so a TypeScript or `@types/node` upgrade never moves it.
 */
function shapeOf(checker: ts.TypeChecker, type: ts.Type, path: ReadonlySet<ts.Type> = new Set()): string {
  if (type.isUnion()) return type.types.map((member) => shapeOf(checker, member, path)).sort().join(' | ');
  if (type.isStringLiteral()) return JSON.stringify(type.value);
  if (type.isNumberLiteral()) return String(type.value);
  const primitive =
    ts.TypeFlags.String | ts.TypeFlags.Number | ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.BigInt
    | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Any | ts.TypeFlags.Unknown
    | ts.TypeFlags.Never | ts.TypeFlags.ESSymbolLike;
  if (type.flags & primitive) return checker.typeToString(type);
  if (checker.isArrayType(type)) return `${shapeOf(checker, checker.getTypeArguments(type as ts.TypeReference)[0], path)}[]`;
  const symbol = type.aliasSymbol ?? type.getSymbol();
  const declaration = symbol?.declarations?.[0];
  if (symbol && declaration && !isOwnDeclaration(declaration)) return symbol.getName();
  if (path.has(type)) return `<cycle ${symbol?.getName() ?? '?'}>`;
  const inner = new Set(path).add(type);
  const properties = checker.getPropertiesOfType(type).map((property) => {
    const optional = property.flags & ts.SymbolFlags.Optional ? '?' : '';
    return `${property.getName()}${optional}: ${shapeOf(checker, checker.getTypeOfSymbol(property), inner)}`;
  });
  return `{ ${properties.sort().join('; ')} }`;
}

/** The shape text of every keyed type, from a program over the extractor's sources (`readSource` may hand it altered text). */
function keyedShape(readSource: (file: string) => string | undefined = () => undefined): string {
  const host = ts.createCompilerHost(COMPILER_OPTIONS, true);
  const readFile = host.readFile.bind(host);
  host.readFile = (file) => readSource(resolve(file)) ?? readFile(file);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, languageVersion, onError, shouldCreate) => {
    const altered = readSource(resolve(file));
    return altered === undefined
      ? getSourceFile(file, languageVersion, onError, shouldCreate)
      : ts.createSourceFile(file, altered, languageVersion, true);
  };
  const program = ts.createProgram([STATE_SOURCE, POOL_SOURCE], COMPILER_OPTIONS, host);
  // A source that does not compile would fingerprint whatever the checker
  // guessed, so an error in the extractor's own modules fails the pin instead.
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.category === ts.DiagnosticCategory.Error && d.file !== undefined && isOwnFile(d.file.fileName));
  if (errors.length > 0) throw new Error(ts.formatDiagnostics(errors, host));
  const checker = program.getTypeChecker();
  return KEYED_TYPES.map(({ file, name }) => {
    const source = program.getSourceFile(file);
    const moduleSymbol = source && checker.getSymbolAtLocation(source);
    const exported = moduleSymbol && checker.getExportsOfModule(moduleSymbol).find((s) => s.getName() === name);
    if (!exported) throw new Error(`${name} is no longer exported from ${file}: name the type the state key stands for in KEYED_TYPES`);
    return `${name} = ${shapeOf(checker, checker.getDeclaredTypeOfSymbol(exported))}`;
  }).join('\n');
}

const fingerprintOf = (shape: string) => createHash('sha256').update(shape).digest('hex');

/**
 * [#39023] Two copies of `@objectstack/core/document-text` in one process (an
 * ESM and a CJS load, or two installed versions) share the extractor's state,
 * and hand jobs to each other's idle workers, whenever they carry the same
 * state key (`document-text-state.ts`). The key's suffix is what keeps a copy
 * from reading state, or messaging a worker, of a shape it does not know, so
 * a change to the state shape or to the worker protocol must come with a new
 * suffix. These pins hold the key to the fingerprint of that shape, read from
 * the TypeScript sources by the checker (never a hand-kept list of fields and
 * message kinds that could drift from the code): change the shape and keep the
 * key, and the first pin fails, telling the author to bump it.
 */
describe('the document extractor state key changes whenever the state shape or the worker protocol does', { timeout: 30_000 }, () => {
  it('the key is the registered symbol the shared state actually lives under', () => {
    expect((globalThis as Record<symbol, unknown>)[Symbol.for(DOCUMENT_TEXT_STATE_KEY)]).toBe(documentTextState);
    expect(readFileSync(STATE_SOURCE, 'utf8')).toContain('Symbol.for(DOCUMENT_TEXT_STATE_KEY)');
  });

  it('the current key is the last row of the ledger, and the shape it stands for is the shape in the sources', () => {
    const shape = keyedShape();
    const fingerprint = fingerprintOf(shape);
    const [lastKey, lastFingerprint] = STATE_KEY_LEDGER[STATE_KEY_LEDGER.length - 1];
    const advice =
      `The document extractor state shape or worker protocol is now:\n${shape}\n(fingerprint ${fingerprint}).\n`
      + `If it changed, bump the suffix of DOCUMENT_TEXT_STATE_KEY in document-text-state.ts (now ${DOCUMENT_TEXT_STATE_KEY}) `
      + 'and append a row with the new key and this fingerprint to STATE_KEY_LEDGER; never edit an existing row.';
    expect({ key: DOCUMENT_TEXT_STATE_KEY, fingerprint }, advice).toEqual({ key: lastKey, fingerprint: lastFingerprint });
    expect(new Set(STATE_KEY_LEDGER.map(([key]) => key)).size, 'every ledger row names its own key').toBe(STATE_KEY_LEDGER.length);
  });

  it('CONTROL: a new worker message kind, a new state field, or a changed nested type each moves the fingerprint', () => {
    const base = fingerprintOf(keyedShape());
    const altered = (file: string, from: string, to: string) => {
      const text = readFileSync(file, 'utf8');
      expect(text, `the control's anchor is still in ${file}`).toContain(from);
      return fingerprintOf(keyedShape((path) => (path === file ? text.replace(from, to) : undefined)));
    };
    expect(altered(POOL_SOURCE, "| { type: 'ready' }", "| { type: 'ready' }\n  | { type: 'heartbeat' }")).not.toBe(base);
    expect(altered(STATE_SOURCE, '  started: number;\n', '  started: number;\n  retired?: number;\n')).not.toBe(base);
    expect(altered(EXTRACT_SOURCE, "{ kind: 'pdf-open'; numPages: number }", "{ kind: 'pdf-open'; numPages: number; encrypted?: boolean }")).not.toBe(base);
  });
});
