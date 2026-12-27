// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46223] The stored-reference backfill walks its tables side by side, and one table
 * that cannot be read costs its own pass alone.
 */
import { describe, expect, it } from 'vitest';
import { backfillStoredReferencePackagesAtBoot, STORED_AUTOMATION_REFERENCES } from './stored-reference-package-backfill.js';

/** The verdict on reads sent one after another: the one waiting never sees the rest. */
const apart = () => new Promise<never>((_resolve, reject) => {
  setTimeout(() => reject(new Error('the reads were not sent together')), 1_000);
});

describe('[#46223] the stored-reference backfill', () => {
  it('asks every table at once and reports in the listed order, the failed one left out', async () => {
    const objects = STORED_AUTOMATION_REFERENCES.map((reference) => reference.object);
    const asked: string[] = [];
    let open: () => void = () => {};
    const met = new Promise<void>((resolve) => { open = resolve; });
    const engine = {
      async find(object: string) {
        asked.push(object);
        if (asked.length === objects.length) open();
        await Promise.race([met, apart()]);
        if (object === objects[0]) throw new Error('disk I/O error');
        return [];
      },
      async update() { return {}; },
    };
    const warned: string[] = [];
    const reports = await backfillStoredReferencePackagesAtBoot(
      engine, () => true, () => ({ kind: 'unheld' }), { info: () => {}, warn: (message) => { warned.push(message); } },
    );
    expect([...asked].sort()).toEqual([...objects].sort());
    expect(reports.map((report) => report.object)).toEqual(objects.slice(1));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain(objects[0]);
  });
});
