// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6, D7] What `os pull` does to a package's folder, computed whole
 * before anything is written.
 *
 * Three texts of every file meet: the folder at the last sync, that folder
 * with the environment's change written into it, and the folder as it is now.
 * They are merged as git merges. Where git finds a conflict though no value
 * was changed on both sides, they are merged by value (`merge-values.ts`); a
 * value both sides changed is left with git's conflict marks in the file. The first of
 * the three is written the way the folder is now, so that a file which only
 * looks different, after a formatter or with other line ends, differs nowhere.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentKeyOfItem, documentsOf, sameMeaning, sameValue, type StoredItems } from './documents.js';
import { differencesOf } from './differences.js';
import { functionsOf, storedForm, storedScript } from './logic.js';
import { mergeValues } from '@objectstack/metadata-core';
import { checkDocuments, describeDocument, describeKey, documentIn, documentKey, manifestIn, readPackageSource, type Document, type FolderFiles, type PackageSource } from './package-source.js';
import { PACKAGE_INDEX_FILE, type SourceReader } from './source-file.js';
import { SYNCED_MANIFEST_KEYS, noCommonSync, syncedManifest, type SyncState } from './state.js';
import { SYNCED_TYPES, rowOf, type SyncedFolder } from './synced-types.js';
import { newPackageFolder, placeDocuments, withBarrelLine, writeTargets } from './write-source.js';

export interface PullInput {
  reader: SourceReader;
  id: string;
  /** The folder as it is, or null when there is none. */
  folder: FolderFiles | null;
  /** The record of the last sync, or null. */
  state: SyncState | null;
  /** Set when there is a record of a sync and the server is not the one it was made with. */
  elsewhere?: boolean;
  served: { manifest: Record<string, unknown>; items: StoredItems };
  /** Make the folder equal to the environment, whatever it holds. */
  replace: boolean;
  /** The scripts that the folder's `logic/` makes now, by the place that names the function. */
  made?: ReadonlyMap<string, { source: string }>;
  /** A folder this may fill, and removes. */
  scratch: string;
}

/** A served part that is not in the files, and why. */
export interface Unpulled {
  what: string;
  reason: string;
  file?: string;
  line?: number;
}

export interface PullResult {
  /** The folder as the pull leaves it. */
  files: FolderFiles;
  state: SyncState;
  /** What the environment changed, a line each. */
  changes: string[];
  unpulled: Unpulled[];
  /** Things done that a person should look at. */
  notes: string[];
  /** The files with conflict marks. */
  conflicts: Conflict[];
  /** The scripts edited in the environment that a file takes from `logic/`, which nothing can be written back to. */
  edited: EditedScript[];
  /** What the folder says and the environment does not, or the other way round: a push would send it. */
  unpushed: Unpushed[];
}

/** A file with conflict marks, and what each side changed in it since the last sync, a line each. */
export interface Conflict {
  file: string;
  here: string[];
  there: string[];
}

/** A script somebody edited on the server, though a function in `logic/` makes it. */
export interface EditedScript {
  /** The place that names the function: `hook/check_days`, `flow/count_days/compute`. */
  key: string;
  what: string;
  type: string;
  name: string;
  /** The function, `checkDays in logic/rules.ts`. */
  from: string;
  /** The server's text, or null when the item has no script there any more. */
  source: string | null;
}

export interface Unpushed {
  what: string;
  /** How the folder differs from the environment, a line each. */
  differences: string[];
}

/** Both sides hold the package, no sync of the two is recorded, and they differ: which side counts is a person's to say. */
export class NoCommonSync extends Error {
  constructor(readonly differences: string[], elsewhere = false) {
    super(`${noCommonSync(elsewhere)}.`);
  }
}

/** A file's text without what a formatter may write another way. Its comments are part of it: somebody wrote them. */
const bareText = (text: string): string => text.replace(/[\s'"`,;()]/g, '');

/** Stands for the manifest where the others are document keys. */
const MANIFEST = 'manifest';

export async function computePull(input: PullInput): Promise<PullResult> {
  const { reader, id, served } = input;
  const folder = input.folder ?? newPackageFolder(served.manifest);
  // With no folder to merge into, or `--replace`, or no recorded sync, the folder itself is what the environment is compared with.
  const state = input.folder && !input.replace ? input.state : null;
  const mine = readPackageSource(reader, id, folder);
  const base = state ? await asWrittenNow(input, state.files, folder, mine) : folder;
  const source = readPackageSource(reader, id, base);
  const now = documentsOf(served.items, source.docs);
  const was = state ? documentsOf(state.items, source.docs).docs : source.docs;
  const manifestNow = syncedManifest(served.manifest);
  const manifestWas = state?.manifest ?? syncedManifest(source.manifest.value);

  const held = new Set(now.refused.map(({ item }) => documentKeyOfItem(item)));
  const changed = new Map([...now.docs].filter(([key, doc]) => !held.has(key) && !sameMeaning(was.get(key), doc)));
  const gone = new Set([...was.keys()].filter((key) => !now.docs.has(key) && !held.has(key)));
  const manifestChanged = !sameValue(manifestWas, manifestNow);
  const edited = editedScripts(input, [mine, source]);
  if (input.folder && !input.state && !input.replace && (changed.size > 0 || gone.size > 0 || held.size > 0 || edited.length > 0 || manifestChanged)) {
    throw new NoCommonSync([
      ...edited.filter(({ type, name }) => !changed.has(`${type}/${name}`)).map(({ what }) => `the script of ${what}: not the same on both sides`),
      ...[...changed.keys(), ...held].map((key) => `${describeKey(key)}: ${was.has(key) ? 'not the same on both sides' : 'on the server only'}`),
      ...[...gone].map((key) => `${describeKey(key)}: in the files only`),
      ...(manifestChanged ? ['the manifest: not the same on both sides'] : []),
    ], input.elsewhere);
  }

  const unpulled: Unpulled[] = now.refused.map(({ item, reason }) => ({ what: `${item.type} '${item.name}'`, reason }));
  const left = new Set(held);
  const leave = (key: string, reason: string, at: { file?: string; line?: number } = {}): void => {
    if (left.has(key)) return;
    left.add(key);
    unpulled.push({ what: key === MANIFEST ? 'the manifest' : describeKey(key), reason, ...at });
  };

  for (const [key, reason] of await refusedByTheCheck({ ...source.manifest.value, ...manifestNow }, source, changed, gone, (doc, key) => input.made?.get(key)?.source ?? storedScript(served.items.get(doc), key)?.source ?? 'return;')) {
    leave(key, reason);
    changed.delete(key);
    gone.delete(key);
  }

  // A file whose definition is gone from the environment goes too, unless it was edited since.
  const notes: string[] = [];
  for (const key of gone) {
    const file = source.docs.get(key)?.file;
    if (file === undefined || !folder.has(file) || !state || bareText(folder.get(file)!) === bareText(state.files.get(file)!)) continue;
    gone.delete(key);
    notes.push(`${describeKey(key)}: deleted on the server and edited here, so \`${file}\` is kept. Delete it by hand if it should go.`);
  }

  const theirs = await writeTargets(reader, id, base, { docs: changed, gone, ...(manifestChanged ? { manifest: manifestNow } : {}) }, input.scratch);
  for (const { key, reason, file, line } of theirs.unwritten) leave(key, reason, { file, ...(line === undefined ? {} : { line }) });

  const { files, conflicts } = await mergeFolders(input, { folder, base, theirs, source, mine, changed, gone: [...gone], left, notes, ...(manifestChanged ? { manifest: { was: manifestWas, now: manifestNow } } : {}) });
  // A part that is not in the files keeps the record of its last sync, so that it is seen as changed again.
  const items: StoredItems = new Map([...(input.state?.items ?? [])].filter(([, item]) => left.has(documentKeyOfItem(item))));
  for (const [key, item] of served.items) if (!left.has(documentKeyOfItem(item))) items.set(key, item);

  /** Whether the folder said already what the environment says now: then the pull brought nothing. */
  const already = (key: string): boolean => sameMeaning(mine.docs.get(key), now.docs.get(key));
  const manifestHere = syncedManifest(mine.manifest.value);
  const marked = new Map(conflicts.map((file) => [file === PACKAGE_INDEX_FILE ? MANIFEST : [...mine.docs].find(([, doc]) => doc.file === file)?.[0] ?? file, file]));
  return {
    files,
    conflicts: [...marked].map(([key, file]) => {
      const [before, here, there] = key === MANIFEST
        ? [manifestWas, manifestHere, manifestNow]
        : [source.docs, mine.docs, now.docs].map((docs) => docs.get(key)?.value);
      return { file, here: differencesOf(before, here), there: differencesOf(before, there) };
    }),
    edited,
    unpushed: unpushedOf(readPackageSource(reader, id, files), input, new Set([...left, ...marked.keys()]), new Set(edited.map(({ key }) => key))),
    state: { items, manifest: left.has(MANIFEST) ? manifestWas : manifestNow, files: theirs.files },
    changes: [
      ...[...changed.keys()].filter((key) => !left.has(key) && !already(key)).map((key) => `${was.has(key) ? 'changed' : 'new'}: ${describeKey(key)}`),
      ...[...gone].filter((key) => !left.has(key) && !already(key)).map((key) => `deleted: ${describeKey(key)}`),
      ...(manifestChanged && !left.has(MANIFEST) && !sameValue(manifestHere, manifestNow) ? [`changed: the manifest (${SYNCED_MANIFEST_KEYS.filter((k) => !sameValue(manifestWas[k], manifestNow[k])).join(', ')})`] : []),
    ],
    unpulled,
    notes,
  };
}

/**
 * The folder at the last sync, each file spelled as it is now: the present
 * text, with what was changed here since taken back. A file that says what it
 * said then has its present text, whatever a formatter did to it. A file that
 * cannot be written so keeps the text it had.
 */
async function asWrittenNow({ reader, id, scratch }: PullInput, last: FolderFiles, folder: FolderFiles, mine: PackageSource): Promise<FolderFiles> {
  const was = readPackageSource(reader, id, last);
  const docs = new Map([...was.docs].filter(([key, doc]) => {
    const here = mine.docs.get(key);
    return here?.file === doc.file && here.exportName === doc.exportName && folder.get(doc.file) !== last.get(doc.file);
  }));
  const respelled = new Map(last);
  for (const { file } of docs.values()) respelled.set(file, folder.get(file)!);

  const fixed = ({ manifest }: PackageSource): unknown => Object.entries(manifest.value).filter(([key]) => !(SYNCED_MANIFEST_KEYS as readonly string[]).includes(key)).sort();
  const foldersOf = (files: FolderFiles): unknown => SYNCED_TYPES.filter((type) => files.has(`${type.folder}/${PACKAGE_INDEX_FILE}`)).map((type) => type.folder);
  const index = folder.get(PACKAGE_INDEX_FILE) !== last.get(PACKAGE_INDEX_FILE) && sameValue(fixed(was), fixed(mine)) && sameValue(foldersOf(last), foldersOf(folder));
  if (index) respelled.set(PACKAGE_INDEX_FILE, folder.get(PACKAGE_INDEX_FILE)!);
  if (docs.size === 0 && !index) return last;

  const { files, unwritten } = await writeTargets(reader, id, respelled, { docs, gone: new Set(), ...(index ? { manifest: syncedManifest(was.manifest.value) } : {}) }, scratch);
  for (const { file } of unwritten) files.set(file, last.get(file)!);
  return files;
}

/**
 * The scripts of the environment that are neither the ones of the last sync nor
 * the ones `logic/` makes now, where a file names a function. A pull records
 * them as seen, so the next push replaces them: it is for a person to carry
 * into `logic/` what is wanted of them.
 */
function editedScripts({ state, served, made }: PullInput, sources: readonly PackageSource[]): EditedScript[] {
  const named = new Map(sources.flatMap(({ docs }) => [...docs].flatMap(([doc, value]) => functionsOf(value).map((place) => [place.key, { ...place, doc }]))));
  return [...named.values()].flatMap(({ key, doc, step, from }) => {
    const item = served.items.get(doc);
    const source = storedScript(item, key)?.source;
    // A step that is gone, or that runs something else now, is a change of its flow.
    if (!item || (step !== undefined && source === undefined)) return [];
    if (source !== undefined && (source === storedScript(state?.items.get(doc), key)?.source || source === made?.get(key)?.source)) return [];
    return [{ key, what: `${step === undefined ? '' : `step '${step}' of `}${describeKey(doc)}`, type: item.type, name: item.name, from: `\`${from.name}\` in \`${from.file}\``, source: source ?? null }];
  });
}

/** Where a folder and the environment differ, but for the documents in `except` and the scripts of those in `edited`, which are named on their own. */
function unpushedOf(source: PackageSource, { served, made }: PullInput, except: ReadonlySet<string>, edited: ReadonlySet<string>): Unpushed[] {
  const there = documentsOf(served.items, source.docs, true).docs;
  const out: Unpushed[] = [];
  for (const key of new Set([...source.docs.keys(), ...there.keys()])) {
    const [here, held] = [source.docs.get(key), there.get(key)];
    const script = held ? functionsOf(here).flatMap(({ key: at, step, from }) => {
      const now = storedScript(served.items.get(key), at);
      if (!made?.has(at) || edited.has(at) || (step !== undefined && now?.source === undefined) || made.get(at)!.source === now?.source) return [];
      return [`${step === undefined ? 'its script' : `the script of step '${step}'`}, which \`${from.name}\` in \`${from.file}\` makes: changed`];
    }) : [];
    if (except.has(key) || (sameMeaning(held, here) && script.length === 0)) continue;
    out.push({ what: `${describeKey(key)}${here ? held ? '' : ': only in the files' : ': only on the server'}`, differences: here && held ? [...differencesOf(held.value, here.value), ...script] : [] });
  }
  const [manifestHere, manifestThere] = [syncedManifest(source.manifest.value), syncedManifest(served.manifest)];
  if (!except.has(MANIFEST) && !sameValue(manifestHere, manifestThere)) {
    out.push({ what: 'the manifest', differences: differencesOf(manifestThere, manifestHere) });
  }
  return out;
}

/**
 * The changed documents the check of ADR-0171 D3 refuses, each with the
 * reason. When the set is refused as a whole and no one document is to blame,
 * every changed document is refused.
 */
async function refusedByTheCheck(manifest: Record<string, unknown>, source: PackageSource, changed: ReadonlyMap<string, Document>, gone: ReadonlySet<string>, scriptFor: (doc: string, key: string) => string): Promise<Map<string, string>> {
  const refused = new Map<string, string>();
  const check = async (without?: string): Promise<Array<[string | undefined, string]>> => {
    const docs = new Map<string, Document>(source.docs);
    for (const [key, doc] of changed) if (key !== without && !refused.has(key)) docs.set(key, doc);
    for (const key of gone) if (key !== without && !refused.has(key)) docs.delete(key);
    return (await checkDocuments(manifest, [...docs].map(([key, doc]) => storedForm(doc, (at) => scriptFor(key, at))))).map(({ doc, message }) => [doc && documentKey(doc), message]);
  };
  const touched = [...changed.keys(), ...gone];
  for (let findings = await check(); findings.length > 0 && refused.size < touched.length; findings = await check()) {
    const isTouched = (key: string | undefined): key is string => key !== undefined && touched.includes(key) && !refused.has(key);
    const named = findings.find(([key]) => isTouched(key));
    if (named) {
      // One refusal that names several of them is about each, so none is pulled.
      for (const [key, message] of findings) if (message === named[1] && isTouched(key)) refused.set(key, message);
    } else {
      let blamed: string | undefined;
      for (const key of touched) {
        if (!refused.has(key) && (await check(key)).length === 0) {
          blamed = key;
          break;
        }
      }
      for (const key of blamed ? [blamed] : touched) if (!refused.has(key)) refused.set(key, findings[0]![1]);
    }
  }
  return refused;
}

interface MergeInput {
  folder: FolderFiles;
  base: FolderFiles;
  theirs: { files: FolderFiles; placed: FolderFiles };
  source: PackageSource;
  mine: PackageSource;
  changed: ReadonlyMap<string, Document>;
  gone: readonly string[];
  left: ReadonlySet<string>;
  notes: string[];
  /** The synced manifest at the last sync and now, when the environment changed it. */
  manifest?: { was: Record<string, unknown>; now: Record<string, unknown> };
}

/** The folder as it is, with what the environment changed merged into it. */
async function mergeFolders({ reader, id, scratch, served }: PullInput, { folder, base, theirs, source, mine, changed, gone, left, notes, manifest }: MergeInput): Promise<{ files: FolderFiles; conflicts: string[] }> {
  if (folder === base) return { files: theirs.files, conflicts: [] };
  const conflicts: string[] = [];
  /** One file with the values of both sides, in the text it has in `here`, marked where both changed one value. Nothing where that text does not take them. */
  const byValue = async (file: string, here: FolderFiles, now: ReadonlyMap<string, Document>): Promise<MergedText | undefined> => {
    const doc = [...mine.docs.values()].find((d) => d.file === file);
    const key = doc && documentKey(doc);
    const [was, ours, there] = file === PACKAGE_INDEX_FILE
      ? [manifest?.was, syncedManifest(mine.manifest.value), manifest?.now]
      : [source.docs.get(key!)?.value, doc?.value, now.get(key!)?.value];
    if (!ours || !there) return undefined;
    const say = async (value: Record<string, unknown>): Promise<string | undefined> => {
      const written = await writeTargets(reader, id, here, { docs: new Map(doc ? [[key!, { ...doc, value }]] : []), gone: new Set(), ...(doc ? {} : { manifest: value }) }, scratch);
      return written.unwritten.length === 0 ? written.files.get(file) : undefined;
    };
    const together = mergeValues(was ?? {}, ours, there);
    const text = await say(together ?? mergeValues(was ?? {}, ours, there, 'ours'));
    const other = together ? text : await say(mergeValues(was ?? {}, ours, there, 'theirs'));
    return text === undefined || other === undefined ? undefined : mergeText(scratch, text, '', other);
  };
  const put = (file: string, { text, conflict }: MergedText): void => {
    files.set(file, text);
    if (conflict) conflicts.push(file);
  };
  const reads = (file: string, text: string): boolean => (file === PACKAGE_INDEX_FILE ? manifestIn(reader, text) : documentIn(reader, file, text)) !== undefined;

  // The same files come and go here as did there, so a barrel never conflicts.
  const fresh = [...changed].filter(([key]) => !source.docs.has(key) && !left.has(key)).map(([, doc]) => doc);
  const both = fresh.filter((doc) => mine.docs.has(documentKey(doc)));
  const added = fresh.filter((doc) => !both.includes(doc));
  const { files, taken } = placeDocuments(reader, folder, gone.flatMap((key) => source.docs.get(key)?.file ?? []), added);
  const theirFileOf = (doc: Document): string => {
    const { folder: dir, ending } = rowOf(doc.type);
    return `${dir}/${doc.name}${ending}`;
  };
  // Before any mark is written, since a file with marks cannot be read.
  const unmarked = new Map(files);
  const inTheirWords = both.length > 0 ? documentsOf(served.items, mine.docs).docs : changed;
  for (const doc of both) {
    const here = mine.docs.get(documentKey(doc))!;
    if (sameMeaning(here, inTheirWords.get(documentKey(doc)))) continue;
    put(here.file, await byValue(here.file, unmarked, inTheirWords) ?? mergeText(scratch, folder.get(here.file)!, '', theirs.files.get(theirFileOf(doc))!));
  }
  for (const [doc, file] of taken) put(file, mergeText(scratch, folder.get(file)!, '', theirs.files.get(theirFileOf(doc))!));

  for (const [file, to] of theirs.files) {
    const from = theirs.placed.get(file);
    if (from === undefined || from === to) continue;
    const ours = files.get(file);
    if (ours !== undefined) {
      const merged = mergeText(scratch, ours, from, to);
      // Two texts can merge into one that says a key twice: both sides added it, in different places.
      if (!merged.conflict && reads(file, merged.text)) put(file, merged);
      else put(file, await byValue(file, unmarked, changed) ?? (merged.conflict ? merged : mergeText(scratch, ours, '', to)));
      continue;
    }
    const doc = [...source.docs.values()].find((d) => d.file === file);
    if (!doc) continue;
    const [dir, name] = file.split('/') as [SyncedFolder, string];
    files.set(file, to);
    for (const [k, v] of withBarrelLine(reader, files, dir, doc.exportName, name)) files.set(k, v);
    notes.push(`${describeDocument(doc)}: deleted here and changed on the server, so \`${file}\` is back. Delete it again if it should go.`);
  }
  return { files, conflicts };
}

interface MergedText {
  text: string;
  conflict: boolean;
}

/** `git merge-file` over three texts. */
function mergeText(scratch: string, ours: string, from: string, to: string): MergedText {
  // A file kept with Windows line ends stays so, and its line ends are no change.
  const spelled = ours.includes('\r\n') && !/(^|[^\r])\n/.test(ours) ? (text: string) => text.replace(/\r?\n/g, '\r\n') : (text: string) => text;
  const [base, theirs] = [spelled(from), spelled(to)];
  if (ours === base || ours === theirs) return { text: theirs, conflict: false };
  mkdirSync(scratch, { recursive: true });
  const paths = { ours: join(scratch, 'ours'), base: join(scratch, 'base'), theirs: join(scratch, 'theirs') };
  try {
    writeFileSync(paths.ours, ours);
    writeFileSync(paths.base, base);
    writeFileSync(paths.theirs, theirs);
    const args = ['merge-file', '-p', '-L', 'these files', '-L', 'the last sync', '-L', 'the server', paths.ours, paths.base, paths.theirs];
    try {
      return { text: execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), conflict: false };
    } catch (error) {
      // The exit status is the number of conflicts; 255 and a missing git are errors.
      const { status, stdout, message } = error as { status?: number | null; stdout?: string; message: string };
      if (typeof status !== 'number' || status >= 128 || typeof stdout !== 'string') throw new Error(`The merge needs git, and \`git merge-file\` failed: ${message}`);
      return { text: stdout, conflict: true };
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
