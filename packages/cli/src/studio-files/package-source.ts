// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The files of one package of the project, and what a publish makes of them.
 *
 *     packages/com.acme.leave/
 *       index.ts                              the package: manifest, and what it holds
 *       objects/leave_request.object.ts       one object
 *       views/leave_request.all.view.ts       one list view
 *       apps/leave.app.ts                     one app
 *
 * Everything here is a function of the files' text: {@link planPackageWrite}
 * answers the texts as they would be, and nothing is written until the build
 * has judged them (`./store.ts`).
 */

import path from 'node:path';
import ts from 'typescript';
import type { PackageSourceChange, PackageSourceItem, PackageSourceItemRef } from '@objectstack/metadata-protocol';
import { PackageSourceRefusal } from '@objectstack/metadata-protocol';
import {
  commentInside, exportedExpression, importsName, literalOf, NotLiteral, parseSource, printKey, printLiteral, printString,
  propertyKey, sameLiteral, unwrapExpression, type Literal,
} from './literal-source.js';
import { mergeAuthored, withoutPlatformKeys } from './merge.js';

/** The files of a package: path below the package folder, `/`-separated → text. */
export type PackageTexts = ReadonlyMap<string, string>;

/** What a write changes: path → new text, `null` for a file that goes. Only files whose text changes. */
export type PackageWrites = ReadonlyMap<string, string | null>;

const ENTRY = 'index.ts';

interface ItemKind {
  readonly collection: 'objects' | 'views' | 'apps';
  readonly suffix: string;
  readonly importLine: string;
  /** A new file's statement for the definition `literal` spells. */
  readonly declare: (local: string, literal: string) => string;
}

const typed = (type: string) => (local: string, literal: string): string => `export const ${local}: ${type} = ${literal};`;

const KINDS: Readonly<Record<string, ItemKind>> = {
  object: {
    collection: 'objects', suffix: 'object',
    importLine: "import { ObjectSchema } from '@objectstack/spec/data';",
    declare: (local, literal) => `export const ${local} = ObjectSchema.create(${literal});`,
  },
  view: {
    collection: 'views', suffix: 'view',
    importLine: "import type * as UI from '@objectstack/spec/ui';", declare: typed('UI.ListView'),
  },
  app: {
    collection: 'apps', suffix: 'app',
    importLine: "import type * as UI from '@objectstack/spec/ui';", declare: typed('UI.App'),
  },
};

const refuse = (reason: 'file-holds-code' | 'not-writable-as-file', message: string, item?: PackageSourceItemRef): never => {
  throw new PackageSourceRefusal(reason, message, item);
};

// ── Reading index.ts ────────────────────────────────────────────────────────

interface ImportedName { readonly file: string; readonly exported: string; readonly declaration: ts.ImportDeclaration }

/** One list view of the package, as index.ts lists it. */
interface ListedView { object: string; key: string; local: string }

interface Entry {
  readonly text: string;
  readonly source: ts.SourceFile;
  /** The object literal `defineStack` is given. */
  readonly stack: ts.ObjectLiteralExpression;
  readonly imports: ReadonlyMap<string, ImportedName>;
}

function readEntry(texts: PackageTexts, where: string): Entry {
  const text = texts.get(ENTRY);
  const file = `${where}/${ENTRY}`;
  if (text === undefined) return refuse('file-holds-code', `${file} is missing, so the package cannot be changed.`);
  const source = parseSource(file, text);
  const exported = exportedExpression(source, 'default');
  const call = exported === undefined ? undefined : unwrapExpression(exported);
  const stack = call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'defineStack' && call.arguments.length === 1
    ? unwrapExpression(call.arguments[0]!)
    : undefined;
  if (!stack || !ts.isObjectLiteralExpression(stack)) {
    return refuse('file-holds-code', `${file} does not end in \`export default defineStack({ … })\`, so nothing can be added to it or removed from it here.`);
  }
  const imports = new Map<string, ImportedName>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const from = statement.moduleSpecifier.text;
    if (!from.startsWith('.')) continue;
    const target = path.posix.normalize(from).replace(/\.js$/, '.ts');
    const resolved = [target, `${target}.ts`, `${target}/index.ts`].find((candidate) => texts.has(candidate));
    const clause = statement.importClause;
    if (resolved === undefined || !clause) continue;
    if (clause.name) imports.set(clause.name.text, { file: resolved, exported: 'default', declaration: statement });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        imports.set(element.name.text, { file: resolved, exported: (element.propertyName ?? element.name).text, declaration: statement });
      }
    }
  }
  return { text, source, stack, imports };
}

function propertyOf(literal: ts.ObjectLiteralExpression, key: string): ts.PropertyAssignment | undefined {
  return literal.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propertyKey(p.name) === key);
}

/** The names `objects: [a, b]` lists, `undefined` when the list is not only names. */
function listedNames(entry: Entry, collection: string): string[] | undefined {
  const property = propertyOf(entry.stack, collection);
  if (!property) return entry.stack.properties.some((p) => p.name && propertyKey(p.name) === collection) ? undefined : [];
  const list = unwrapExpression(property.initializer);
  if (!ts.isArrayLiteralExpression(list) || commentInside(list)) return undefined;
  const names = list.elements.map((element) => (ts.isIdentifier(element) ? element.text : undefined));
  return names.every((name): name is string => name !== undefined) ? names : undefined;
}

interface ListedViews { views: ListedView[]; defaults: Map<string, string> }

/** The list views `views: [{ object, list, listViews }]` lists, `undefined` when it holds more than names. */
function listedViews(entry: Entry): ListedViews | undefined {
  const property = propertyOf(entry.stack, 'views');
  if (!property) return entry.stack.properties.some((p) => p.name && propertyKey(p.name) === 'views') ? undefined : { views: [], defaults: new Map() };
  const list = unwrapExpression(property.initializer);
  if (!ts.isArrayLiteralExpression(list) || commentInside(list)) return undefined;
  const views: ListedView[] = [];
  const defaults = new Map<string, string>();
  for (const element of list.elements) {
    if (!ts.isObjectLiteralExpression(element)) return undefined;
    if (!element.properties.every((p) => ts.isPropertyAssignment(p) && ['object', 'list', 'listViews'].includes(propertyKey(p.name) ?? ''))) return undefined;
    const object = propertyOf(element, 'object')?.initializer;
    if (!object || !ts.isStringLiteralLike(object)) return undefined;
    const own: ListedView[] = [];
    const named = propertyOf(element, 'listViews')?.initializer;
    if (named) {
      if (!ts.isObjectLiteralExpression(named)) return undefined;
      for (const p of named.properties) {
        const key = p.name && propertyKey(p.name);
        const local = ts.isShorthandPropertyAssignment(p) ? p.name.text
          : ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer) ? p.initializer.text : undefined;
        if (key === undefined || local === undefined) return undefined;
        own.push({ object: object.text, key, local });
      }
    }
    const byDefault = propertyOf(element, 'list')?.initializer;
    if (byDefault) {
      const listed = ts.isIdentifier(byDefault) ? own.find((view) => view.local === byDefault.text) : undefined;
      if (!listed) return undefined;
      defaults.set(object.text, listed.key);
    }
    views.push(...own);
  }
  return { views, defaults };
}

// ── Locating an item's file ─────────────────────────────────────────────────

interface Located { readonly file: string; readonly exported: string }

interface Definition {
  readonly source: ts.SourceFile;
  /** What the definition says: the argument of `ObjectSchema.create( … )`, or the exported value itself. */
  readonly expression: ts.Expression;
  /** Whether it is the argument of `ObjectSchema.create( … )`, the one shape of a `*.object.ts` (#17418). */
  readonly created: boolean;
}

function readable(texts: PackageTexts, at: Located): Definition | undefined {
  const text = texts.get(at.file);
  if (text === undefined) return undefined;
  const source = parseSource(at.file, text);
  const exported = exportedExpression(source, at.exported);
  if (!exported) return undefined;
  const argument = createArgument(source, unwrapExpression(exported));
  return { source, expression: argument ?? exported, created: argument !== undefined };
}

/** The one argument of `ObjectSchema.create( … )`, where `ObjectSchema` is the one `@objectstack/spec/data` exports. */
function createArgument(source: ts.SourceFile, call: ts.Expression): ts.Expression | undefined {
  if (!ts.isCallExpression(call) || call.arguments.length !== 1) return undefined;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'create' || !ts.isIdentifier(callee.expression)) return undefined;
  return importsName(source, '@objectstack/spec/data', 'ObjectSchema', callee.expression.text) ? call.arguments[0] : undefined;
}

/** What a file holds beside the plain definition of one item, `undefined` when that is all: deleting the item deletes the file. */
function besidesDefinition(texts: PackageTexts, at: Located): string | undefined {
  const found = readable(texts, at);
  if (!found) return `it has no \`export const ${at.exported}\``;
  const definitions = found.source.statements.filter((statement) => !ts.isImportDeclaration(statement));
  if (definitions.length !== 1) return `${definitions.length} statements`;
  const [definition] = definitions;
  if (ts.isVariableStatement(definition!) && definition.declarationList.declarations.length !== 1) return 'more than one definition';
  try {
    literalOf(found.expression);
    return undefined;
  } catch (error) {
    if (error instanceof NotLiteral) return error.message;
    throw error;
  }
}

/** The file index.ts takes the item from, `undefined` when it lists no such item by name. */
function locate(texts: PackageTexts, entry: Entry, item: PackageSourceItemRef): { local: string; at: Located } | undefined {
  const kind = KINDS[item.type]!;
  if (item.type === 'view') {
    const view = listedViews(entry)?.views.find((v) => `${v.object}.${v.key}` === item.name);
    const at = view && entry.imports.get(view.local);
    return view && at ? { local: view.local, at } : undefined;
  }
  for (const local of listedNames(entry, kind.collection) ?? []) {
    const at = entry.imports.get(local);
    if (!at) continue;
    if (nameIn(texts, at) === item.name || (nameIn(texts, at) === undefined && at.file === fileOf(item))) return { local, at };
  }
  return undefined;
}

/** The `name` the definition in a file declares, when that much of it is plain. */
function nameIn(texts: PackageTexts, at: Located): string | undefined {
  const found = readable(texts, at);
  const value = found && unwrapExpression(found.expression);
  // Another factory's argument too: the name says which item a file of code defines.
  const literal = value && ts.isCallExpression(value) && value.arguments[0] ? unwrapExpression(value.arguments[0]) : value;
  if (!literal || !ts.isObjectLiteralExpression(literal)) return undefined;
  const name = propertyOf(literal, 'name')?.initializer;
  return name && ts.isStringLiteralLike(name) ? name.text : undefined;
}

/** Where a new item's definition goes. */
export function fileOf(item: PackageSourceItemRef): string {
  const kind = KINDS[item.type]!;
  return `${kind.collection}/${item.name}.${kind.suffix}.ts`;
}

/** The file that defines an item now, for the caller that watches it; its future file when there is none. */
export function definingFile(texts: PackageTexts, item: PackageSourceItemRef): string {
  if (!KINDS[item.type]) return ENTRY;
  try {
    return locate(texts, readEntry(texts, ''), item)?.at.file ?? fileOf(item);
  } catch {
    return fileOf(item);
  }
}

// ── A new package ───────────────────────────────────────────────────────────

/** `index.ts` of a package that holds nothing yet. */
export function newPackageEntry(manifest: Record<string, unknown>): string {
  return [
    "import { defineStack } from '@objectstack/spec';",
    '',
    'export default defineStack({',
    `  manifest: ${printLiteral(withoutPlatformKeys(manifest), 1)},`,
    '});',
    '',
  ].join('\n');
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** The parts of a view item a list view file says: its key and place are index.ts's. */
const VIEW_ITEM_KEYS: ReadonlySet<string> = new Set(['name', 'object', 'viewKind', 'label', 'config', 'isDefault', 'order', 'scope']);

interface ViewItemBody { object: string; key: string; config: Literal; isDefault?: boolean; order?: number }

function viewItemOf(item: PackageSourceItemRef, body: unknown): ViewItemBody {
  const view = body as Record<string, unknown> | null;
  const shown = `view '${item.name}'`;
  if (!view || typeof view !== 'object' || typeof view.object !== 'string' || !view.config || typeof view.config !== 'object') {
    return refuse('not-writable-as-file', `Cannot write ${shown} to a file: only a list view of one object can be written there.`, item);
  }
  if (view.viewKind !== undefined && view.viewKind !== 'list') {
    return refuse('not-writable-as-file', `Cannot write ${shown} to a file: it is a ${String(view.viewKind)} view, and only list views can be written there.`, item);
  }
  const key = item.name.startsWith(`${view.object}.`) ? item.name.slice(view.object.length + 1) : '';
  if (key === '') {
    return refuse('not-writable-as-file', `Cannot write ${shown} to a file: the name of a list view of '${view.object}' starts with '${view.object}.'.`, item);
  }
  const extra = Object.keys(view).find((k) => !k.startsWith('_') && !VIEW_ITEM_KEYS.has(k) && view[k] !== undefined);
  if (extra !== undefined) {
    return refuse('not-writable-as-file', `Cannot write ${shown} to a file: its \`${extra}\` has no place in a list view file.`, item);
  }
  const config = withoutPlatformKeys(view.config) as { [k: string]: Literal };
  return {
    object: view.object, key,
    config: view.label === undefined ? config : { ...config, label: withoutPlatformKeys(view.label) },
    ...(typeof view.isDefault === 'boolean' ? { isDefault: view.isDefault } : {}),
    ...(typeof view.order === 'number' ? { order: view.order } : {}),
  };
}

const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * The files as `change` leaves them. Throws a {@link PackageSourceRefusal}
 * naming the file when one holds more than plain values where it would have to
 * be rewritten.
 *
 * @param where the package folder as the project names it, for messages
 */
export function planPackageWrite(texts: PackageTexts, change: Pick<PackageSourceChange, 'items' | 'removed'>, where: string): PackageWrites {
  const entry = readEntry(texts, where);
  const writes = new Map<string, string | null>();
  const added = new Map<string, { file: string; collection: string }>();
  const dropped = new Set<string>();
  const names = { objects: listedNames(entry, 'objects'), apps: listedNames(entry, 'apps') };
  const views = listedViews(entry);
  const changedLists = new Set<string>();

  const newLocal = (item: PackageSourceItemRef): string => {
    const base = item.name.replace(/[^\w$]+/g, '__').replace(/^(\d)/, '_$1');
    const taken = (name: string): boolean => added.has(name) || new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(entry.text.replace(/'[^']*'|"[^"]*"/g, ''));
    let local = base;
    for (let i = 2; taken(local); i++) local = `${base}_${i}`;
    return local;
  };

  const writeItem = (item: PackageSourceItem, authoredDraft: Literal, authoredServed: Literal | undefined): string => {
    const found = locate(texts, entry, item);
    if (!found) {
      if (item.served !== undefined) {
        return refuse('file-holds-code', `Cannot change ${item.type} '${item.name}': ${where}/${ENTRY} does not take it by name from a file of its own, so the file to change is not known.`, item);
      }
      if (!SAFE_NAME.test(item.name)) return refuse('not-writable-as-file', `Cannot write ${item.type} '${item.name}' to a file: its name cannot be a file name.`, item);
      const file = fileOf(item);
      if (texts.has(file)) {
        return refuse('file-holds-code', `Cannot create ${item.type} '${item.name}': ${where}/${file} exists already, and ${ENTRY} does not list it.`, item);
      }
      const kind = KINDS[item.type]!;
      const local = newLocal(item);
      writes.set(file, `${kind.importLine}\n\n${kind.declare(local, printLiteral(authoredDraft))}\n`);
      added.set(local, { file, collection: kind.collection });
      return local;
    }
    const target = `${where}/${found.at.file}`;
    const code = (what: string): never => refuse(
      'file-holds-code',
      `Cannot change ${item.type} '${item.name}': ${target} holds more than plain values (${what}), and writing the change would lose that. `
        + 'Make this change in the file itself, or leave only plain values in the definition.',
      item,
    );
    const current = readable(texts, found.at);
    if (!current) return code(`it has no \`export const ${found.at.exported}\``);
    let authored: Literal;
    try {
      authored = literalOf(current.expression);
    } catch (error) {
      if (!(error instanceof NotLiteral)) throw error;
      // Published unchanged, a file of code stays as it is.
      if (sameLiteral(authoredServed, authoredDraft)) return found.local;
      return code(error.message);
    }
    const merged = mergeAuthored(authored, authoredServed, authoredDraft);
    if (printLiteral(merged) === printLiteral(authored)) return found.local;
    if (item.type === 'object' && !current.created) {
      return refuse(
        'file-holds-code',
        `Cannot change object '${item.name}': ${target} does not declare it with \`ObjectSchema.create({ … })\`, the one shape of an object file. `
          + "Wrap the definition in `ObjectSchema.create( … )`, drop its type annotation, and import `ObjectSchema` from '@objectstack/spec/data'.",
        item,
      );
    }
    const comment = commentInside(current.expression);
    if (comment) return code(comment.message);
    const literal = unwrapExpression(current.expression);
    const text = texts.get(found.at.file)!;
    writes.set(found.at.file, text.slice(0, literal.getStart(current.source)) + printLiteral(merged) + text.slice(literal.getEnd()));
    return found.local;
  };

  const listChange = (collection: string): void => {
    const known = collection === 'views' ? views : names[collection as 'objects' | 'apps'];
    if (known === undefined) {
      refuse('file-holds-code', `Cannot change what the package holds: \`${collection}\` in ${where}/${ENTRY} is not a plain list of the names it imports. Make this change in the files themselves.`);
    }
    changedLists.add(collection);
  };

  for (const removed of change.removed) {
    const kind = KINDS[removed.type];
    const found = kind && locate(texts, entry, removed);
    if (!kind || !found) {
      refuse('file-holds-code', `Cannot delete ${removed.type} '${removed.name}': ${where}/${ENTRY} does not take it by name from a file of its own.`, removed);
      continue;
    }
    const kept = besidesDefinition(texts, found.at);
    if (kept !== undefined) {
      refuse(
        'file-holds-code',
        `Cannot delete ${removed.type} '${removed.name}': ${where}/${found.at.file} holds more than its plain definition (${kept}), and deleting the file would lose that. Delete it yourself.`,
        removed,
      );
    }
    listChange(kind.collection);
    dropped.add(found.local);
    writes.set(found.at.file, null);
    if (removed.type === 'view') {
      const i = views!.views.findIndex((v) => v.local === found.local);
      const [view] = views!.views.splice(i, 1);
      if (view && views!.defaults.get(view.object) === view.key) views!.defaults.delete(view.object);
    } else {
      const list = names[kind.collection as 'objects' | 'apps']!;
      list.splice(list.indexOf(found.local), 1);
    }
  }
  for (const item of change.items) {
    if (item.type !== 'view') {
      const local = writeItem(item, withoutPlatformKeys(item.body), item.served === undefined ? undefined : withoutPlatformKeys(item.served));
      if (added.has(local)) {
        const { collection } = KINDS[item.type]!;
        listChange(collection);
        names[collection as 'objects' | 'apps']!.push(local);
      }
      continue;
    }
    const draft = viewItemOf(item, item.body);
    const served = item.served === undefined ? undefined : viewItemOf(item, item.served);
    const local = writeItem(item, draft.config, served?.config);
    const place = (): void => {
      const own = views!.views.filter((v) => v.object === draft.object && v.local !== local);
      const at = Math.min(Math.max(0, draft.order ?? own.length), own.length);
      const rest = views!.views.filter((v) => v.object !== draft.object);
      own.splice(at, 0, { object: draft.object, key: draft.key, local });
      views!.views = [...rest, ...own];
    };
    if (added.has(local)) {
      listChange('views');
      place();
    } else if (draft.order !== undefined && draft.order !== served?.order) {
      listChange('views');
      place();
    }
    if (draft.isDefault === true && served?.isDefault !== true) {
      listChange('views');
      views!.defaults.set(draft.object, draft.key);
    } else if (served?.isDefault === true && draft.isDefault === false && views!.defaults.get(draft.object) === draft.key) {
      listChange('views');
      views!.defaults.delete(draft.object);
    }
  }
  if (changedLists.size > 0) {
    const text = rewriteEntry(entry, { added, dropped, changedLists, names, views });
    if (text !== entry.text) writes.set(ENTRY, text);
  }
  return writes;
}

function rewriteEntry(entry: Entry, change: {
  added: ReadonlyMap<string, { file: string }>;
  dropped: ReadonlySet<string>;
  changedLists: ReadonlySet<string>;
  names: { objects: string[] | undefined; apps: string[] | undefined };
  views: ListedViews | undefined;
}): string {
  const edits: Array<{ from: number; to: number; text: string }> = [];
  const { source, text } = entry;
  // Imports: the lines of what went go, the lines of what came follow the last one.
  const importStatements = source.statements.filter(ts.isImportDeclaration);
  for (const statement of new Set([...change.dropped].map((local) => entry.imports.get(local)?.declaration))) {
    if (!statement) continue;
    const bound = [...entry.imports].filter(([, at]) => at.declaration === statement).map(([local]) => local);
    const kept = bound.filter((local) => !change.dropped.has(local));
    if (kept.length > 0) {
      const names = kept.map((local) => {
        const { exported } = entry.imports.get(local)!;
        return exported === local ? local : `${exported} as ${local}`;
      });
      edits.push({ from: statement.importClause!.getStart(source), to: statement.importClause!.getEnd(), text: `{ ${names.join(', ')} }` });
    } else {
      const lineEnd = text.indexOf('\n', statement.getEnd());
      edits.push({ from: statement.getStart(source), to: lineEnd < 0 ? text.length : lineEnd + 1, text: '' });
    }
  }
  const lastImport = importStatements[importStatements.length - 1];
  const lines = [...change.added].map(([local, { file }]) => `import { ${local} } from './${file.replace(/\.ts$/, '.js')}';`);
  if (lines.length > 0) {
    const at = lastImport ? lastImport.getEnd() : 0;
    edits.push({ from: at, to: at, text: lastImport ? `\n${lines.join('\n')}` : `${lines.join('\n')}\n` });
  }
  const printed: Record<string, string> = {
    objects: printNames(change.names.objects ?? []),
    apps: printNames(change.names.apps ?? []),
    views: printViews(change.views ?? { views: [], defaults: new Map() }),
  };
  const appended: string[] = [];
  for (const collection of ['objects', 'views', 'apps']) {
    if (!change.changedLists.has(collection)) continue;
    const property = propertyOf(entry.stack, collection);
    if (property) edits.push({ from: property.initializer.getStart(source), to: property.initializer.getEnd(), text: printed[collection]! });
    else if (printed[collection] !== '[]') appended.push(`  ${collection}: ${printed[collection]},\n`);
  }
  if (appended.length > 0) {
    const { properties } = entry.stack;
    const last = properties[properties.length - 1];
    if (last && !properties.hasTrailingComma) edits.push({ from: last.getEnd(), to: last.getEnd(), text: ',' });
    const close = entry.stack.getEnd() - 1;
    const lineStart = text.lastIndexOf('\n', close - 1) + 1;
    const at = text.slice(lineStart, close).trim() === '' ? lineStart : close;
    edits.push({ from: at, to: at, text: (at === close ? '\n' : '') + appended.join('') });
  }
  return edits.sort((a, b) => b.from - a.from || b.to - a.to)
    .reduce((out, edit) => out.slice(0, edit.from) + edit.text + out.slice(edit.to), text);
}

const printNames = (names: readonly string[]): string => (names.length === 0 ? '[]' : `[${names.join(', ')}]`);

function printViews({ views, defaults }: ListedViews): string {
  if (views.length === 0) return '[]';
  const objects = [...new Set(views.map((view) => view.object))];
  return `[\n${objects.map((object) => {
    const own = views.filter((view) => view.object === object);
    const byDefault = own.find((view) => view.key === defaults.get(object));
    return [
      '    {',
      `      object: ${printString(object)},`,
      ...(byDefault ? [`      list: ${byDefault.local},`] : []),
      '      listViews: {',
      ...own.map((view) => `        ${printKey(view.key)}: ${view.local},`),
      '      },',
      '    },',
      '',
    ].join('\n');
  }).join('')}  ]`;
}
