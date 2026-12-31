// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D3] One file of a syncable package's folder, read as data.
 *
 * The files of `packages/ID/` are TypeScript, and this module never runs them:
 * it reads the literals off the syntax tree. So the value is what the author
 * wrote, with no default a schema adds, and anything that is not data is a
 * finding with its line. The only calls it knows are the three D2 allows:
 * `ObjectSchema.create({ … })`, `defineTranslationBundle({ … })`, and a
 * `Field.*` helper inside `fields`, whose result is built by the installed
 * `Field` from the literals it is given. The one name it knows is `handler` of
 * a hook, an action or a flow's script step: a function of the package's
 * `logic/` (`logic.ts`).
 */

import type TS from 'typescript';
import { handlerValue, takesHandler } from './logic.js';
import { SYNCED_TYPES, SYNCED_TYPES_IN_WORDS, rowOf, statementOf, type SyncedType } from './synced-types.js';

export interface Finding {
  /** The file, relative to the package folder, `/`-separated. */
  file: string;
  line?: number;
  message: string;
}

export const PACKAGE_INDEX_FILE = 'index.ts';

/** How `index.ts` turns a barrel into a list: the blank template's own helper. */
export const EXPORTS_OF_LINE = 'const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);';

const SPEC_MODULE = /^@objectstack\/spec(\/|$)/;

/**
 * A file of the package's `logic/`, as a definition file imports it, and the
 * name of a function in it. Both go into the first line of the script and into
 * `FILE#NAME`, so they hold letters, digits, `_`, `-`, `.` and `$` only.
 */
const LOGIC_MODULE = /^\.\.\/(logic\/(?:[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\/)*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*)\.js$/u;
const FUNCTION_NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

/** What the reader needs of the installed spec and compiler. */
export interface SourceReader {
  ts: typeof TS;
  /** `Field` of `@objectstack/spec/data`. */
  Field: Record<string, unknown>;
}

export async function sourceReader(): Promise<SourceReader> {
  const [{ default: ts }, { Field }] = await Promise.all([import('typescript'), import('@objectstack/spec/data')]);
  return { ts, Field: Field as unknown as Record<string, unknown> };
}

/** A value read off a file, with the line of each part of it. */
export interface ReadValue {
  value: Record<string, unknown>;
  /** The line of the part at a path, or of the closest part above it. */
  lineOf(path: ReadonlyArray<string | number>): number;
}

/** What a file may hold beside data. */
interface Allowed {
  fields?: boolean;
  Field?: boolean;
  /** The names `handler` may have, each with its value. */
  handlers?: ReadonlyMap<string, string>;
  /** The `handler` is in the `config` of a flow's step, not on the definition. */
  steps?: boolean;
}

class NotData extends Error {
  constructor(readonly node: TS.Node, message: string) {
    super(message);
  }
}

/** How a definition of a type is written, for a finding. */
const howToWrite = (type: SyncedType): string => `\`${statementOf(type, 'NAME', type === 'translation' ? "{ 'LOCALE': { … } }" : '{ … }')}\``;

const pathKey = (path: ReadonlyArray<string | number>): string => JSON.stringify(path);

/** One parsed file and what may be read off it. */
export class SourceFileReader {
  readonly sf: TS.SourceFile;
  readonly findings: Finding[] = [];
  private readonly ts: typeof TS;

  constructor(private readonly reader: SourceReader, readonly file: string, text: string) {
    this.ts = reader.ts;
    this.sf = this.ts.createSourceFile(file, text, this.ts.ScriptTarget.Latest, true, this.ts.ScriptKind.TS);
    const marker = /^(<{7}|={7}|>{7})( |\r?$)/m.exec(text);
    if (marker) {
      const line = text.slice(0, marker.index).split('\n').length;
      this.findings.push({ file, line, message: 'The marks of a merge conflict are still here. Put both sides together, or keep one, then delete the marker lines.' });
      return;
    }
    const broken = (this.sf as unknown as { parseDiagnostics?: TS.DiagnosticWithLocation[] }).parseDiagnostics?.[0];
    if (broken) {
      this.findings.push({ file, line: this.sf.getLineAndCharacterOfPosition(broken.start).line + 1, message: `It does not parse: ${this.ts.flattenDiagnosticMessageText(broken.messageText, ' ')}` });
    }
  }

  lineOf(node: TS.Node): number {
    return this.sf.getLineAndCharacterOfPosition(node.getStart(this.sf)).line + 1;
  }

  private refuse(node: TS.Node, message: string): void {
    this.findings.push({ file: this.file, line: this.lineOf(node), message });
  }

  /**
   * The names this file imports from `@objectstack/spec`, and what a `handler`
   * may name: the functions it imports from the package's `logic/`. Every other
   * import of a definition file is a finding.
   */
  private imports(type: SyncedType): { spec: Map<string, string>; handlers: Map<string, string> } {
    const ts = this.ts;
    const names = new Map<string, string>();
    const handlers = new Map<string, string>();
    for (const s of this.sf.statements) {
      if (!ts.isImportDeclaration(s)) continue;
      const from = ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : '';
      const bindings = s.importClause?.namedBindings;
      const logic = takesHandler(type) ? LOGIC_MODULE.exec(from)?.[1] : undefined;
      if (logic && bindings && ts.isNamedImports(bindings) && !s.importClause!.name) {
        for (const el of bindings.elements) {
          const name = (el.propertyName ?? el.name).text;
          if (FUNCTION_NAME.test(name)) handlers.set(el.name.text, handlerValue({ file: `${logic}.ts`, name }));
          else this.refuse(el, 'Export the function under a plain name: letters, digits, `_` and `$`.');
        }
        continue;
      }
      if (!SPEC_MODULE.test(from)) {
        this.refuse(s, takesHandler(type)
          ? "A definition file imports from `@objectstack/spec`, and the function of its `handler` from `logic/`: `import { NAME } from '../logic/FILE.js';`."
          : 'A definition file imports from `@objectstack/spec` only.');
        continue;
      }
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) names.set(el.name.text, (el.propertyName ?? el.name).text);
      } else if (bindings) names.set(bindings.name.text, '*');
    }
    return { spec: names, handlers };
  }

  /** The one definition of a file under a synced folder, or undefined with its findings. */
  definition(type: SyncedType): ({ exportName: string } & ReadValue) | undefined {
    if (this.findings.length > 0) return undefined;
    const ts = this.ts;
    const { spec: imports, handlers } = this.imports(type);
    const rest = this.sf.statements.filter((s) => !ts.isImportDeclaration(s));
    const [statement, second] = rest;
    if (second) this.refuse(second, 'A file holds one definition: move this statement out.');
    const declaration = statement && ts.isVariableStatement(statement) ? statement.declarationList.declarations[0] : undefined;
    if (
      !statement || !ts.isVariableStatement(statement) || !declaration?.initializer || !ts.isIdentifier(declaration.name)
      || statement.declarationList.declarations.length !== 1
      || !(statement.declarationList.flags & ts.NodeFlags.Const)
      || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (statement) this.refuse(statement, `Write the definition as ${howToWrite(type)}.`);
      else this.findings.push({ file: this.file, message: `It holds no definition: write ${howToWrite(type)}.` });
      return undefined;
    }
    const { written } = rowOf(type);
    let literal: TS.Expression = declaration.initializer;
    if ('call' in written) {
      const callee = ts.isCallExpression(literal) ? literal.expression.getText(this.sf) : '';
      const root = callee.split('.')[0]!;
      if (!ts.isCallExpression(literal) || callee !== written.call || imports.get(root) !== root || literal.arguments.length !== 1) {
        this.refuse(literal, `Write the definition as ${howToWrite(type)}.`);
        return undefined;
      }
      literal = literal.arguments[0]!;
    }
    if (!ts.isObjectLiteralExpression(literal)) {
      this.refuse(literal, `Write the definition as ${howToWrite(type)}.`);
      return undefined;
    }
    const read = this.read(literal, { fields: type === 'object', Field: imports.get('Field') === 'Field', ...(takesHandler(type) ? { handlers, steps: type === 'flow' } : {}) });
    return read && { exportName: declaration.name.text, ...read };
  }

  /** The value of an object literal of data, or undefined with the finding that says what is not data. */
  read(literal: TS.ObjectLiteralExpression, allow: Allowed = {}): ReadValue | undefined {
    const lines = new Map<string, number>();
    try {
      const value = this.value(literal, [], lines, allow) as Record<string, unknown>;
      return {
        value,
        lineOf: (path) => {
          for (let n = path.length; n >= 0; n--) {
            const line = lines.get(pathKey(path.slice(0, n)));
            if (line !== undefined) return line;
          }
          return this.lineOf(literal);
        },
      };
    } catch (error) {
      if (!(error instanceof NotData)) throw error;
      this.refuse(error.node, error.message);
      return undefined;
    }
  }

  private value(node: TS.Expression, path: Array<string | number>, lines: Map<string, number>, allow: Allowed): unknown {
    const ts = this.ts;
    lines.set(pathKey(path), this.lineOf(node));
    if (allow.handlers && path.at(-1) === 'handler' && (path.length === 1 ? !allow.steps : allow.steps && path.at(-2) === 'config' && path.at(-4) === 'nodes')) {
      const named = ts.isIdentifier(node) ? allow.handlers.get(node.text) : undefined;
      if (named === undefined) throw new NotData(node, NO_HANDLER);
      return named;
    }
    if (allow.fields && path.length === 3 && path[0] === 'actions' && path[2] === 'handler') throw new NotData(node, OWN_FILE);
    if (ts.isParenthesizedExpression(node)) return this.value(node.expression, path, lines, allow);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.map((el, i) => this.value(el, [...path, i], lines, allow));
    }
    if (ts.isObjectLiteralExpression(node)) {
      const out: Record<string, unknown> = {};
      for (const p of node.properties) {
        const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) || ts.isNumericLiteral(p.name)) ? p.name.text : undefined;
        if (!ts.isPropertyAssignment(p) || name === undefined) throw new NotData(p, NOT_DATA);
        if (name === '__proto__') throw new NotData(p, 'A key cannot be named `__proto__`.');
        if (Object.prototype.hasOwnProperty.call(out, name)) throw new NotData(p, `The key \`${name}\` is written twice.`);
        out[name] = this.value(p.initializer, [...path, name], lines, allow);
        lines.set(pathKey([...path, name]), this.lineOf(p));
      }
      return out;
    }
    if (
      ts.isCallExpression(node) && allow.fields && path.length === 2 && path[0] === 'fields'
      && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(this.sf) === 'Field'
    ) return this.field(node, node.expression.name.text, path, lines, allow.Field === true);
    throw new NotData(node, NOT_DATA);
  }

  /** What a `Field.*` call builds from its literals, as the installed `Field` builds it. */
  private field(node: TS.CallExpression, helper: string, path: Array<string | number>, lines: Map<string, number>, imported: boolean): unknown {
    const { Field } = this.reader;
    const build = Object.prototype.hasOwnProperty.call(Field, helper) ? Field[helper] : undefined;
    if (!imported) throw new NotData(node, "`Field` is not imported: add `Field` to the import from '@objectstack/spec/data'.");
    if (typeof build !== 'function') throw new NotData(node, `\`Field.${helper}\` does not exist.`);
    const args = node.arguments.map((arg) => this.value(arg, path, lines, {}));
    try {
      return JSON.parse(JSON.stringify((build as (...args: unknown[]) => unknown)(...args)));
    } catch (error) {
      throw new NotData(node, `\`Field.${helper}\` refuses these arguments: ${(error as Error).message}`);
    }
  }

  /** The files a barrel exports, by export name: `export { Ticket } from './ticket.object.js';` lines only. */
  barrel(ending: string): Map<string, string> {
    const ts = this.ts;
    const out = new Map<string, string>();
    if (this.findings.length > 0) return out;
    for (const s of this.sf.statements) {
      const clause = ts.isExportDeclaration(s) ? s.exportClause : undefined;
      if (ts.isExportDeclaration(s) && clause && ts.isNamedExports(clause)) {
        if (clause.elements.length === 0) continue;
        const from = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : '';
        const stem = /^\.\/([^/]+)\.js$/.exec(from)?.[1];
        const [el, more] = clause.elements;
        if (stem && `${stem}.ts`.endsWith(ending) && el && !more && !el.propertyName && !s.isTypeOnly && !el.isTypeOnly) {
          out.set(el.name.text, `${stem}.ts`);
          continue;
        }
      }
      this.refuse(s, `This file holds one line per definition: \`export { NAME } from './FILE${ending.replace(/\.ts$/, '')}.js';\`.`);
    }
    return out;
  }

  /**
   * `index.ts`: the manifest it declares, and the folders it hands to
   * `defineStack`. Undefined when it is not the synced form.
   */
  index(): { manifest: ReadValue; folders: Set<string> } | undefined {
    if (this.findings.length > 0) return undefined;
    const ts = this.ts;
    const barrels = new Map<string, string>();
    let stack: TS.Expression | undefined;
    for (const s of this.sf.statements) {
      if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
        const bindings = s.importClause?.namedBindings;
        const folder = SYNCED_TYPES.find((f) => s.moduleSpecifier.getText(this.sf).slice(1, -1) === `./${f.folder}/index.js`)?.folder;
        if (folder && bindings && ts.isNamespaceImport(bindings)) {
          barrels.set(bindings.name.text, folder);
          continue;
        }
        if (SPEC_MODULE.test(s.moduleSpecifier.text)) continue;
        this.refuse(s, `It imports \`defineStack\` and the barrels of ${SYNCED_TYPES.map((f) => `\`${f.folder}/\``).join(', ')} only.`);
      } else if (ts.isExportAssignment(s) && !s.isExportEquals) stack = s.expression;
      else if (!ts.isVariableStatement(s) || s.getText(this.sf).replace(/\s+/g, '') !== EXPORTS_OF_LINE.replace(/\s+/g, '')) {
        this.refuse(s, 'It holds the imports, the `exportsOf` line and `export default defineStack({ … })` only.');
      }
    }
    const argument = stack && ts.isCallExpression(stack) && stack.expression.getText(this.sf) === 'defineStack' && stack.arguments.length === 1 ? stack.arguments[0]! : undefined;
    if (!argument || !ts.isObjectLiteralExpression(argument)) {
      if (stack) this.refuse(stack, 'Write it as `export default defineStack({ manifest: { … }, objects: exportsOf(objects), … });`.');
      else this.findings.push({ file: this.file, message: 'It has no `export default defineStack({ … })`.' });
      return undefined;
    }
    let manifest: ReadValue | undefined;
    const folders = new Set<string>();
    for (const p of argument.properties) {
      const name = ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) ? p.name.text : undefined;
      if (!ts.isPropertyAssignment(p) || name === undefined) this.refuse(p, NOT_DATA);
      else if (name === 'manifest') {
        if (ts.isObjectLiteralExpression(p.initializer)) manifest = this.read(p.initializer);
        else this.refuse(p, 'Write the manifest as an object literal.');
      } else if (!SYNCED_TYPES.some((f) => f.folder === name)) {
        this.refuse(p, `\`${name}\` cannot be synced: a syncable package holds ${SYNCED_TYPES_IN_WORDS} only.`);
      } else {
        const list = /^(?:exportsOf|Object\.values)\((\w+)\)$/.exec(p.initializer.getText(this.sf).replace(/\s+/g, ''))?.[1];
        if (list && barrels.get(list) === name) folders.add(name);
        else this.refuse(p, `Write it as \`${name}: exportsOf(${name})\`, with \`import * as ${name} from './${name}/index.js';\` above.`);
      }
    }
    if (!manifest) {
      if (this.findings.length === 0) this.refuse(argument, 'It declares no `manifest`.');
      return undefined;
    }
    return { manifest, folders };
  }
}

const NOT_DATA = 'Only data can be synced: write the value itself here (text, a number, `true`, `false`, `null`, a list or an object), not a call, a name or a computed value.';
const OWN_FILE = 'An action that names a function has a file of its own, `actions/NAME.action.ts`, with `objectName` for the object it belongs to.';

const NO_HANDLER = "`handler` names a function that a file in the package's `logic/` exports: `handler: NAME`, with `import { NAME } from '../logic/FILE.js';` above.";
