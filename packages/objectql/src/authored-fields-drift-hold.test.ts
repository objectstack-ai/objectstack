// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46638] When the wait over the boot's two schema syncs ends, and for whom.
 * What a start then prints is pinned over a real database in the runtime
 * package (`studio-field-drift-advice-46638.integration.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { AuthoredFieldsDriftHold } from './authored-fields-drift-hold.js';

const KEY = Symbol.for('objectstack.driverSql.authoredFieldsHold');

function driver() {
  const driftWarned = new Set<string>();
  const said: string[] = [];
  return {
    driftWarned,
    said,
    /** What the driver does with a finding while it is marked. */
    sync(table: string) {
      const held = (driftWarned as any)[KEY];
      if (!held) { said.push(`${table}: drop`); return; }
      held.set(table, { report: async () => { said.push(`${table}: drop`); }, keep: (why: string) => { said.push(`${table}: keep, ${why}`); } });
    },
    marked: () => KEY in driftWarned,
  };
}

describe('AuthoredFieldsDriftHold (#46638)', () => {
  it('reports at settle, and a later sync reports at once', async () => {
    const d = driver();
    const hold = new AuthoredFieldsDriftHold([d]);
    d.sync('a');
    expect(d.said).toEqual([]);
    await hold.settle('read');
    d.sync('b');
    expect(d.said).toEqual(['a: drop', 'b: drop']);
  });

  it.each(['failed', 'not-asked'] as const)('keeps everything when the saved changes are %s', async (saved) => {
    const d = driver();
    const hold = new AuthoredFieldsDriftHold([d]);
    d.sync('a');
    await hold.settle(saved);
    expect(d.said).toEqual([expect.stringMatching(/^a: keep, /)]);
  });

  it('keeps a table whose second sync failed, and not one that failed in the first pass only', async () => {
    const d = driver();
    const hold = new AuthoredFieldsDriftHold([d]);
    hold.syncFailed('a');
    hold.secondPass();
    d.sync('a');
    d.sync('b');
    hold.syncFailed('b');
    await hold.settle('read');
    expect(d.said).toEqual(['a: drop', expect.stringMatching(/^b: keep, /)]);
  });

  it('keeps a table with a saved field that no longer takes effect, and only that table (#47834)', async () => {
    const d = driver();
    const hold = new AuthoredFieldsDriftHold([d]);
    d.sync('a');
    d.sync('b');
    await hold.settle('read', new Set(['a']));
    expect(d.said).toEqual([expect.stringMatching(/^a: keep, an earlier release saved fields/), 'b: drop']);
  });

  it('a boot that stops first takes its marks off and says nothing', async () => {
    const d = driver();
    const hold = new AuthoredFieldsDriftHold([d]);
    d.sync('a');
    hold.release();
    expect(d.marked()).toBe(false);
    expect(d.said).toEqual([]);
  });

  it('touches only its own drivers: another boot, a marked driver and one with no such report', async () => {
    const mine = driver();
    const theirs = driver();
    const first = new AuthoredFieldsDriftHold([theirs]);
    const second = new AuthoredFieldsDriftHold([mine, theirs, {}, undefined]);
    await second.settle('read');
    expect([mine.marked(), theirs.marked()]).toEqual([false, true]);
    first.release();
    expect(theirs.marked()).toBe(false);
  });
});
