// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D7] The version that the files and the server last had in common. */
// `documents.ts` reaches sources that import these dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/spec';
import '@objectstack/spec/automation';
import { describe, expect, it } from 'vitest';
import { commonVersion, movedWithCommits, sameVersion, type Lines, type Recorded } from './common-version.js';

/**
 * A line of versions, newest first, a letter for each: what the document says,
 * or `-` where it is not there. On the server a small letter is a version that
 * somebody saved in Studio, and a capital one that `os push` sent.
 */
const said = (letter: string) => (letter === '-' ? undefined : { name: 'ticket', label: letter.toUpperCase() });
const lines = (files: string, server: string, here = files[0] ?? '-'): Lines => ({
  here: said(here),
  files: [...files].map(said),
  server: [...server].map((letter) => ({ value: said(letter), pushed: letter === letter.toUpperCase() })),
});

describe('with no record of a sync', () => {
  it.each([
    ['changed on the server', 'A', 'bA', 'A'],
    ['changed twice on the server', 'A', 'cbA', 'A'],
    ['changed in the files', 'BA', 'A', 'A'],
    ['changed on both sides', 'CA', 'bA', 'A'],
    ['synced, then changed on the server', 'BA', 'cBA', 'B'],
    ['put back on the server', 'BA', 'abA', 'B'],
    ['put back on the server more than once', 'A', 'bababA', 'A'],
    ['put back in the files', 'ABA', 'BA', 'B'],
    ['a pull that nobody committed, then changed in the files', 'CA', 'CbA', 'C'],
    ['new in the files', 'P', '-', '-'],
    ['new on the server', '-', 'p', '-'],
    ['deleted on the server', 'P-', '-P', 'P'],
    ['deleted on the server, which has the entry of its making', 'P', '-P-', 'P'],
    ['deleted on the server and changed here', 'QP-', '-P-', 'P'],
    ['deleted on the server and changed here, before the first commit', 'Q-', '-P-', 'P'],
    ['deleted in the files', '-P', 'P', 'P'],
    ['deleted in the files and changed on the server', '-P', 'qP', 'P'],
    ['deleted in the files and changed on the server, before the first commit', '-P-', 'q-', 'P'],
    ['deleted on both sides once, and made again in the files', 'P-P-', '-P-', '-'],
  ])('%s: %s in git and %s on the server have %s in common', (_what, files, server, base) => {
    expect(commonVersion(lines(files, server))).toEqual(said(base));
  });

  it.each([
    ['to what the server had once', 'B', 'A', 'AbA', 'A'],
    ['to what the server had once, and has changed since', 'B', 'A', 'cbA', 'A'],
    ['deleted, and the server had been without it', '-', 'A', 'A-bA', 'A'],
    ['no commit has the file, so that what it says now is all there is', 'B', '', 'cBA', 'B'],
  ])('what is not committed was changed here: %s', (_what, here, files, server, base) => {
    expect(commonVersion(lines(files, server, here))).toEqual(said(base));
  });

  it.each([
    ['pushed again as it was: the files had it all along', '-A', 'A-A', 'A'],
    ['pushed again after a change that went with it', '-A', 'A-bA', 'A'],
    ['pushed with something else in it: another one', '-A', 'B-A', '-'],
    ['made again in Studio', '-A', 'a-A', '-'],
  ])('deleted on the server once, and %s', (_what, files, server, base) => {
    expect(commonVersion(lines(files, server))).toEqual(said(base));
  });

  it.each([
    ['no version is the same', 'A', 'B'],
    ['each side had what the other has now, and which came first is not known', 'AB', 'ba'],
  ])('%s: what differs is in no common version', (_what, files, server) => {
    expect(commonVersion(lines(files, server))).toEqual({ name: 'ticket' });
  });

  it('settles value by value what the documents as a whole do not', () => {
    const files = [{ label: 'Case', icon: 'inbox' }, { label: 'Ticket', icon: 'inbox' }];
    const server = [{ label: 'Ticket', icon: 'bug', plural: 'Tickets' }, { label: 'Ticket', icon: 'star' }];
    const base = commonVersion({ here: files[0], files, server: server.map((value) => ({ value, pushed: false })) });
    expect(base).toEqual({ label: 'Ticket' });
  });

  it.each([
    ['not committed', [{ label: 'Ticket' }]],
    ['committed', [{ label: 'Case', required: true }, { label: 'Ticket' }]],
  ])('a switch that somebody turned on and off again before the last common version is new where it is turned on here: %s', (_what, files) => {
    const server = [{ label: 'Issue' }, { label: 'Ticket' }, { label: 'Ticket', required: true }, { label: 'Ticket' }];
    const base = commonVersion({ here: { label: 'Case', required: true }, files, server: server.map((value) => ({ value, pushed: false })) });
    expect(base).toEqual({ label: 'Ticket' });
  });

  describe('the order of fields and list views is a value of its own', () => {
    const object = (...fields: string[]) => ({ label: 'Ticket', fields: Object.fromEntries(fields.map((field) => [field, { type: 'text' }])) });
    const orderOf = (files: object[], server: object[]): string[] => Object.keys((commonVersion({ here: files[0] as never, files: files as never, server: server.map((value) => ({ value: value as never, pushed: false })) }) as ReturnType<typeof object>).fields);

    it('moved on the server, and a field added in the files: the order they had', () => {
      expect(orderOf([object('a', 'b', 'c', 'd'), object('a', 'b', 'c')], [object('c', 'a', 'b'), object('a', 'b', 'c')])).toEqual(['a', 'b', 'c']);
    });

    it('moved in the files, and a field added on the server', () => {
      expect(orderOf([object('c', 'a', 'b'), object('a', 'b', 'c')], [object('a', 'b', 'c', 'd'), object('a', 'b', 'c')])).toEqual(['a', 'b', 'c']);
    });

    it('not known: that of the files, so that the one of the server counts as newer', () => {
      expect(orderOf([object('a', 'b')], [object('b', 'a')])).toEqual(['a', 'b']);
    });

    it('two versions that differ in it are not the same', () => {
      expect(sameVersion(object('a', 'b'), object('b', 'a'))).toBe(false);
      expect(sameVersion({ b: 1, a: 2 }, { a: 2, b: 1 })).toBe(true);
    });
  });
});

describe('beside a record', () => {
  const base = (files: string, server: string, record: string, here: string, bringBack = false) =>
    commonVersion(lines(files, server, here), { record: said(record), bringBack } satisfies Recorded);

  it.each([
    ['a commit that another machine synced', 'BA', 'BA', 'A', 'B', 'B'],
    ['a commit that another machine synced, and a change on the server after it', 'BA', 'cBA', 'A', 'B', 'B'],
    ['a commit that goes on from what another machine synced', 'DBA', 'BA', 'A', 'D', 'B'],
    ['an edit on top of such a commit', 'BA', 'BA', 'A', 'D', 'B'],
    ['a change that was committed and not synced', 'BA', 'A', 'A', 'B', 'A'],
    ['a change on both sides', 'DA', 'bA', 'A', 'D', 'A'],
    ['a change here, and one that the server took back', 'DA', 'abA', 'B', 'D', 'B'],
    ['a pull that nobody committed, then a change', 'DA', 'bA', 'B', 'D', 'B'],
    ['an undo here of what was pushed from here', 'A', 'BA', 'B', 'A', 'B'],
  ])('%s', (_what, files, server, record, here, expected) => {
    for (const bringBack of [false, true]) expect(base(files, server, record, here, bringBack)).toEqual(said(expected));
  });

  it.each([
    ['changed on the server', 'A', 'bA', 'b', 'A'],
    ['changed on the server, then pushed on top of', 'A', 'CbA', 'C', 'A'],
    ['new on the server', '-', 'p-', 'p', '-'],
  ])('files that git took back behind what was %s: the record, or to bring it back the version they are at', (_what, files, server, record, here) => {
    expect(base(files, server, record, here)).toEqual(said(record));
    expect(base(files, server, record, here, true)).toEqual(said(here));
  });

  it('only where a commit may say more than the record', () => {
    const [a, b, c] = ['A', 'B', 'C'].map(said);
    expect(movedWithCommits(a, a, b)).toBe(false);
    // Edited here, and the newest commit is what was synced.
    expect(movedWithCommits(b, a, a)).toBe(false);
    expect(movedWithCommits(b, a, b)).toBe(true);
    expect(movedWithCommits(c, a, b)).toBe(true);
    expect(movedWithCommits(undefined, a, undefined)).toBe(true);
    // Each in another place.
    expect(movedWithCommits({ label: 'B', icon: 'bug' }, { label: 'A', icon: 'bug' }, { label: 'A', icon: 'star' })).toBe(false);
  });
});

describe('two people on one repository and one server, at random', () => {
  /** A generator with a seed, so that a run can be repeated. */
  function seeded(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
  }
  const outcome = (base: unknown, here: unknown, there: unknown): string => (here === there ? 'same' : base === here ? 'pull' : base === there ? 'push' : 'conflict');
  const wrap = (v: string) => ({ name: 'ticket', label: v });

  /**
   * Edits, commits, syncs and `git pull`s, each with a new value, so that no two
   * sides say the same by chance. `base` is what a person who saw it all would
   * sync from. Resolves how often the two answers were the same.
   */
  function play(next: () => number, tell: (found: string, truth: string, log: string) => void): void {
    let values = 0;
    const fresh = (): string => `v${++values}`;
    const git = ['v0'];
    const server = [{ v: 'v0', pushed: true }];
    const people = [0, 1].map(() => ({ here: 'v0', record: 'v0', base: 'v0' }));
    let [who, committed, log] = [0, 'v0', ''];
    const commit = (): void => {
      if (git[0] !== people[who]!.here) git.unshift(people[who]!.here);
      committed = people[who]!.base;
    };
    const look = (): void => {
      const { here, record, base } = people[who]!;
      const there = server[0]!.v;
      const live = server.map(({ v, pushed }) => ({ value: wrap(v), pushed }));
      const alone = commonVersion({ here: wrap(here), files: git.map(wrap), server: live })?.label;
      const at = Math.max(0, git.indexOf(here));
      const beside = movedWithCommits(wrap(here), wrap(record), wrap(git[0]!))
        ? commonVersion({ here: wrap(here), files: git.slice(at).map(wrap), server: live }, { record: wrap(record), bringBack: true })?.label
        : record;
      for (const found of [alone, beside]) tell(outcome(found, here, there), outcome(base, here, there), log);
    };
    for (let steps = 1 + Math.floor(next() * 9); steps > 0; steps--) {
      const [person, what] = [people[who]!, next()];
      if (what < 0.25) server.unshift({ v: fresh(), pushed: false });
      else if (what < 0.5) person.here = fresh();
      else if (what < 0.62) commit();
      else if (what < 0.75) {
        commit();
        who = 1 - who;
        Object.assign(people[who]!, { here: git[0], base: committed });
      } else {
        look();
        const synced = { pull: server[0]!.v, push: person.here, same: person.here, conflict: fresh() }[outcome(person.base, person.here, server[0]!.v)]!;
        if (server[0]!.v !== synced) server.unshift({ v: synced, pushed: true });
        Object.assign(person, { here: synced, record: synced, base: synced });
        if (next() < 0.5) commit();
      }
      log += ` ${what.toFixed(2)}`;
    }
    look();
  }

  it('never takes one side for unchanged that changed: at worst it asks', () => {
    const next = seeded(45433);
    const count = { same: 0, asks: 0 };
    for (let run = 0; run < 4000; run++) {
      play(next, (found, truth, log) => {
        if (found === truth) count.same++;
        else {
          expect(found, `${truth} after${log}`).toBe('conflict');
          count.asks++;
        }
      });
    }
    // It asks where a version that nobody committed is the only one in common.
    expect(count.asks / count.same).toBeLessThan(0.02);
  });
});
