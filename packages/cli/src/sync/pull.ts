// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6, D7] What `os pull` does to a package's folder, computed whole
 * before anything is written.
 *
 * Three texts of every file meet: the folder at the last sync, that folder
 * with the environment's change written into it, and the folder as it is now.
 * They are merged as git merges, so a place both sides changed is left with
 * git's conflict marks in the file, and everything else is taken.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentKeyOfItem, documentsOf, sameDocument, sameValue, type StoredItems } from './documents.js';
import { checkDocuments, describeDocument, documentKey, readPackageSource, type Document, type FolderFiles, type PackageSource } from './package-source.js';
import { SYNCED_FOLDERS, type SourceReader } from './source-file.js';
import { SYNCED_MANIFEST_KEYS, syncedManifest, type SyncState } from './state.js';
import { newPackageFolder, placeDocuments, withBarrelLine, writeTargets } from './write-source.js';

export interface PullInput {
  reader: SourceReader;
  id: string;
  /** The folder as it is, or null when there is none. */
  folder: FolderFiles | null;
  /** The record of the last sync, or null. */
  state: SyncState | null;
  served: { manifest: Record<string, unknown>; items: StoredItems };
  /** Make the folder equal to the environment, whatever it holds. */
  replace: boolean;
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
  conflicts: string[];
}

/** Both sides hold the package, no sync is recorded here, and they differ: which side counts is a person's to say. */
export class NoCommonSync extends Error {
  constructor(readonly differences: string[]) {
    super('The files and the server both hold this package, they differ, and no earlier sync is recorded here.');
  }
}

/** `object 'ticket'`, or `the list views of 'ticket'`, for a document key. */
const nameOf = (key: string): string => describeDocument({ type: key.slice(0, key.indexOf('/')) as Document['type'], name: key.slice(key.indexOf('/') + 1) });

export async function computePull(input: PullInput): Promise<PullResult> {
  const { reader, id, served } = input;
  const folder = input.folder ?? newPackageFolder(served.manifest);
  // With no folder to merge into, or `--replace`, or no recorded sync, the folder itself is what the environment is compared with.
  const state = input.folder && !input.replace ? input.state : null;
  const base = state?.files ?? folder;
  const source = readPackageSource(reader, id, base);
  const now = documentsOf(served.items, source.docs);
  const was = state ? documentsOf(state.items, source.docs).docs : source.docs;
  const manifestNow = syncedManifest(served.manifest);
  const manifestWas = state?.manifest ?? syncedManifest(source.manifest.value);

  const held = new Set(now.refused.map(({ item }) => documentKeyOfItem(item)));
  const changed = new Map([...now.docs].filter(([key, doc]) => !held.has(key) && !sameDocument(was.get(key)?.value, doc.value)));
  const gone = new Set([...was.keys()].filter((key) => !now.docs.has(key) && !held.has(key)));
  const manifestChanged = !sameValue(manifestWas, manifestNow);
  if (input.folder && !input.state && !input.replace && (changed.size > 0 || gone.size > 0 || held.size > 0 || manifestChanged)) {
    throw new NoCommonSync([
      ...[...changed.keys(), ...held].map((key) => `${nameOf(key)}: ${was.has(key) ? 'not the same on both sides' : 'on the server only'}`),
      ...[...gone].map((key) => `${nameOf(key)}: in the files only`),
      ...(manifestChanged ? ['the manifest: not the same on both sides'] : []),
    ]);
  }

  const unpulled: Unpulled[] = now.refused.map(({ item, reason }) => ({ what: `${item.type} '${item.name}'`, reason }));
  const left = new Set(held);
  const leave = (key: string, reason: string, at: { file?: string; line?: number } = {}): void => {
    if (left.has(key)) return;
    left.add(key);
    unpulled.push({ what: key === 'manifest' ? 'the manifest' : nameOf(key), reason, ...at });
  };

  for (const [key, reason] of await refusedByTheCheck({ ...source.manifest.value, ...manifestNow }, source, changed, gone)) {
    leave(key, reason);
    changed.delete(key);
    gone.delete(key);
  }

  // A file whose definition is gone from the environment goes too, unless it was edited since.
  const notes: string[] = [];
  const mine = readPackageSource(reader, id, folder);
  for (const key of gone) {
    const file = source.docs.get(key)?.file;
    if (file === undefined || !folder.has(file) || folder.get(file) === base.get(file)) continue;
    gone.delete(key);
    notes.push(`${nameOf(key)}: deleted on the server and edited here, so \`${file}\` is kept. Delete it by hand if it should go.`);
  }

  const theirs = await writeTargets(reader, id, base, { docs: changed, gone, ...(manifestChanged ? { manifest: manifestNow } : {}) }, input.scratch);
  for (const { key, reason, file, line } of theirs.unwritten) leave(key, reason, { file, ...(line === undefined ? {} : { line }) });

  const merged = mergeFolders(input, { folder, base, theirs, source, mine, changed, gone: [...gone], left, notes });
  // A part that is not in the files keeps the record of its last sync, so that it is seen as changed again.
  const items: StoredItems = new Map([...(input.state?.items ?? [])].filter(([, item]) => left.has(documentKeyOfItem(item))));
  for (const [key, item] of served.items) if (!left.has(documentKeyOfItem(item))) items.set(key, item);

  return {
    ...merged,
    state: { items, manifest: left.has('manifest') ? manifestWas : manifestNow, files: theirs.files },
    changes: [
      ...[...changed.keys()].filter((key) => !left.has(key)).map((key) => `${was.has(key) ? 'changed' : 'new'}: ${nameOf(key)}`),
      ...[...gone].filter((key) => !left.has(key)).map((key) => `deleted: ${nameOf(key)}`),
      ...(manifestChanged && !left.has('manifest') ? [`changed: the manifest (${SYNCED_MANIFEST_KEYS.filter((k) => !sameValue(manifestWas[k], manifestNow[k])).join(', ')})`] : []),
    ],
    unpulled,
    notes,
  };
}

/**
 * The changed documents the check of ADR-0171 D3 refuses, each with the
 * reason. When the set is refused as a whole and no one document is to blame,
 * every changed document is refused.
 */
async function refusedByTheCheck(manifest: Record<string, unknown>, source: PackageSource, changed: ReadonlyMap<string, Document>, gone: ReadonlySet<string>): Promise<Map<string, string>> {
  const refused = new Map<string, string>();
  const check = async (without?: string): Promise<Array<[string | undefined, string]>> => {
    const docs = new Map<string, Document>(source.docs);
    for (const [key, doc] of changed) if (key !== without && !refused.has(key)) docs.set(key, doc);
    for (const key of gone) if (key !== without && !refused.has(key)) docs.delete(key);
    return (await checkDocuments(manifest, [...docs.values()])).map(({ doc, message }) => [doc && documentKey(doc), message]);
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
}

/** The folder as it is, with what the environment changed merged into it. */
function mergeFolders({ reader, scratch }: PullInput, { folder, base, theirs, source, mine, changed, gone, left, notes }: MergeInput): { files: FolderFiles; conflicts: string[] } {
  if (folder === base) return { files: theirs.files, conflicts: [] };
  const conflicts: string[] = [];
  const merge = (file: string, ours: string, from: string, to: string): string => {
    const { text, conflict } = mergeText(scratch, ours, from, to);
    if (conflict) conflicts.push(file);
    return text;
  };

  // The same files come and go here as did there, so a barrel never conflicts.
  const fresh = [...changed].filter(([key]) => !source.docs.has(key) && !left.has(key)).map(([, doc]) => doc);
  const both = fresh.filter((doc) => mine.docs.has(documentKey(doc)));
  const added = fresh.filter((doc) => !both.includes(doc));
  const { files, taken } = placeDocuments(reader, folder, gone.flatMap((key) => source.docs.get(key)?.file ?? []), added);
  const theirFileOf = (doc: Document): string => {
    const { folder: dir, ending } = SYNCED_FOLDERS.find((f) => f.type === doc.type)!;
    return `${dir}/${doc.name}${ending}`;
  };
  for (const doc of both) {
    const here = mine.docs.get(documentKey(doc))!;
    if (!sameDocument(here.value, doc.value)) files.set(here.file, merge(here.file, folder.get(here.file)!, '', theirs.files.get(theirFileOf(doc))!));
  }
  for (const [doc, file] of taken) files.set(file, merge(file, folder.get(file)!, '', theirs.files.get(theirFileOf(doc))!));

  for (const [file, to] of theirs.files) {
    const from = theirs.placed.get(file);
    if (from === undefined || from === to) continue;
    const ours = files.get(file);
    if (ours !== undefined) {
      files.set(file, merge(file, ours, from, to));
      continue;
    }
    const doc = [...source.docs.values()].find((d) => d.file === file);
    if (!doc) continue;
    const [dir, name] = file.split('/') as [(typeof SYNCED_FOLDERS)[number]['folder'], string];
    files.set(file, to);
    for (const [k, v] of withBarrelLine(reader, files, dir, doc.exportName, name)) files.set(k, v);
    notes.push(`${describeDocument(doc)}: deleted here and changed on the server, so \`${file}\` is back. Delete it again if it should go.`);
  }
  return { files, conflicts };
}

/** `git merge-file` over three texts. */
function mergeText(scratch: string, ours: string, base: string, theirs: string): { text: string; conflict: boolean } {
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
