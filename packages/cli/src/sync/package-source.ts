// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D3] A syncable package's folder, `packages/ID/`: its files,
 * the documents they define, and the one check both sync commands run.
 *
 * A DOCUMENT is what one file defines: an object with its fields, the list
 * views of one object, an app, or the translations of one language. An
 * environment stores the same content as items; `documents.ts` maps the two.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ObjectStackDefinitionInput } from '@objectstack/spec';
import {
  PACKAGE_INDEX_FILE, SourceFileReader, type Finding, type ReadValue, type SourceReader,
} from './source-file.js';
import { scriptSteps } from './flow-steps.js';
import { functionsOf, storedForm, type MadeScripts } from './logic.js';
import { SYNCED_TYPES, SYNCED_TYPES_IN_WORDS, rowOf, type SyncedType } from './synced-types.js';

export type { Finding } from './source-file.js';

/** The text of each file of the folder, by its path relative to the folder, `/`-separated. */
export type FolderFiles = Map<string, string>;

/** The value of a document, and which one it is. */
export interface Document {
  type: SyncedType;
  /** The object or app name, the object of a view file, or the locale of a translation file. */
  name: string;
  value: Record<string, unknown>;
}

export interface SourceDocument extends Document, Pick<ReadValue, 'lineOf'> {
  file: string;
  exportName: string;
}

export const documentKey = (doc: Pick<Document, 'type' | 'name'>): string => `${doc.type}/${doc.name}`;

export interface PackageSource {
  manifest: ReadValue;
  /** By {@link documentKey}. */
  docs: Map<string, SourceDocument>;
  findings: Finding[];
}

/** What an operating system or an editor leaves behind, never part of a package. */
const LITTER = /(^|\/)(\.DS_Store|Thumbs\.db|\.[^/]*\.sw[a-p]|[^/]*~)$/;

/** The folder as it is on disk, or null when there is none. */
export function readFolder(dir: string): FolderFiles | null {
  if (!existsSync(dir)) return null;
  const files: FolderFiles = new Map();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const rel = join(entry.parentPath, entry.name).slice(dir.length + 1).split('\\').join('/');
    if (!LITTER.test(rel)) files.set(rel, readFileSync(join(entry.parentPath, entry.name), 'utf8'));
  }
  return files.size > 0 ? files : null;
}

export const sameFolder = (a: FolderFiles | null, b: FolderFiles | null): boolean =>
  a?.size === b?.size && [...a ?? []].every(([rel, text]) => b!.get(rel) === text);

/**
 * The folder read by the rules of the synced form. The findings are complete
 * enough to repair the folder from, and a source with a finding is not synced.
 */
export function readPackageSource(reader: SourceReader, id: string, files: FolderFiles): PackageSource {
  const findings: Finding[] = [];
  const docs = new Map<string, SourceDocument>();
  const empty: ReadValue = { value: {}, lineOf: () => 1 };
  const found = (r: SourceFileReader): void => void findings.push(...r.findings);

  const isKnown = (rel: string): boolean => rel === PACKAGE_INDEX_FILE || SYNCED_TYPES.some(({ folder, ending }) => {
    const [dir, name, more] = rel.split('/');
    return dir === folder && more === undefined && name !== undefined && (name === PACKAGE_INDEX_FILE || (name.endsWith(ending) && name !== ending));
  });
  for (const rel of files.keys()) {
    // The functions that hooks, actions and script steps name: read by `makeScripts`, and never written.
    if (!isKnown(rel) && !rel.startsWith('logic/')) {
      findings.push({ file: rel, message: `This file cannot be synced: a syncable package holds ${SYNCED_TYPES_IN_WORDS} only, in ${SYNCED_TYPES.map((f) => `\`${f.folder}/NAME${f.ending}\``).join(', ')}.` });
    }
  }

  const indexText = files.get(PACKAGE_INDEX_FILE);
  if (indexText === undefined) findings.push({ file: PACKAGE_INDEX_FILE, message: 'The package has no `index.ts`.' });
  const indexReader = indexText === undefined ? undefined : new SourceFileReader(reader, PACKAGE_INDEX_FILE, indexText);
  const index = indexReader?.index();
  if (indexReader) found(indexReader);

  for (const { folder, type, ending } of SYNCED_TYPES) {
    const names = [...files.keys()].filter((rel) => rel.startsWith(`${folder}/`) && isKnown(rel));
    if (names.length === 0) {
      if (index?.folders.has(folder)) findings.push({ file: PACKAGE_INDEX_FILE, message: `It reads \`${folder}/index.js\`, and there is no such file.` });
      continue;
    }
    const barrelFile = `${folder}/${PACKAGE_INDEX_FILE}`;
    const barrelText = files.get(barrelFile);
    if (barrelText === undefined) {
      findings.push({ file: barrelFile, message: `The folder has no \`index.ts\` that exports its definitions.` });
      continue;
    }
    if (index && !index.folders.has(folder)) findings.push({ file: PACKAGE_INDEX_FILE, message: `It does not hand \`${folder}\` to \`defineStack\`: add \`${folder}: exportsOf(${folder})\` and its import.` });
    const barrelReader = new SourceFileReader(reader, barrelFile, barrelText);
    const barrel = barrelReader.barrel(ending);
    found(barrelReader);
    const readable = barrelReader.findings.length === 0;

    for (const [exportName, name] of barrel) {
      if (!files.has(`${folder}/${name}`)) findings.push({ file: barrelFile, message: `It exports \`${exportName}\` from \`${name}\`, and there is no such file.` });
    }
    for (const rel of names) {
      if (rel === barrelFile) continue;
      const file = new SourceFileReader(reader, rel, files.get(rel)!);
      const read = file.definition(type);
      found(file);
      if (!read) continue;
      const fileName = rel.slice(folder.length + 1);
      if (readable && barrel.get(read.exportName) !== fileName) {
        findings.push({ file: rel, line: read.lineOf([]), message: `\`${barrelFile}\` does not export it: add \`export { ${read.exportName} } from './${fileName.replace(/\.ts$/, '')}.js';\`.` });
      }
      const doc = asDocument(type, fileName.slice(0, -ending.length), read, rel, findings);
      if (!doc) continue;
      const same = docs.get(documentKey(doc));
      if (same) findings.push({ file: rel, line: read.lineOf([]), message: `\`${same.file}\` defines ${describeDocument(doc)} too: keep one file.` });
      else docs.set(documentKey(doc), doc);
    }
  }

  const manifest = index?.manifest ?? empty;
  if (index) findings.push(...manifestFindings(id, index.manifest));
  return { manifest, docs, findings };
}

/** The document that one file defines, or nothing when it cannot be read. */
export function documentIn(reader: SourceReader, file: string, text: string): SourceDocument | undefined {
  const row = SYNCED_TYPES.find(({ folder }) => file.startsWith(`${folder}/`));
  const read = row && new SourceFileReader(reader, file, text).definition(row.type);
  return read && asDocument(row!.type, file.slice(row!.folder.length + 1, -row!.ending.length), read, file, []);
}

/** The manifest that a text of `index.ts` declares, or nothing when it cannot be read. */
export function manifestIn(reader: SourceReader, text: string): Record<string, unknown> | undefined {
  return new SourceFileReader(reader, PACKAGE_INDEX_FILE, text).index()?.manifest.value;
}

/** `the list views of 'ticket'`: a document in a sentence. */
export function describeDocument(doc: Pick<Document, 'type' | 'name'>): string {
  return rowOf(doc.type).describe(doc.name);
}

/** Which document a {@link documentKey} is the key of. */
export const documentOfKey = (key: string): Pick<Document, 'type' | 'name'> => ({ type: key.slice(0, key.indexOf('/')) as SyncedType, name: key.slice(key.indexOf('/') + 1) });

/** {@link describeDocument} for its key. */
export const describeKey = (key: string): string => describeDocument(documentOfKey(key));

function asDocument(type: SyncedType, stem: string, read: ReadValue & { exportName: string }, file: string, findings: Finding[]): SourceDocument | undefined {
  const refuse = (message: string, path: string[] = []): undefined => void findings.push({ file, line: read.lineOf(path), message });
  if (type === 'translation') {
    const [locale, second] = Object.keys(read.value);
    if (locale !== stem || second !== undefined) return refuse(`The file holds one language, the one it is named after: \`'${stem}': { … }\`.`);
    const value = read.value[locale];
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return refuse(`\`'${locale}'\` must hold an object.`);
    return { type, name: locale, value: value as Record<string, unknown>, file, exportName: read.exportName, lineOf: (path) => read.lineOf([locale, ...path]) };
  }
  const key = type === 'view' ? 'object' : 'name';
  const name = read.value[key];
  if (typeof name !== 'string' || !isItemName(type, name)) return refuse(`It must name its ${type === 'view' ? 'object' : type}: \`${key}: '${stem}'\`.`);
  if (type !== 'view' && name !== stem) return refuse(`Its name is '${name}', so the file must be named \`${name}\` too.`, [key]);
  return { type, name, value: read.value, file, exportName: read.exportName, lineOf: read.lineOf };
}

/** The names a served item may have to become a file name. */
export const ITEM_NAME = /^[a-z][a-z0-9_]*$/;
/** A form is `OBJECT.KEY`, and so is its file (ADR-0159 D3). */
const FORM_NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
export const isItemName = (type: SyncedType, name: string): boolean => (type === 'form' ? FORM_NAME : ITEM_NAME).test(name);
export const LOCALE_NAME = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

function manifestFindings(id: string, manifest: ReadValue): Finding[] {
  const out: Finding[] = [];
  const at = (key: string, message: string): void => void out.push({ file: PACKAGE_INDEX_FILE, line: manifest.lineOf([key]), message });
  if (manifest.value.id !== id) at('id', `The manifest's \`id\` is '${String(manifest.value.id)}' and the folder is '${id}': they must be the same.`);
  if (manifest.value.syncable !== true) at('syncable', 'Only a package that declares `syncable: true` is synced: add it to the manifest.');
  if (manifest.value.installModes !== undefined) at('installModes', 'A syncable package is synced, never installed: remove `installModes`.');
  return out;
}

/** The stack a set of documents makes, as `defineStack` takes it, without the key it refuses. */
export function stackOf(manifest: Record<string, unknown>, docs: Iterable<Document>): Record<string, unknown> {
  const { syncable: _syncable, ...rest } = manifest;
  const stack: Record<string, unknown> & Record<string, unknown[]> = { manifest: rest } as never;
  for (const { folder } of SYNCED_TYPES) stack[folder] = [];
  for (const doc of docs) {
    stack[rowOf(doc.type).folder]!.push(doc.type === 'translation' ? { [doc.name]: doc.value } : doc.value);
  }
  return stack;
}

/** The documents as `defineStack` builds them, each type in the order it is given in; throws what it refuses. */
export async function builtStack(manifest: Record<string, unknown>, docs: readonly Document[]): Promise<Record<string, unknown>> {
  const { defineStack } = await import('@objectstack/spec');
  return defineStack({
    ...stackOf(manifest, docs),
    // What starts a flow is a service of the server, which its own config turns on.
    ...(docs.some((doc) => doc.type === 'flow') ? { requires: ['automation', 'triggers'] } : {}),
  } as unknown as ObjectStackDefinitionInput) as unknown as Record<string, unknown>;
}

/**
 * Everything a set of documents is held to beyond the shape of its files: the
 * rules of ADR-0171 D2 on what a package may refer to, then the whole of
 * strict `defineStack`. Each refusal names the document it is about, when it
 * is about one.
 */
export async function checkDocuments(manifest: Record<string, unknown>, docs: readonly Document[]): Promise<Array<{ doc?: Document; path: Array<string | number>; message: string }>> {
  const out: Array<{ doc?: Document; path: Array<string | number>; message: string }> = [];
  const own = new Set(docs.filter((d) => d.type === 'object').map((d) => d.name));
  const held = new Set(docs.map(documentKey));
  const { hasPlatformObjectPrefix } = await import('@objectstack/spec/system');
  for (const doc of docs) {
    const refuse = (path: Array<string | number>, message: string): void => void out.push({ doc, path, message });
    if (doc.type === 'object' && (doc.value.extend !== undefined || doc.value.extends !== undefined)) {
      refuse([doc.value.extend !== undefined ? 'extend' : 'extends'], "It extends another package's object, which cannot be synced.");
    } else if (doc.type === 'view') viewRefusals(doc, own, refuse);
    else if (doc.type === 'app') menuRefusals(doc.value, [], held, refuse);
    else if (doc.type === 'flow') {
      for (const { id, path, config } of scriptSteps(doc.value)) {
        if (config.function !== undefined) refuse([...path, 'config', 'function'], `The step '${id}' calls a function of the server's own code, which cannot be synced. Write the script in the step, in \`body\`, or name a function of the package's \`logic/\` in \`handler\`.`);
      }
    }
    for (const [at, type] of Object.entries(rowOf(doc.type).names ?? {})) {
      for (const [path, name] of namesAt(doc.value, at.split('.'))) {
        if (type === 'platform') {
          if (!own.has(name) && !hasPlatformObjectPrefix(name)) refuse(path, `It names the object '${name}', which is neither in this package nor one of the platform's.`);
        } else if (!held.has(documentKey({ type, name }))) refuse(path, `It names the ${type} '${name}', which is not in this package.`);
      }
    }
  }
  if (out.length > 0) return out;

  const ordered = SYNCED_TYPES.flatMap(({ type, folder }) => docs.filter((d) => d.type === type).map((doc, index) => ({ doc, folder, index })));
  try {
    await builtStack(manifest, docs);
  } catch (error) {
    const issues = (error as { issues?: unknown }).issues;
    for (const issue of Array.isArray(issues) && issues.length > 0 ? issues as unknown[] : [(error as Error).message]) {
      if (typeof issue === 'string') {
        const named = ordered.map((o) => o.doc).filter((doc) => issue.includes(`'${doc.name}'`) || issue.includes(`"${doc.name}"`));
        // Several of one type are a set, such as two apps: the refusal is about each of them.
        const set = named.filter((doc) => named.some((other) => other !== doc && other.type === doc.type));
        const about = set.length > 0 ? set.filter((doc) => doc.type === set[0]!.type) : named.slice(0, 1);
        out.push(...(about.length > 0 ? about : [undefined]).map((doc) => ({ ...(doc ? { doc } : {}), path: [], message: issue })));
        continue;
      }
      const { path, message } = issue as { path: Array<string | number>; message: string };
      const about = ordered.find((o) => o.folder === path[0] && o.index === path[1]);
      const inside = path.slice(about?.doc.type === 'translation' ? 3 : 2);
      out.push(about ? { doc: about.doc, path: inside, message: `${inside.length > 0 ? `\`${inside.join('.')}\`: ` : ''}${message}` } : { path, message: `\`${path.join('.')}\`: ${message}` });
    }
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function viewRefusals(doc: Document, own: ReadonlySet<string>, refuse: (path: Array<string | number>, message: string) => void): void {
  if (!own.has(doc.name)) refuse(['object'], `'${doc.name}' is not an object of this package, so its list views cannot be synced with it.`);
  for (const key of Object.keys(doc.value)) {
    if (!['object', 'list', 'listViews'].includes(key)) refuse([key], `\`${key}\` cannot be synced: a view file holds \`object\`, \`list\` and \`listViews\` only.`);
  }
  for (const [path, view] of viewSlots(doc.value)) {
    const data = isRecord(view.data) ? view.data.object : undefined;
    if (typeof data === 'string' && !own.has(data)) refuse([...path, 'data', 'object'], `The list shows '${data}', which is not an object of this package.`);
  }
  const names = viewSlots(doc.value).map(([, , name]) => name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice) refuse(['listViews', twice], `Two list views are named '${twice}': rename one.`);
}

/** The list views a view file holds: where each is in the file, its body, and the name it is served by. */
export function viewSlots(value: Record<string, unknown>): Array<[path: string[], body: Record<string, unknown>, name: string]> {
  const out: Array<[string[], Record<string, unknown>, string]> = [];
  for (const [key, body] of Object.entries(isRecord(value.listViews) ? value.listViews : {})) {
    if (isRecord(body)) out.push([['listViews', key], body, key]);
  }
  if (isRecord(value.list)) out.push([['list'], value.list, typeof value.list.name === 'string' && value.list.name ? value.list.name : 'default']);
  return out;
}

/** The names a value holds at a place, `*` standing for each element of a list. */
function namesAt(value: unknown, [step, ...rest]: readonly string[], path: Array<string | number> = []): Array<[path: Array<string | number>, name: string]> {
  if (step === undefined) return typeof value === 'string' ? [[path, value]] : [];
  if (step === '*') return Array.isArray(value) ? value.flatMap((el, i) => namesAt(el, rest, [...path, i])) : [];
  return isRecord(value) ? namesAt(value[step], rest, [...path, step]) : [];
}

/** The synced types a menu entry opens, with the key that names the item. */
const MENU_OPENS = { object: 'objectName', dashboard: 'dashboardName', report: 'reportName', page: 'pageName' } as const;

function menuRefusals(node: unknown, path: Array<string | number>, held: ReadonlySet<string>, refuse: (path: Array<string | number>, message: string) => void): void {
  if (Array.isArray(node)) node.forEach((el, i) => menuRefusals(el, [...path, i], held, refuse));
  if (!isRecord(node)) return;
  for (const [type, key] of Object.entries(MENU_OPENS) as Array<[keyof typeof MENU_OPENS, string]>) {
    const name = node[key];
    if (node.type !== type || typeof name !== 'string' || held.has(documentKey({ type, name }))) continue;
    if (type === 'object' && node.requiresObject !== undefined) continue;
    // As `defineStack` does: in a package without pages the entry opens another package's.
    if (type === 'page' && ![...held].some((key) => key.startsWith('page/'))) continue;
    refuse(path, type === 'object'
      ? `The menu entry opens '${name}' of another package: add \`requiresObject: '${name}'\`, so it is left out where that object is absent.`
      : `The menu entry opens the ${type} '${name}', which is not in this package.`);
  }
  for (const [key, value] of Object.entries(node)) if (typeof value === 'object') menuRefusals(value, [...path, key], held, refuse);
}

/** The source as an environment stores it: each `handler` with the script made of it. What could not be made is a finding. */
export function storedSource(source: PackageSource, { scripts, refusals }: MadeScripts): PackageSource {
  const docs = new Map([...source.docs].map(([key, doc]) => [key, functionsOf(doc).every((named) => scripts.has(named.key)) ? storedForm(doc, (at) => scripts.get(at)!.source) : doc]));
  const named = [...source.docs.values()].flatMap((doc) => functionsOf(doc).map(({ key, path }) => ({ key, path, doc })));
  const findings = refusals.map(({ key, message }) => {
    const { doc, path } = named.find((place) => place.key === key)!;
    return { file: doc.file, line: doc.lineOf([...path, 'handler']), message };
  });
  return { ...source, docs, findings: [...source.findings, ...findings] };
}

/**
 * The check of ADR-0171 D3 over a folder that has already been read: what
 * {@link checkDocuments} refuses, at the file and line that wrote it.
 */
export async function checkPackageSource(source: PackageSource): Promise<Finding[]> {
  if (source.findings.length > 0) return source.findings;
  const refusals = await checkDocuments(source.manifest.value, [...source.docs.values()]);
  return refusals.map(({ doc, path, message }) => {
    const written = doc && source.docs.get(documentKey(doc));
    return written
      ? { file: written.file, line: written.lineOf(path), message }
      : { file: PACKAGE_INDEX_FILE, line: source.manifest.lineOf(path[0] === 'manifest' ? path.slice(1) : []), message };
  });
}

/**
 * [ADR-0171 D3] A file of the project's own config that imports the package's
 * folder, which would load it as code beside the stored copy; undefined when
 * none does.
 */
export function configImportOfPackage(reader: SourceReader, projectRoot: string, packageDir: string): Finding | undefined {
  const config = join(projectRoot, 'objectstack.config.ts');
  const seen = new Set<string>();
  const queue = [config];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const { fileName, pos } of reader.ts.preProcessFile(text, true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const target = resolve(dirname(file), fileName);
      if (`${target}/`.startsWith(`${packageDir}/`)) {
        return { file, line: text.slice(0, pos).split('\n').length, message: `It imports \`${fileName}\`: a syncable package is stored in the environment, never loaded as code. Remove this import.` };
      }
      const stem = target.replace(/\.(m|c)?js$/, '');
      queue.push(`${stem}.ts`, `${stem}.mts`, join(target, PACKAGE_INDEX_FILE));
    }
  }
  return undefined;
}
