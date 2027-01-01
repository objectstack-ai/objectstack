// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] What the two sides of a sync are compared with, where the
 * record of the last one does not say it: on a machine that has no record, and
 * for files that git took back, or brought further, since it was written.
 *
 * It is worked out for the documents that differ, from the versions that git
 * holds of their files and those in the server's metadata history
 * (`common-version.ts`). The result has the form of a record, so that a pull
 * and a push go on from it as from one.
 */

import { commonVersion, movedWithCommits, sameVersion, type LiveVersion } from './common-version.js';
import { committedVersions } from './committed.js';
import { differencesOf } from './differences.js';
import { documentKeyOfItem, documentsOf, itemKey, itemsOf, sameMeaning, sameValue, type StoredItem, type StoredItems } from './documents.js';
import { liveDocuments, type LiveDocument } from './live-versions.js';
import { fileForm, functionsOf, storedForm, storedScript, type MadeScripts } from './logic.js';
import { describeKey, documentIn, documentKey, documentOfKey, manifestIn, readPackageSource, type Document, type FolderFiles, type PackageSource, type SourceDocument } from './package-source.js';
import type { Unpushed } from './pull.js';
import type { ServedPackage, SyncServer } from './server.js';
import { PACKAGE_INDEX_FILE, type SourceReader } from './source-file.js';
import { syncedManifest, type SyncState } from './state.js';
import { readAs } from './stored-form.js';
import { rowOf, type SyncedFolder } from './synced-types.js';
import { withBarrelLine, writeTargets } from './write-source.js';

type Value = Record<string, unknown>;

export interface StartingPointInput {
  reader: SourceReader;
  id: string;
  packageDir: string;
  folder: FolderFiles | null;
  /** The folder's documents, as its files have them. */
  source: PackageSource | null;
  made: MadeScripts | null;
  server: Pick<SyncServer, 'historyOf' | 'bodiesOf'>;
  /** A folder this may fill, and removes. */
  scratch: string;
}

export interface StartingPoint {
  /** The record, or what stands for it. Null when nobody can tell it, and when the two sides hold the same. */
  state: SyncState | null;
  /** Set when it stands for a record that is not there: whether this clone lacks older commits, so that less is known. */
  found?: { shallow: boolean };
  /** What was changed on the server and the files went back behind: a push would undo it. */
  wentBack: Unpushed[];
}

/** What the files say of a document or of the manifest, now and in the commits, newest first, and what the record does. */
interface Said {
  key: string;
  here: Value | undefined;
  files: ReadonlyArray<Value | undefined>;
  record: Value | undefined;
}

/** What a sync may start from, of a document or of the manifest. */
interface Base {
  key: string;
  /** Where the files went back, this is what the server had after that. */
  kept: Value | undefined;
  /** And this is what the files went back to. */
  back: Value | undefined;
}

/** Stands for the manifest where the others are document keys. */
const MANIFEST = 'manifest';

/** Stands for a script that `logic/` makes: the older ones cannot be made again. */
const SCRIPT = 'return;';

const scriptIn = (items: StoredItems, doc: string, place: string): string | undefined => storedScript(items.get(doc), place)?.source;
const itemsAt = (items: StoredItems | undefined, key: string): StoredItem[] => [...items?.values() ?? []].filter((item) => documentKeyOfItem(item) === key);
const byKey = (items: readonly StoredItem[]): StoredItems => new Map(items.map((item) => [itemKey(item), item]));
const unixText = (text: string | undefined): string | undefined => text?.replace(/\r\n/g, '\n');

/**
 * `state` is the record of the last sync with the server that `served` was read
 * from, or null when there is none. Where the files went back behind a change
 * made on the server, `bringBack` says that it counts as not pulled yet.
 */
export async function startingPoint(input: StartingPointInput, served: ServedPackage, state: SyncState | null, bringBack: boolean): Promise<StartingPoint> {
  const { reader, id, packageDir, folder, source, made, server } = input;
  const asRecorded: StartingPoint = { state, wentBack: [] };
  if (!folder || !source) return asRecorded;

  const now = documentsOf(served.items, source.docs);
  const held = new Set(now.refused.map(({ item }) => documentKeyOfItem(item)));
  const others = state ? documentsOf(state.items, source.docs).docs : now.docs;
  /** Whether the server has another script than `logic/` makes now, with no record to say which side changed it. */
  const otherScript = (doc: string, place: string): boolean => !state && scriptIn(served.items, doc, place) !== made?.scripts.get(place)?.source;
  const differing = [...new Set([...source.docs.keys(), ...others.keys()])].filter((key) => {
    const here = source.docs.get(key);
    return !held.has(key) && (!sameMeaning(here, others.get(key)) || functionsOf(here).some((place) => otherScript(key, place.key)));
  });
  const manifest = { here: syncedManifest(source.manifest.value), now: syncedManifest(served.manifest) };
  const manifestDiffers = !sameValue(manifest.here, state?.manifest ?? manifest.now);
  if (differing.length === 0 && !manifestDiffers && (state || held.size === 0)) return asRecorded;

  const sides = new Sides(reader, source, folder, served.items);
  const committed = committedVersions(packageDir, [PACKAGE_INDEX_FILE, ...differing.map((key) => sides.fileOf(key))]);
  // With no git there is nothing to add to a record.
  if (state && !committed) return asRecorded;
  const textsOf = (file: string): ReadonlyArray<string | undefined> => {
    const texts = committed?.files.get(file);
    return state ? textsFrom(folder.get(file), texts ?? [undefined]) : texts ?? [];
  };
  const asked = differing.flatMap((key): Array<Said & { items: Set<string> }> => {
    const { files, items } = sides.committed(key, textsOf(sides.fileOf(key)));
    const here = sides.comparable(key, sides.itemsOf(source.docs.get(key))) ?? undefined;
    const record = sides.comparable(key, itemsAt(state?.items, key)) ?? undefined;
    if (state && (files.length === 0 || !movedWithCommits(here, record, files[0]))) return [];
    return [{ key, here, files, record, items: new Set([...items, ...itemsAt(state?.items, key).map(itemKey)]) }];
  });
  const manifests = textsOf(PACKAGE_INDEX_FILE).flatMap((text) => {
    const said = text === undefined ? undefined : manifestIn(reader, text);
    return said ? [syncedManifest(said)] : [];
  });
  const manifestAsked = manifestDiffers && (!state || (manifests.length > 0 && movedWithCommits(manifest.here, state.manifest, manifests[0])));
  if (state && asked.length === 0 && !manifestAsked) return asRecorded;

  const lines = await liveDocuments(server, id, asked.map(({ items }) => items), served.items);
  if (!lines) return asRecorded;
  const bases = asked.map((said, i) => {
    const live = lines[i]!.flatMap(({ items, pushed }): LiveVersion[] => {
      const value = sides.comparable(said.key, [...items.values()]);
      return value === null ? [] : [{ value, pushed }];
    });
    return baseOf(said, live, state !== null);
  });
  if (manifestAsked) {
    // No history is kept of it. The oldest one that git has stands for what the server had before.
    const live = [manifest.now, ...manifests.slice(-1)].map((value) => ({ value, pushed: false }));
    bases.push(baseOf({ key: MANIFEST, here: manifest.here, files: manifests, record: state?.manifest }, live, state !== null));
  }

  const wentBack = bases.filter(({ kept, back }) => !sameVersion(kept, back)).map(({ key, kept, back }) => {
    const what = key === MANIFEST ? 'the manifest' : describeKey(key);
    if (!kept || !back) return { what: `${what}: only ${back ? 'in the files' : 'on the server'}`, differences: [] };
    const [from, to] = key === MANIFEST ? [kept, back] : [kept, back].map((value) => sides.inWords(key, value)?.value);
    return { what, differences: differencesOf(from, to) };
  });
  /**
   * The script of a place at the last sync. Without a record it is the one on
   * the server where `os push` sent it, so that the change is one of `logic/`,
   * and an empty one where somebody edited it there.
   */
  const scriptOf = (doc: string, place: string): string => {
    const line = lines[asked.findIndex(({ key }) => key === doc)];
    if (!state && otherScript(doc, place) && !(line && wasPushed(line, doc, place))) return '';
    return scriptIn((state ?? served).items, doc, place) ?? '';
  };
  return {
    state: await asRecord(input, sides, bases.map(({ key, kept, back }) => ({ key, value: bringBack ? back : kept })), {
      start: state ?? { items: served.items, manifest: manifest.now, files: folder, entry: served.entry },
      gone: state ? [] : held,
      itemsOf: (doc) => sides.itemsOf(doc, (place) => scriptOf(documentKey(doc), place)),
    }),
    ...(state ? {} : { found: { shallow: committed?.shallow ?? false } }),
    wentBack,
  };
}

/** The texts of a file in its commits, newest first, from the one that the file is at. */
function textsFrom(here: string | undefined, texts: ReadonlyArray<string | undefined>): ReadonlyArray<string | undefined> {
  return here === undefined ? texts : texts.slice(Math.max(0, texts.findIndex((text) => unixText(text) === unixText(here))));
}

function baseOf({ key, here, files, record }: Said, server: LiveVersion[], recorded: boolean): Base {
  if (!recorded) {
    const common = commonVersion({ here, files, server });
    return { key, kept: common, back: common };
  }
  const [kept, back] = [false, true].map((bringBack) => commonVersion({ here, files, server }, { record, bringBack }));
  return { key, kept, back };
}

/** Whether `os push` sent the script that the server has in a place, and nobody edited it there since. */
function wasPushed(line: readonly LiveDocument[], doc: string, place: string): boolean {
  const other = line.findIndex(({ items }) => scriptIn(items, doc, place) !== scriptIn(line[0]!.items, doc, place));
  return line.at(other < 0 ? -1 : other - 1)!.pushed;
}

/** A package's documents on both sides, and the one form in which any two versions of a document compare. */
class Sides {
  /** The files' documents, and the newest committed one of each that is not in the files. */
  private readonly known: Map<string, SourceDocument>;
  /** The texts of their files. */
  private readonly texts: FolderFiles;

  constructor(private readonly reader: SourceReader, private readonly source: PackageSource, folder: FolderFiles, private readonly served: StoredItems) {
    this.known = new Map(source.docs);
    this.texts = new Map(folder);
  }

  fileOf(key: string): string {
    const { type, name } = documentOfKey(key);
    return this.known.get(key)?.file ?? `${rowOf(type).folder}/${name}${rowOf(type).ending}`;
  }

  /** What the texts of a document's file say, and the keys of the items that any version of it is stored as. A text that cannot be read is no version. */
  committed(key: string, texts: ReadonlyArray<string | undefined>): { files: Array<Value | undefined>; items: string[] } {
    const file = this.fileOf(key);
    const versions = texts.flatMap((text) => {
      const doc = text === undefined ? undefined : documentIn(this.reader, file, text);
      if (text !== undefined && (!doc || documentKey(doc) !== key)) return [];
      if (doc && !this.known.has(key)) {
        this.known.set(key, doc);
        this.texts.set(file, text!);
      }
      return [doc];
    });
    return {
      files: versions.map((doc) => this.comparable(key, this.itemsOf(doc))).filter((value) => value !== null),
      items: [...[...versions, this.source.docs.get(key)].flatMap((doc) => this.itemsOf(doc)), ...itemsAt(this.served, key)].map(itemKey),
    };
  }

  /** The items a document is stored as, each script that `logic/` makes as `script` has it for its place. */
  itemsOf(doc: Document | undefined, script: (place: string) => string = () => SCRIPT): StoredItem[] {
    return (doc ? itemsOf(storedForm(doc, script), String(this.source.manifest.value.namespace ?? ''), this.served) : []).map((item) => ({ ...item, version: null }));
  }

  /**
   * What the schema reads out of a version, without the scripts that `logic/`
   * makes. Undefined is no document, and null one that a file cannot hold.
   */
  comparable(key: string, items: readonly StoredItem[]): Value | undefined | null {
    const named = this.known.get(key);
    const plain = items.map((item) => {
      const doc = { type: item.type, name: item.name, value: item.body };
      return { ...item, body: readAs(item.type, named ? storedForm({ ...doc, value: fileForm(doc, named) }, () => SCRIPT).value : item.body) };
    });
    const { docs, refused } = documentsOf(byKey(plain), new Map());
    return refused.length > 0 ? null : docs.get(key)?.value;
  }

  /** Such a version in the words that the files have for it, else in those of the server. */
  inWords(key: string, value: Value | undefined): Document | undefined {
    const said = value && documentsOf(byKey(this.itemsOf({ ...documentOfKey(key), value })), documentsOf(this.served, this.known).docs).docs.get(key);
    return said && (documentsOf(byKey(this.itemsOf(said)), this.known).docs.get(key) ?? said);
  }

  /** The files with that of a document put back, where they have it no more. */
  withFileOf(files: FolderFiles, key: string): FolderFiles {
    const doc = this.known.get(key);
    if (!doc || files.has(doc.file)) return files;
    const [folder, name] = doc.file.split('/') as [SyncedFolder, string];
    return withBarrelLine(this.reader, new Map(files).set(doc.file, this.texts.get(doc.file)!), folder, doc.exportName, name);
  }
}

/** The bases written down as the sync would have recorded them, over the record `start`. */
async function asRecord({ reader, id, scratch }: StartingPointInput, sides: Sides, bases: ReadonlyArray<{ key: string; value: Value | undefined }>, { start, gone: held, itemsOf }: { start: SyncState; gone: Iterable<string>; itemsOf: (doc: Document) => StoredItem[] }): Promise<SyncState> {
  const docs = new Map<string, Document>();
  const gone = new Set(held);
  let manifest: Value | undefined;
  for (const { key, value } of bases) {
    const doc = key === MANIFEST ? undefined : sides.inWords(key, value);
    if (key === MANIFEST) manifest = value ?? {};
    else if (doc) docs.set(key, doc);
    else gone.add(key);
  }
  const present = readPackageSource(reader, id, start.files).docs;
  const before = [...docs.keys()].filter((key) => !present.has(key)).reduce((files, key) => sides.withFileOf(files, key), start.files);
  const write = (): ReturnType<typeof writeTargets> => writeTargets(reader, id, before, { docs, gone, ...(manifest ? { manifest } : {}) }, scratch);
  let written = await write();
  if (written.unwritten.length > 0) {
    // What cannot be written counts as made by both sides.
    for (const { key } of written.unwritten) if (docs.delete(key)) gone.add(key);
    written = await write();
  }
  const items: StoredItems = new Map([...start.items].filter(([, item]) => !docs.has(documentKeyOfItem(item)) && !gone.has(documentKeyOfItem(item))));
  for (const doc of docs.values()) for (const item of itemsOf(doc)) items.set(itemKey(item), item);
  return { ...start, items, manifest: manifest ?? start.manifest, files: written.files };
}
