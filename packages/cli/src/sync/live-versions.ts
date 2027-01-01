// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] The versions of a document that were live on a server, worked
 * out from the entries of its metadata history.
 *
 * The history has an entry for each save, and does not say which of them was a
 * draft. A draft was never live, so the live versions are followed back one by
 * one, from the version the server has now: each entry names the checksum of
 * the one it replaced.
 */

import { itemKey, type StoredItem, type StoredItems } from './documents.js';
import type { SyncServer } from './server.js';

/** An entry of the metadata history, without the body it holds. */
export interface HistoryEntry {
  id: string;
  /** Its place in the history of the whole environment. */
  seq: number;
  type: string;
  name: string;
  operation: string;
  /** The checksum of the body. */
  checksum: string | null;
  /** The checksum of the version it replaced: the live one, or for a draft the draft before it. */
  replaced: string | null;
  note: string | null;
}

/** What the publish of an `os push` leaves in the history. */
export const PUSH_NOTE = 'os push';

/** How far back it goes. */
const VERSIONS = 100;

/** A time in the life of an item: from an entry on, as the entry has it, or not there. */
interface Step {
  since: number;
  entry: HistoryEntry | null;
  /** The one before, or nothing where the entries do not reach back so far. */
  before?: Step;
}

const NEVER_THERE: Step = { since: -Infinity, entry: null };

/** The time of an item that began last, out of its `entries`, newest first: with the checksum `now`, or not there for null. Nothing when no entry says so. */
function lastStep(entries: readonly HistoryEntry[], now: string | null): Step | undefined {
  /** The last time with each checksum so far, and nothing for one that only drafts had. */
  const live = new Map<string, Step | undefined>();
  let absent = NEVER_THERE;
  for (const entry of [...entries].reverse()) {
    const { seq: since, operation, checksum, replaced } = entry;
    const before = replaced === null ? absent : live.get(replaced);
    // An update that replaced nothing is the first save of a draft, and one that replaced a draft is a later one.
    const draft = operation === 'update' && (replaced === null || (live.has(replaced) && !before));
    if (operation === 'delete') absent = { since, entry: null, before };
    else if (checksum !== null && !(draft && live.has(checksum))) live.set(checksum, draft ? undefined : { since, entry, before });
  }
  return now === null ? absent : live.get(now);
}

/** The items of a document at one time, as entries, and whether `os push` brought that version in. */
export interface LiveItems {
  entries: HistoryEntry[];
  pushed: boolean;
}

/**
 * The live versions of a document that is stored as the items `keys`, newest
 * first and without the one that is live now, `served`. `entries` are newest
 * first.
 */
export function liveVersions(entries: readonly HistoryEntry[], keys: Iterable<string>, served: StoredItems): { pushed: boolean; older: LiveItems[] } {
  let now = [...keys].map((key) => {
    const item = served.get(key);
    return item?.version === null ? undefined : lastStep(entries.filter((entry) => `${entry.type}/${entry.name}` === key), item?.version ?? null);
  });
  const versions: LiveItems[] = [];
  while (versions.length < VERSIONS && now.length > 0 && now.every((step) => step !== undefined)) {
    const newest = now.reduce((a, step) => (step.since > a.since ? step : a));
    versions.push({ entries: now.flatMap(({ entry }) => entry ?? []), pushed: newest.entry?.note === PUSH_NOTE });
    if (newest === NEVER_THERE) break;
    now = now.map((step) => (step === newest ? step.before : step));
  }
  return { pushed: versions[0]?.pushed ?? false, older: versions.slice(1) };
}

/** A version of a document that was live on a server, with the items it was stored as. */
export interface LiveDocument {
  items: StoredItems;
  /** Whether `os push` brought that version in. */
  pushed: boolean;
}

/**
 * The live versions of some documents, newest first, from the one in `served`
 * on. A document is given as the keys of the items that any version of it is
 * stored as. Undefined where the server does not show its history to this key.
 */
export async function liveDocuments(server: Pick<SyncServer, 'historyOf' | 'bodiesOf'>, id: string, documents: ReadonlyArray<ReadonlySet<string>>, served: StoredItems): Promise<LiveDocument[][] | undefined> {
  const names = documents.flatMap((keys) => [...keys].map((key) => key.slice(key.indexOf('/') + 1)));
  const entries = await server.historyOf(id, [...new Set(names)]);
  if (!entries) return undefined;
  const lines = documents.map((keys) => liveVersions(entries, keys, served));
  const bodies = await server.bodiesOf([...new Set(lines.flatMap(({ older }) => older.flatMap((version) => version.entries.map((entry) => entry.id))))]);
  return lines.map(({ pushed, older }, i) => [
    { items: new Map([...served].filter(([key]) => documents[i]!.has(key))), pushed },
    ...older.flatMap((version) => {
      const items = version.entries.flatMap(({ id: entry, type, name, checksum }): StoredItem[] => {
        const body = bodies.get(entry);
        return body ? [{ type: type as StoredItem['type'], name, body, version: checksum }] : [];
      });
      return items.length < version.entries.length ? [] : [{ items: new Map(items.map((item) => [itemKey(item), item])), pushed: version.pushed }];
    }),
  ]);
}
