// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D7] Which versions of a document were live on a server, from the entries of its history. */
// `documents.ts` reaches sources that import these dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/spec';
import '@objectstack/spec/automation';
import { describe, expect, it } from 'vitest';
import type { StoredItems } from './documents.js';
import { liveDocuments, liveVersions, type HistoryEntry } from './live-versions.js';

/** An entry as the server writes it: what was done, the checksum, the one it replaced, and for a push its note. */
type Row = [operation: 'create' | 'update' | 'publish' | 'delete', checksum: string | null, replaced: string | null, note?: string];

/** Entries, oldest first, of the items `names`, or of one. */
const entriesOf = (rows: Row[], names: string[] = rows.map(() => 'ticket'), type = 'object'): HistoryEntry[] =>
  rows.map(([operation, checksum, replaced, note = null], i) => ({ id: `e${i}`, seq: i, type, name: names[i]!, operation, checksum, replaced, note })).reverse();
const served = (...items: Array<[key: string, version: string | null]>): StoredItems =>
  new Map(items.map(([key, version]) => [key, { type: key.split('/')[0] as 'object', name: key.split('/')[1]!, body: {}, version }]));

/** The live versions of one object, newest first: its checksum, or `-` where it was not there, and `*` where a push brought it in. */
function lineOf(rows: Row[], now: string | null): string[] {
  const { pushed, older } = liveVersions(entriesOf(rows), ['object/ticket'], now === null ? served() : served(['object/ticket', now]));
  return [`${now ?? '-'}${pushed ? '*' : ''}`, ...older.map((version) => `${version.entries[0]?.checksum ?? '-'}${version.pushed ? '*' : ''}`)];
}

const PUSH = 'os push';

describe('the versions of an item', () => {
  it('saved in Studio, and sent by a push, which saves a draft first', () => {
    expect(lineOf([['create', 'A', null], ['publish', 'A', null, PUSH], ['update', 'B', 'A'], ['update', 'C', null], ['publish', 'C', 'B', PUSH]], 'C')).toEqual(['C*', 'B', 'A*', '-']);
  });

  it('a draft was never live: not one that was given up, nor one saved over and over', () => {
    const given: Row[] = [['create', 'A', null], ['update', 'D1', null], ['update', 'D2', 'D1'], ['update', 'B', 'A']];
    expect(lineOf(given, 'B')).toEqual(['B', 'A', '-']);
    // The draft went back to what is live. It is not the save that brought that in.
    expect(lineOf([['create', 'A', null], ['publish', 'A', null, PUSH], ['update', 'D', null], ['update', 'A', 'D']], 'A')).toEqual(['A*', '-']);
  });

  it('a version that came back is there twice', () => {
    expect(lineOf([['create', 'A', null], ['update', 'B', 'A'], ['update', 'A', 'B'], ['update', 'B', 'A']], 'B')).toEqual(['B', 'A', 'B', 'A', '-']);
  });

  it('deleted, and made again: who deleted it is not known, so it is nobody\'s push', () => {
    const rows: Row[] = [['create', 'A', null, PUSH], ['delete', null, 'A'], ['create', 'B', null], ['delete', null, 'B']];
    expect(lineOf(rows, null)).toEqual(['-', 'B', '-', 'A*', '-']);
    expect(lineOf(rows.slice(0, 3), 'B')).toEqual(['B', '-', 'A*', '-']);
  });

  it('as far back as the entries reach', () => {
    expect(lineOf([['update', 'B', 'A'], ['update', 'C', 'B']], 'C')).toEqual(['C', 'B']);
    expect(lineOf([['update', 'B', 'A']], 'X')).toEqual(['X']);
    expect(lineOf([], 'A')).toEqual(['A']);
  });

  it('none but the present one while its version is not known', () => {
    expect(liveVersions(entriesOf([['create', 'A', null]]), ['object/ticket'], served(['object/ticket', null]))).toEqual({ pushed: false, older: [] });
  });
});

describe('the versions of a document that is several items', () => {
  const rows: Row[] = [['create', 'A1', null], ['create', 'B1', null], ['update', 'A2', 'A1'], ['publish', 'B2', 'B1', PUSH], ['delete', null, 'A2']];
  const names = ['ticket.all', 'ticket.mine', 'ticket.all', 'ticket.mine', 'ticket.all'];
  const views = entriesOf(rows, names, 'view');
  const keys = new Set(['view/ticket.all', 'view/ticket.mine']);
  const now = served(['view/ticket.mine', 'B2']);

  it('change with each of them, one after the other', () => {
    const { pushed, older } = liveVersions(views, keys, now);
    expect([pushed, ...older.map((version) => [version.entries.map(({ checksum }) => checksum).sort().join(' '), version.pushed])]).toEqual([
      false, ['A2 B2', true], ['A2 B1', false], ['A1 B1', false], ['A1', false], ['', false],
    ]);
  });

  it('come with the bodies the history holds, and without a version that lacks one', async () => {
    const bodies = new Map(views.filter(({ checksum }) => checksum && checksum !== 'A1').map(({ id, checksum }) => [id, { label: checksum }]));
    const asked: string[][] = [];
    const server = { historyOf: async (_id: string, of: readonly string[]) => (asked.push([...of]), views), bodiesOf: async () => bodies };
    const [line] = (await liveDocuments(server, 'com.acme.help', [keys], now))!;
    expect(asked).toEqual([['ticket.all', 'ticket.mine']]);
    expect(line!.map(({ items, pushed }) => [[...items.values()].map(({ name, body, version }) => `${name} ${String(body.label ?? 'now')} ${version}`).sort(), pushed])).toEqual([
      [['ticket.mine now B2'], false],
      [['ticket.all A2 A2', 'ticket.mine B2 B2'], true],
      [['ticket.all A2 A2', 'ticket.mine B1 B1'], false],
      [[], false],
    ]);
  });

  it('are not known where the server does not show its history', async () => {
    const server = { historyOf: async () => undefined, bodiesOf: async () => new Map() };
    expect(await liveDocuments(server, 'com.acme.help', [keys], now)).toBeUndefined();
  });
});
