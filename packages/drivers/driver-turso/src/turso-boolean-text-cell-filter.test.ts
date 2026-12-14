// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A boolean filter answers a cell by the boolean it reads as, whatever text
 * spelling the cell was stored in, on both faces of `TursoDriver`.
 *
 * Writes have stored a declared `Field.boolean` / `Field.toggle` as 1 / 0 for
 * every accepted spelling since the write door canonicalised them, and the
 * local face's boot convergence (`backfillCanonicalBooleans`) rewrites cells an
 * older writer stored as text. A cell can still hold that text when the boot
 * converged nothing: the remote face has no convergence of its own, and a boot
 * that skips schema sync runs none on either face. The row read presents such a
 * cell as its boolean, so every boolean filter must select it as that boolean
 * too. Correctness never depends on a convergence having run (the ADR-0053 D-B3
 * rule, read for this column kind).
 *
 * Every scenario seeds two groups of rows through a separate raw client before
 * the driver under test boots: one group holds each boolean as text
 * (`'true'`, `'false'`, `'1.0'`, `'0.0'`), the other holds the same booleans in
 * their canonical form. Each filter must answer both groups alike, and `count`
 * must agree with `find`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { lowerFilterCondition } from '@objectstack/spec/data';
import { TursoDriver } from './turso-driver.js';

const OBJECT = {
  name: 'bool_text_cell',
  fields: { grp: { type: 'string' }, key: { type: 'string' }, flag: { type: 'boolean' }, live: { type: 'toggle' } },
};
const OPTS = { bypassTenantAudit: true } as const;

/**
 * One row per boolean in each group: `[key, text spelling, canonical cell]`.
 * The canonical cell is bound as a bigint, which the client binds as an
 * INTEGER (a JS number binds as a REAL, which a TEXT column keeps as `'1.0'`).
 */
const ROWS: ReadonlyArray<readonly [string, string | null, bigint | null]> = [
  ['t_word', 'true', 1n],
  ['f_word', 'false', 0n],
  ['t_real', '1.0', 1n],
  ['f_real', '0.0', 0n],
  ['nil', null, null],
];

const FILTERS: ReadonlyArray<readonly [string, (f: string) => Record<string, unknown>]> = [
  ['= true', (f) => ({ [f]: true })],
  ['= false', (f) => ({ [f]: false })],
  ['$ne: true', (f) => ({ [f]: { $ne: true } })],
  ['$ne: false', (f) => ({ [f]: { $ne: false } })],
  ['$in: [true]', (f) => ({ [f]: { $in: [true] } })],
  ['$in: [false]', (f) => ({ [f]: { $in: [false] } })],
  ['$nin: [true]', (f) => ({ [f]: { $nin: [true] } })],
  ['$nin: [false]', (f) => ({ [f]: { $nin: [false] } })],
  ['$not of = true', (f) => ({ $not: { [f]: true } })],
  ['$not of = false', (f) => ({ $not: { [f]: false } })],
  ['$not of $in: [true]', (f) => ({ $not: { [f]: { $in: [true] } } })],
];

type Scenario = {
  face: 'local' | 'remote';
  /** How the driver under test boots against the already-seeded table. */
  boot: 'schema sync' | 'skipped schema sync';
};

const SCENARIOS: readonly Scenario[] = [
  { face: 'remote', boot: 'schema sync' },
  { face: 'remote', boot: 'skipped schema sync' },
  { face: 'local', boot: 'skipped schema sync' },
];

function openDriver(face: Scenario['face'], file: string): TursoDriver {
  return face === 'local'
    ? new TursoDriver({ url: `file:${file}` })
    : new TursoDriver({ url: 'libsql://bool-text-cell.turso.io', client: createClient({ url: `file:${file}` }) });
}

for (const scenario of SCENARIOS) {
  describe(`TursoDriver ${scenario.face.toUpperCase()}, booted with ${scenario.boot} — a boolean filter answers a text-spelled cell as the boolean it reads as`, () => {
    let dir: string;
    let driver: TursoDriver;
    let raw: Client;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), `bool-text-cell-${scenario.face}-`));
      const file = join(dir, 'db.sqlite');

      // The table as an earlier boot created it.
      const creator = openDriver(scenario.face, file);
      if (scenario.face === 'local') await creator.initObjects([OBJECT]);
      else {
        await creator.connect();
        await creator.syncSchema(OBJECT.name, OBJECT);
      }
      await creator.disconnect();

      // Rows stored before this boot, through a client that is not the driver.
      raw = createClient({ url: `file:${file}` });
      for (const [key, text, canonical] of ROWS) {
        await raw.execute({
          sql: `insert into ${OBJECT.name} (id, grp, key, flag, live) values (?, 'text', ?, ?, ?)`,
          args: [`text_${key}`, key, text, text],
        });
        await raw.execute({
          sql: `insert into ${OBJECT.name} (id, grp, key, flag, live) values (?, 'canon', ?, ?, ?)`,
          args: [`canon_${key}`, key, canonical, canonical],
        });
      }
      // The seed really holds text where it should: the remote `toggle` column
      // (TEXT affinity) keeps all four spellings, the boolean column keeps the words.
      const kept = await raw.execute(
        `select count(*) as n from ${OBJECT.name} where grp = 'text' and (typeof(flag) = 'text' or typeof(live) = 'text')`,
      );
      expect(Number((kept.rows[0] as any).n)).toBeGreaterThanOrEqual(2);

      driver = openDriver(scenario.face, file);
      if (scenario.boot === 'skipped schema sync') {
        if (scenario.face === 'remote') await driver.connect();
        driver.registerObjectMetadata([OBJECT]);
      } else {
        await driver.connect();
        await driver.syncSchema(OBJECT.name, OBJECT);
      }
      expect(driver.transportMode).toBe(scenario.face);
    });

    afterAll(async () => {
      raw.close();
      await driver.disconnect();
      rmSync(dir, { recursive: true, force: true });
    });

    const keysOf = async (grp: string, where: Record<string, unknown>) => {
      const lowered = lowerFilterCondition({ grp, ...where }, { isDatetimeColumn: () => false });
      const rows = (await driver.find(OBJECT.name, { where: lowered } as DriverQuery, OPTS)) as Array<{ key: string }>;
      const counted = await driver.count(OBJECT.name, { where: lowered } as DriverQuery, OPTS);
      return { keys: rows.map((r) => r.key).sort(), counted };
    };

    for (const field of ['flag', 'live'] as const) {
      it(`${field}: every boolean filter selects a text-spelled cell exactly as it selects the canonical cell of the same boolean`, async () => {
        const got: Record<string, unknown> = {};
        const want: Record<string, unknown> = {};
        for (const [name, build] of FILTERS) {
          const text = await keysOf('text', build(field));
          const canon = await keysOf('canon', build(field));
          got[name] = { find: text.keys, count: text.counted };
          want[name] = { find: canon.keys, count: canon.keys.length };
        }
        expect(got).toEqual(want);
      });
    }
  });
}

describe('TursoDriver — a boolean column is filtered on its bare column only once a boot proves it holds no text spelling', () => {
  const cases: ReadonlyArray<{ face: Scenario['face']; boot: Scenario['boot']; legacy: boolean; bare: boolean }> = [
    { face: 'remote', boot: 'schema sync', legacy: false, bare: true },
    { face: 'remote', boot: 'schema sync', legacy: true, bare: false },
    { face: 'remote', boot: 'skipped schema sync', legacy: false, bare: false },
    { face: 'local', boot: 'schema sync', legacy: true, bare: true },
    { face: 'local', boot: 'skipped schema sync', legacy: false, bare: false },
  ];
  for (const c of cases) {
    it(`${c.face}, ${c.boot}, ${c.legacy ? 'a text-spelled cell stored' : 'canonical cells only'}: ${c.bare ? 'bare column' : 'per-cell boolean read'}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), `bool-text-mark-${c.face}-`));
      const file = join(dir, 'db.sqlite');
      try {
        const creator = openDriver(c.face, file);
        if (c.face === 'local') await creator.initObjects([OBJECT]);
        else {
          await creator.connect();
          await creator.syncSchema(OBJECT.name, OBJECT);
        }
        await creator.disconnect();
        const raw = createClient({ url: `file:${file}` });
        await raw.execute({
          sql: `insert into ${OBJECT.name} (id, grp, key, flag, live) values ('r', 'g', 'k', ?, ?)`,
          args: c.legacy ? ['true', 'false'] : [1n, 0n],
        });
        raw.close();

        const driver = openDriver(c.face, file);
        if (c.face === 'remote') await driver.connect();
        if (c.boot === 'skipped schema sync') driver.registerObjectMetadata([OBJECT]);
        else if (c.face === 'local') await driver.initObjects([OBJECT]);
        else await driver.syncSchema(OBJECT.name, OBJECT);
        const read = (['flag', 'live'] as const).map((f) => driver.temporalFilterColumnSql(OBJECT.name, f, `"${f}"`));
        await driver.disconnect();
        expect(read.map((sql, i) => sql === `"${['flag', 'live'][i]}"`)).toEqual([c.bare, c.bare]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
