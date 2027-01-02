// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] What the files and the server last had in common of a document,
 * worked out from two lines through time: the versions that git holds of its
 * file, and the versions that were live on the server.
 *
 * The longest part that both lines hold, in one order, is what was synced, and
 * its newest version is what both sides start from. Where the files still say
 * it, the server moved on, and where the server still says it, the files did.
 * Nobody commits after every sync, and a commit may hold more than one, so the
 * lines are compared as documents first and, where that does not settle it,
 * value by value. Where they have nothing in common, the result has nothing
 * either, and the two sides are a conflict.
 *
 * Many a value is one of a few, such as a switch, and comes back, so that both
 * lines may hold it by chance. So the values are compared only from the newest
 * version on that the documents have in common as a whole.
 */

import { isOrderedMap } from './documents.js';
import { ORDERED, valueText } from './stored-form.js';

type Value = Record<string, unknown>;
type Path = readonly string[];

/** What a document said on the server, and whether `os push` had sent it. Undefined is a document that was not there. */
export interface LiveVersion {
  value: Value | undefined;
  pushed: boolean;
}

export interface Lines {
  /** What the file says now. */
  here: Value | undefined;
  /** What it said in each commit, newest first. */
  files: ReadonlyArray<Value | undefined>;
  /** What was live on the server, newest first, one at least. */
  server: readonly LiveVersion[];
}

/** What is known where a sync was recorded: the record stays the base, but where the lines say more. */
export interface Recorded {
  record: Value | undefined;
  /**
   * Whether the files' version is the base where they went back to what they said
   * before somebody changed it on the server: its change is then brought in
   * again. With the record as the base the files would undo it.
   */
  bringBack: boolean;
}

/** The last common version of a document, or undefined where one side made it. */
export function commonVersion({ here, files, server }: Lines, recorded?: Recorded): Value | undefined {
  if (recorded) return baseAt({ here, files, server, recorded }, []) as Value | undefined;
  // No sync is recorded, so what is not committed was changed here since the last one.
  const line = files.some((version) => version !== undefined) ? files : [here, ...files];
  return baseAt({ here, files: line, server: withoutDetours(server) }, []) as Value | undefined;
}

/** The versions but for each time a document was gone until a push brought it back as it had been: the files had it all along. */
const withoutDetours = (server: readonly LiveVersion[]): LiveVersion[] => server.filter(({ value }, i) => {
  const next = server[i - 1];
  return value !== undefined || !next?.pushed || !server.slice(i + 1).some((older) => sameVersion(older.value, next.value));
});

/** One place of a document in all its versions. */
interface Place {
  here: unknown;
  files: readonly unknown[];
  server: ReadonlyArray<{ value: unknown; pushed: boolean }>;
  /** Whether both lines begin with one version of the document, so that they have it in common also where it says nothing. */
  anchored?: boolean;
  recorded?: { record: unknown; bringBack: boolean };
}

const isRecord = (v: unknown): v is Value => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether two versions of a document say the same, the order of its fields included. */
export const sameVersion = (a: Value | undefined, b: Value | undefined): boolean => textOf(a, []) === textOf(b, []);

/**
 * Whether there is a place where neither the file nor the newest commit says
 * what was recorded. Elsewhere the commits say no more than the record does.
 */
export function movedWithCommits(here: unknown, record: unknown, committed: unknown, path: Path = []): boolean {
  const [now, was, commit] = [here, record, committed].map((value) => textOf(value, path));
  if (now === was || commit === was) return false;
  if (now === commit || !isRecord(here) || !isRecord(record) || !isRecord(committed)) return true;
  return [...new Set([...Object.keys(here), ...Object.keys(record)])].some((key) => movedWithCommits(here[key], record[key], committed[key], [...path, key]));
}

/** Versions that follow each other and say the same, the newest of them `at` that place in the line. `pushed` is said of the oldest, which brought the value in. */
interface Run {
  at: number;
  value: unknown;
  text: string | undefined;
  pushed: boolean;
}

function baseAt(place: Place, path: Path): unknown {
  if (place.recorded) return besideRecord(place, place.recorded, path);
  const [files, server] = [runsOf(place.files.map((value) => ({ value, pushed: false })), path), runsOf(place.server, path)];
  const [here, live] = [textOf(place.here, path), server[0]!];
  if (here === live.text) return live.value;
  const common = newestCommon(files, server);
  const sure = common?.sure || place.anchored ? common : undefined;
  const gone = here === undefined ? files : live.text === undefined ? server : undefined;
  if (sure && (gone || here === sure.text || live.text === sure.text)) return sure.value;
  // What one side deleted is what it held, though the other side does not know it.
  if (gone) return gone.find(({ text }) => text !== undefined)?.value;
  if (!sure) return baseWithin(place, path);
  const since = { ...place, anchored: true, files: place.files.slice(0, files[sure.file]!.at + 1), server: place.server.slice(0, server[sure.newest]!.at + 1) };
  return baseWithin(since, path) ?? sure.value;
}

function besideRecord(place: Place, { record, bringBack }: NonNullable<Place['recorded']>, path: Path): unknown {
  const [here, recordText] = [textOf(place.here, path), textOf(record, path)];
  if (here === recordText) return record;
  const [files, server] = [runsOf(place.files.map((value) => ({ value, pushed: false })), path), runsOf(place.server, path)];
  const [live, common] = [server[0]!, newestCommon(files, server)];
  const within = (): Value | undefined => (here === undefined || live.value === undefined ? undefined : baseWithin(place, path));
  const recordedAt = server.findIndex(({ text }) => text === recordText);
  if (!common || recordedAt < 0) return within() ?? record;
  // The files went on from what the server says now, and had it after the last sync.
  if (common.sure && common.text === live.text && common.oldest < recordedAt) return common.value;
  if (common.text !== files[0]!.text || here !== common.text) return within() ?? record;
  // The commit is newer than the last sync: it came by git.
  if (common.newest < recordedAt) return common.value;
  const since = server.slice(0, common.newest).filter(({ pushed }) => !pushed).length;
  if (since === 0) return record;
  return (since < common.newest && within()) || (bringBack ? common.value : record);
}

/** The base of each key, or undefined when a version is no record. */
function baseWithin(place: Place, path: Path): Value | undefined {
  const { here, files, server, recorded } = place;
  const now = recorded ? [files[0], server[0]!.value, here, recorded.record] : [here, server[0]!.value];
  if (![...files, ...server.map(({ value }) => value), ...now].every((value) => value === undefined || isRecord(value))) return undefined;
  const placeOf = (of: (version: Value | undefined) => unknown): Place => {
    const at = (version: unknown): unknown => of(version as Value | undefined);
    return {
      ...place,
      here: at(here),
      files: files.map(at),
      server: server.map(({ value, pushed }) => ({ value: at(value), pushed })),
      ...(recorded ? { recorded: { ...recorded, record: at(recorded.record) } } : {}),
    };
  };
  const keys = now.map((value) => Object.keys((value ?? {}) as Value));
  const base = new Map([...new Set(keys.flat())].map((key) => [key, baseAt(placeOf((version) => version?.[key]), [...path, key])] as const).filter(([, value]) => value !== undefined));
  return Object.fromEntries(isOrderedMap(path) ? inOrder(base, keys, placeOf) : base);
}

/**
 * The entries of a map whose order counts. The order is a value too: that of
 * the keys which every side has now. Where the lines do not settle it, it is
 * the files', so that the server's counts as the newer one.
 */
function inOrder(base: ReadonlyMap<string, unknown>, keys: readonly string[][], placeOf: (at: (version: Value | undefined) => unknown) => Place): Array<[string, unknown]> {
  const shared = keys[0]!.filter((key) => keys.every((side) => side.length === 0 || side.includes(key)));
  const orderOf = (version: Value | undefined): string[] | undefined => {
    const order = Object.keys(version ?? {}).filter((key) => shared.includes(key));
    return order.length === shared.length ? order : undefined;
  };
  const place = placeOf(orderOf);
  const known = { ...place, files: place.files.filter((order) => order !== undefined), server: place.server.filter(({ value }) => value !== undefined) };
  const order = (shared.length > 0 ? baseAt(known, []) : undefined) as string[] | undefined;
  const frame = keys.find((side) => valueText(side.filter((key) => shared.includes(key))) === valueText(order)) ?? [...(order ?? []), ...keys[0]!.filter((key) => !shared.includes(key))];
  const out = (order ? frame : keys[0]!).filter((key) => base.has(key));
  for (const side of keys) {
    for (const [i, key] of side.entries()) {
      if (!base.has(key) || out.includes(key)) continue;
      const before = side.slice(0, i).reverse().find((other) => out.includes(other));
      out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, key);
    }
  }
  return out.map((key) => [key, base.get(key)]);
}

/** A value as text, with the order of the keys where it is part of the value. */
function textOf(value: unknown, path: Path): string | undefined {
  if (!isRecord(value)) return valueText(value);
  const ordered = path.length === 0 ? [...ORDERED].map((key) => (isRecord(value[key]) ? Object.keys(value[key]) : [])) : isOrderedMap(path) ? Object.keys(value) : [];
  return `${valueText(value)}${JSON.stringify(ordered)}`;
}

function runsOf(versions: Place['server'], path: Path): Run[] {
  const runs: Run[] = [];
  for (const [at, { value, pushed }] of versions.entries()) {
    const text = textOf(value, path);
    const newer = runs.at(-1);
    if (newer?.text === text && newer) newer.pushed = pushed;
    else runs.push({ at, value, text, pushed });
  }
  return runs;
}

/** One value that both lines hold says more than any number of times that both held none. */
const HELD = 1000;

/**
 * The newest version of the longest part that two lines have in common, or
 * undefined when there is none, or when there are two such parts and they
 * begin with other values. `file` says where in the files' line that version
 * is, and `newest` and `oldest` where in the server's it may be. It is `sure`
 * when the lines have a value in common, and not only times that both had none.
 */
function newestCommon(files: readonly Run[], server: readonly Run[]): { value: unknown; text: string | undefined; file: number; newest: number; oldest: number; sure: boolean } | undefined {
  const length = [...files, undefined].map(() => new Array<number>(server.length + 1).fill(0));
  const through = (i: number, j: number): number => (files[i]!.text !== server[j]!.text ? 0 : length[i + 1]![j + 1]! + (files[i]!.text === undefined ? 1 : HELD));
  for (let i = files.length - 1; i >= 0; i--) {
    for (let j = server.length - 1; j >= 0; j--) length[i]![j] = Math.max(through(i, j), length[i + 1]![j]!, length[i]![j + 1]!);
  }
  const longest = length[0]![0]!;
  const first = server.flatMap((_, j) => (longest > 0 && files.some((_, i) => through(i, j) === longest) ? [j] : []));
  const [newest, oldest] = [first[0], first.at(-1)];
  if (newest === undefined || oldest === undefined || first.some((j) => server[j]!.text !== server[newest]!.text)) return undefined;
  const file = files.findIndex((_, i) => through(i, newest) === longest);
  return { value: server[newest]!.value, text: server[newest]!.text, file, newest, oldest, sure: longest >= HELD };
}
