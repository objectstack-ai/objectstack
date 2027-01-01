// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6] An environment's content, written into a package's files.
 *
 * A file that exists is edited in place by the source writer
 * (`utils/authored-source-codemod.ts`), change by change, so its comments and
 * its layout stay. The changes are stated in rounds: values first, then what
 * is gone, then what is new or moved, each round read back from the files the
 * last one wrote. A document is done when its file reads back as the target,
 * and is put back as it was, and named, when a change of it cannot be placed.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import {
  keyText, planAuthoredSourceWrite, spellValue, type Segment, type StatedChange,
} from '../utils/authored-source-codemod.js';
import { isOrderedMap, sameDocument, sameValue } from './documents.js';
import { fieldCall, withFieldCalls } from './field-calls.js';
import { describeDocument, documentKey, readPackageSource, stackOf, type Document, type FolderFiles, type PackageSource } from './package-source.js';
import { EXPORTS_OF_LINE, PACKAGE_INDEX_FILE, type SourceReader } from './source-file.js';
import { syncedManifest } from './state.js';
import { importOf, rowOf, statementOf, type SyncedFolder } from './synced-types.js';

export interface SourceTargets {
  /** The documents to make the files say, by document key. */
  docs: ReadonlyMap<string, Document>;
  /** The documents whose files go. */
  gone: ReadonlySet<string>;
  /** The synced manifest keys to make `index.ts` declare; absent leaves it alone. */
  manifest?: Record<string, unknown>;
}

/** A document whose change could not be written, and why. */
export interface Unwritten {
  key: string;
  file: string;
  line?: number;
  reason: string;
}

export interface WrittenSource {
  files: FolderFiles;
  /** The folder with whole files added and removed, and nothing inside a file changed yet. */
  placed: FolderFiles;
  unwritten: Unwritten[];
}

const MANIFEST = 'manifest';
const MAX_ROUNDS = 40;
const keyOfPath = (path: readonly Segment[]): string => JSON.stringify(path);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `files` with the targets written into them. `scratch` is a folder this may fill and removes. */
export async function writeTargets(reader: SourceReader, id: string, before: FolderFiles, targets: SourceTargets, scratch: string): Promise<WrittenSource> {
  const source = readPackageSource(reader, id, before);
  const pending = new Map([...targets.docs].filter(([key]) => source.docs.has(key)));
  const fresh = [...targets.docs].filter(([key]) => !source.docs.has(key));
  const { files, taken } = placeDocuments(reader, before, [...targets.gone].flatMap((key) => source.docs.get(key)?.file ?? []), fresh.map(([, doc]) => doc));
  const unwritten: Unwritten[] = [...taken].map(([doc, file]) => (
    { key: documentKey(doc), file, reason: `The file exists already, and does not define ${describeDocument(doc)}.` }));
  const placed = new Map(files);
  /** The values to write whole, by document: a change inside them has no place in the source. */
  const whole = new Map<string, Set<string>>();
  let manifestPending = targets.manifest !== undefined;
  try {
    for (let round = 0; pending.size > 0 || manifestPending; round++) {
      const now = readPackageSource(reader, id, files);
      const stated: Array<{ key: string; path: Segment[]; change: StatedChange }> = [];
      const stack = stackInModuleOrder(now);
      if (manifestPending) {
        const declared = syncedManifest(now.manifest.value);
        if (sameValue(declared, syncedManifest(targets.manifest!))) manifestPending = false;
        else for (const change of changesTo(declared, syncedManifest(targets.manifest!), whole.get(MANIFEST))) stated.push({ key: MANIFEST, path: [MANIFEST], change });
      }
      for (const [key, doc] of pending) {
        const written = now.docs.get(key);
        if (written && sameDocument(written.value, doc.value)) {
          pending.delete(key);
          continue;
        }
        const changes = written ? changesTo(written.value, doc.value, whole.get(key)) : [];
        if (!written || changes.length === 0 || round === MAX_ROUNDS) giveUp(key, 'The change could not be written.');
        else for (const change of changes) stated.push({ key, path: stack.pathOf(key), change });
      }
      if (stated.length === 0) continue;

      const plan = await planAuthoredSourceWrite({
        configPath: writeScratch(scratch, files),
        config: stack.value, namedExports: [], normalized: stack.value, migrated: stack.value,
        stated: stated.map(({ path, change }) => ({ ...change, path: [...path, ...change.path] })),
        applied: stated.map((_, i) => ({ toMajor: 0, conversionId: String(i), surface: 'sync', from: '', to: '', path: '' })),
      });
      for (const { path, after } of plan.rewrites) {
        const file = relative(scratch, path).split('\\').join('/');
        files.set(file, withLineEndsOf(files.get(file)!, after));
      }
      for (const { application, refusal } of plan.manual) {
        const { key, change } = stated[Number(application.conversionId)]!;
        const container = wholeInstead(change, whole.get(key));
        if (container) whole.set(key, new Set([...(whole.get(key) ?? []), keyOfPath(container)]));
        else giveUp(key, `${change.path.length > 0 ? `\`${change.path.join('.')}\`: ` : ''}${refusal.reason.split(scratch).join('').replace(/^\//, '')}`, change.path);
      }

      function giveUp(key: string, reason: string, path: readonly Segment[] = []): void {
        if (key === MANIFEST ? !manifestPending : !pending.delete(key)) return;
        if (key === MANIFEST) manifestPending = false;
        const doc = source.docs.get(key);
        const file = doc?.file ?? PACKAGE_INDEX_FILE;
        const line = doc ? doc.lineOf(path) : source.manifest.lineOf(path);
        files.set(file, placed.get(file)!);
        unwritten.push({ key, file, line, reason });
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  for (const [key, doc] of targets.docs) {
    const file = source.docs.get(key)?.file;
    if (doc.type !== 'object' || file === undefined || !isRecord(doc.value.fields) || unwritten.some((un) => un.key === key)) continue;
    const [was, is] = [placed.get(file)!, files.get(file)!];
    if (is !== was) files.set(file, withLineEndsOf(is, withFieldCalls(reader, was, is, doc.value.fields)));
  }
  return { files, placed, unwritten };
}

/** A text with the line ends of another: a script of several lines is written with line feeds. */
const withLineEndsOf = (before: string, after: string): string => (/\r\n/.test(before) && !/(^|[^\r])\n/.test(before) ? after.replace(/\r?\n/g, '\r\n') : after);

/** Where a refused change may be written whole instead: the field it is in, or the list it is in. */
function wholeInstead(change: StatedChange, tried: ReadonlySet<string> | undefined): Segment[] | undefined {
  const { path } = change;
  const container = path[0] === 'fields' && path.length > 1
    ? path.slice(0, 2)
    : change.op === 'append' || change.op === 'remove' || (change.op === 'arrange' && !isOrderedMap(path)) ? path : undefined;
  return container && !tried?.has(keyOfPath(container)) ? container : undefined;
}

/**
 * The next round of changes from one value to another: the changed values, or
 * else what is gone, or else what is new or stands elsewhere.
 */
export function changesTo(before: Record<string, unknown>, after: Record<string, unknown>, whole: ReadonlySet<string> = new Set()): StatedChange[] {
  const out: StatedChange[] = [];
  object(before, after, [], false);
  return out;

  function walk(was: unknown, is: unknown, path: Segment[]): void {
    const inOrder = isOrderedMap(path);
    if (inOrder ? sameDocument({ [path[0]!]: was }, { [path[0]!]: is }) : sameValue(was, is)) return;
    const retyped = path[0] === 'fields' && path.length === 2 && (was as { type?: unknown }).type !== (is as { type?: unknown }).type;
    if (retyped || whole.has(keyOfPath(path))) out.push({ op: 'set', path, before: was, after: is });
    else if (isRecord(was) && isRecord(is)) object(was, is, path, inOrder);
    else if (Array.isArray(was) && Array.isArray(is)) array(was, is, path);
    else out.push({ op: 'set', path, before: was, after: is });
  }

  function object(was: Record<string, unknown>, is: Record<string, unknown>, path: Segment[], inOrder: boolean): void {
    const known = out.length;
    for (const key of Object.keys(was)) {
      if (Object.prototype.hasOwnProperty.call(is, key)) walk(was[key], is[key], [...path, key]);
      else out.push({ op: 'delete', path: [...path, key], before: was[key] });
    }
    const fresh = Object.keys(is).filter((key) => !Object.prototype.hasOwnProperty.call(was, key));
    // Nothing of the literal stays, as in the `config` of a step that changed its type: it is emptied first, because a new key goes beside one that stays.
    if (fresh.length > 0 && Object.keys(was).length > 0 && fresh.length === Object.keys(is).length) return;
    if (inOrder && Object.keys(was).length > 0) {
      // Placed in a round of its own, when each other key of the map is as it will be.
      if (out.length > known) return;
      if (Object.keys(is).join('\n') !== [...Object.keys(was), ...fresh].join('\n')) {
        out.push({ op: 'arrange', path, order: Object.keys(is).map((key) => (fresh.includes(key) ? { key, value: is[key] } : { from: key })) });
        return;
      }
    }
    for (const key of fresh) out.push({ op: 'add', path: [...path, key], after: is[key] });
  }

  function array(was: unknown[], is: unknown[], path: Segment[]): void {
    const nameOf = elementNames(was, is);
    if (!nameOf || was.length === 0) {
      if (was.length === is.length) was.forEach((el, i) => walk(el, is[i], [...path, i]));
      else out.push({ op: 'set', path, before: was, after: is });
      return;
    }
    const known = out.length;
    const next = new Map(is.map((el) => [nameOf(el), el]));
    was.forEach((el, i) => next.has(nameOf(el)) && walk(el, next.get(nameOf(el)), [...path, i]));
    if (out.length > known) return;
    const indices = was.flatMap((el, i) => (next.has(nameOf(el)) ? [] : [i]));
    if (indices.length > 0) {
      out.push({ op: 'remove', path, indices, before: was });
      return;
    }
    const at = new Map(was.map((el, i) => [nameOf(el), i]));
    const order = is.map((el) => at.get(nameOf(el)));
    if (order.slice(0, was.length).every((from, i) => from === i)) out.push({ op: 'append', path, elements: is.slice(was.length) });
    else out.push({ op: 'arrange', path, order: is.map((value, i) => (order[i] === undefined ? { value } : { from: order[i]! })) });
  }
}

/** What tells the elements of two lists apart: the key that names them, or the element itself when it is text or a number. */
function elementNames(...lists: unknown[][]): ((element: unknown) => string) | undefined {
  const names = ['id', 'name', 'field', 'value'].map((key) => (el: unknown) => (isRecord(el) && typeof el[key] === 'string' ? el[key] : undefined));
  const plain = (el: unknown): string | undefined => (typeof el === 'string' || typeof el === 'number' ? JSON.stringify(el) : undefined);
  return [...names, plain].find((nameOf) => lists.every((list) => {
    const all = list.map(nameOf);
    return !all.includes(undefined) && new Set(all).size === all.length;
  })) as ((element: unknown) => string) | undefined;
}

/** The stack the source writer walks: each list in the order a module's exports come in, by name. */
function stackInModuleOrder(source: PackageSource): { value: Record<string, unknown>; pathOf(key: string): Segment[] } {
  const docs = [...source.docs.values()].sort((a, b) => (a.exportName < b.exportName ? -1 : 1));
  return {
    value: { ...stackOf(source.manifest.value, docs), manifest: source.manifest.value },
    pathOf(key) {
      const doc = source.docs.get(key)!;
      const index = docs.filter((d) => d.type === doc.type).indexOf(doc);
      return [rowOf(doc.type).folder, index, ...(doc.type === 'translation' ? [doc.name] : [])];
    },
  };
}

function writeScratch(dir: string, files: FolderFiles): string {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, text] of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return join(dir, PACKAGE_INDEX_FILE);
}

// ── whole files ──

/** The folder without some files and with some new documents. `taken` are the new ones whose file name is in use. */
export function placeDocuments(reader: SourceReader, before: FolderFiles, gone: readonly string[], fresh: readonly Document[]): { files: FolderFiles; taken: Map<Document, string> } {
  let files = new Map(before);
  const taken = new Map<Document, string>();
  for (const file of gone) files = withoutDocument(files, file);
  for (const doc of fresh) {
    const added = withDocument(reader, files, doc);
    if ('taken' in added) taken.set(doc, added.taken);
    else files = added.files;
  }
  return { files, taken };
}

/** The folder without one file and its line in the barrel. */
function withoutDocument(files: FolderFiles, file: string): FolderFiles {
  const out = new Map(files);
  out.delete(file);
  const [folder, name] = file.split('/') as [string, string];
  const barrel = `${folder}/${PACKAGE_INDEX_FILE}`;
  const text = out.get(barrel);
  if (text === undefined) return out;
  const line = new RegExp(`^export \\{[^}]*\\} from (['"])\\./${name.replace(/\.ts$/, '').replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')}\\.js\\1;?[ \\t]*(\\r?\\n|$)`, 'm');
  const rest = text.replace(line, '');
  out.set(barrel, /^export /m.test(rest) ? rest : `${rest}export {};\n`);
  return out;
}

/** The folder with a document no file defines yet: its file, its line in the barrel, and the folder in `index.ts`. */
function withDocument(reader: SourceReader, files: FolderFiles, doc: Document): { files: FolderFiles } | { taken: string } {
  const { folder, ending } = rowOf(doc.type);
  const file = `${folder}/${doc.name}${ending}`;
  if (files.has(file)) return { taken: file };
  const barrel = (files.get(`${folder}/${PACKAGE_INDEX_FILE}`) ?? '').split('\n').filter((line) => !line.includes(`./${doc.name}${ending.replace(/\.ts$/, '')}.js`)).join('\n');
  let name = exportNameOf(doc);
  for (let n = 2; new RegExp(`\\b${name}\\b`).test(barrel); n++) name = `${exportNameOf(doc)}${n}`;
  return { files: withBarrelLine(reader, new Map(files).set(file, documentText(reader, doc, name)), folder, name, `${doc.name}${ending}`) };
}

/** The folder with a file exported by its barrel and the barrel handed to `defineStack`; whatever is there already stays as it is. */
export function withBarrelLine(reader: SourceReader, files: FolderFiles, folder: SyncedFolder, exportName: string, fileName: string): FolderFiles {
  const out = new Map(files);
  const barrel = `${folder}/${PACKAGE_INDEX_FILE}`;
  const text = out.get(barrel) ?? '';
  const from = `'./${fileName.replace(/\.ts$/, '')}.js'`;
  if (!text.includes(from)) {
    const rest = text.replace(/^export \{\s*\};?[ \t]*\r?\n?/m, '');
    out.set(barrel, `${rest}${rest === '' || rest.endsWith('\n') ? '' : '\n'}export { ${exportName} } from ${from};\n`);
  }
  const index = out.get(PACKAGE_INDEX_FILE);
  if (index !== undefined) out.set(PACKAGE_INDEX_FILE, withFolder(reader, index, folder));
  return out;
}

/** `index.ts` with a folder imported and handed to `defineStack`. */
function withFolder({ ts }: SourceReader, text: string, folder: SyncedFolder): string {
  if (text.includes(`'./${folder}/index.js'`)) return text;
  const sf = ts.createSourceFile(PACKAGE_INDEX_FILE, text, ts.ScriptTarget.Latest, true);
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const stack = sf.statements.find(ts.isExportAssignment)?.expression;
  const argument = stack && ts.isCallExpression(stack) ? stack.arguments[0] : undefined;
  const last = argument && ts.isObjectLiteralExpression(argument) ? argument.properties.at(-1) : undefined;
  if (!last || imports.length === 0) return text;
  const list = text.includes('const exportsOf') ? 'exportsOf' : 'Object.values';
  const afterLast = text[last.end] === ',' ? last.end + 1 : last.end;
  const afterImports = imports.at(-1)!.end;
  return `${text.slice(0, afterImports)}\nimport * as ${folder} from './${folder}/index.js';${text.slice(afterImports, last.end)},\n  ${folder}: ${list}(${folder}),${text.slice(afterLast)}`;
}

const words = (name: string): string => name.split(/[._-]/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');

const exportNameOf = (doc: Document): string => rowOf(doc.type).exportName(words(doc.name));

/** The file of a document nobody has written yet, in the form `os generate` writes. */
function documentText(reader: SourceReader, doc: Document, exportName: string): string {
  let calls = 0;
  const call = (field: unknown): string | undefined => {
    const text = doc.type === 'object' ? fieldCall(reader, field, '    ') : undefined;
    if (text) calls++;
    return text;
  };
  const body = laidOut(doc.type === 'translation' ? { [doc.name]: doc.value } : doc.value, call);
  const from = calls > 0 ? importOf(doc.type).replace(' }', ', Field }') : importOf(doc.type);
  return `${from}\n\n${statementOf(doc.type, exportName, body)}\n`;
}

/**
 * An object literal with a line for each key, each field, each list view and
 * each menu entry, so that a later change of one of them is one line's change.
 * `fieldText` spells a field, where it can.
 */
function laidOut(value: Record<string, unknown>, fieldText: (field: unknown) => string | undefined): string {
  const line = (key: string, v: unknown): string => {
    const name = `  ${keyText(key, "'")}: `;
    if (Array.isArray(v) && v.length > 0 && v.every(isRecord)) return `${name}[\n${v.map((el) => `    ${spellValue(el, '    ')},\n`).join('')}  ],\n`;
    if (!isOrderedMap([key]) || !isRecord(v) || Object.keys(v).length === 0) return `${name}${spellValue(v, '  ')},\n`;
    return `${name}{\n${Object.entries(v).map(([k, el]) => `    ${keyText(k, "'")}: ${(key === 'fields' && fieldText(el)) || spellValue(el, '    ')},\n`).join('')}  },\n`;
  };
  return `{\n${Object.entries(value).map(([key, v]) => line(key, v)).join('')}}`;
}

/** The folder of a package no file describes yet, holding no definition. */
export function newPackageFolder(manifest: Record<string, unknown>): FolderFiles {
  return new Map([[PACKAGE_INDEX_FILE, `import { defineStack } from '@objectstack/spec';

${EXPORTS_OF_LINE}

export default defineStack({
  manifest: ${spellValue({ ...manifest, syncable: true }, '  ')},
});
`]]);
}
