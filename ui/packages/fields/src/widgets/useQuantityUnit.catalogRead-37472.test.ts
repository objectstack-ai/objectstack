/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37472 — the unit-catalog read (`readUnitCatalog`):
 *   - a failure that is not a refusal is read again by the next face that
 *     asks; a refusal (`403`) is kept for the session;
 *   - a table past one page is read whole, page after page, never cut short
 *     in silence.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ORGANIZATION_UNIT_OBJECT,
  STANDARD_UNIT_SETTING_OBJECT,
  UNIT_READ_TOP,
  readUnitCatalog,
} from './useQuantityUnit';

type Params = Record<string, unknown>;

const unitRows = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ code: `u_${from + i}`, label: `Unit ${from + i}`, decimal_places: 2 }));

afterEach(() => vi.restoreAllMocks());

describe('readUnitCatalog keeps a refusal and reads a failure again (objectstack#37472)', () => {
  it('a failed read is not kept: the next read asks again and gets the rows', async () => {
    let fail = true;
    const source = {
      find: vi.fn(async (object: string) => {
        if (fail) throw Object.assign(new Error('network down'), { status: 503 });
        return object === ORGANIZATION_UNIT_OBJECT ? unitRows(0, 1) : [];
      }),
    };
    expect(await readUnitCatalog(source)).toEqual({});
    fail = false;
    const again = await readUnitCatalog(source);
    expect(again.organizationUnits).toEqual(unitRows(0, 1));
    expect(again.standardUnitSettings).toEqual([]);
    expect(source.find).toHaveBeenCalledTimes(4);
    // Read, it is kept: no third read.
    await readUnitCatalog(source);
    expect(source.find).toHaveBeenCalledTimes(4);
  });

  it('a refusal is kept for the session, and the other table is still read', async () => {
    const source = {
      find: vi.fn(async (object: string) => {
        if (object === ORGANIZATION_UNIT_OBJECT) throw Object.assign(new Error('forbidden'), { status: 403 });
        return [{ code: 'KGM', decimal_places: 3 }];
      }),
    };
    const first = await readUnitCatalog(source);
    expect(first).toEqual({ standardUnitSettings: [{ code: 'KGM', decimal_places: 3 }] });
    expect(await readUnitCatalog(source)).toBe(first);
    expect(source.find).toHaveBeenCalledTimes(2);
  });
});

describe('readUnitCatalog reads a table past one page whole (objectstack#37472)', () => {
  it('a full page is followed by the next, with $skip, until a short page', async () => {
    const total = UNIT_READ_TOP + 3;
    const calls: Params[] = [];
    const source = {
      find: vi.fn(async (object: string, params: Params = {}) => {
        if (object === STANDARD_UNIT_SETTING_OBJECT) return [];
        calls.push(params);
        const skip = Number(params.$skip ?? 0);
        return unitRows(skip, Math.max(0, Math.min(UNIT_READ_TOP, total - skip)));
      }),
    };
    const catalog = await readUnitCatalog(source);
    expect(catalog.organizationUnits).toHaveLength(total);
    expect(calls.map((p) => [p.$top, p.$skip, p.$count])).toEqual([
      [UNIT_READ_TOP, undefined, false],
      [UNIT_READ_TOP, UNIT_READ_TOP, false],
    ]);
  });

  it('CONTROL: a table that fits one page is read once', async () => {
    const source = { find: vi.fn(async () => unitRows(0, 5)) };
    const catalog = await readUnitCatalog(source);
    expect(catalog.organizationUnits).toHaveLength(5);
    expect(source.find).toHaveBeenCalledTimes(2);
  });
});
