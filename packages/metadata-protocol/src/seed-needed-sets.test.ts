// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#48059] The datasets a load without the sample data loads. */

import { describe, expect, it } from 'vitest';
import { isNeededSeed, neededSeeds } from './seed-needed-sets.js';

type Dataset = { object: string; sample?: false; records: unknown[]; dependsOn?: string[] };
const needed = (object: string, dependsOn?: string[]): Dataset => ({ object, sample: false, records: [], ...(dependsOn ? { dependsOn } : {}) });
const sample = (object: string): Dataset => ({ object, records: [] });

describe('seed datasets that are no sample data', () => {
  it('only `sample: false` says so', () => {
    expect([{ sample: false }, {}, { sample: true }, { sample: 'false' }, null, undefined].map(isNeededSeed)).toEqual([true, false, false, false, false, false]);
  });

  it('takes the needed ones in their order, the very objects', () => {
    const [plan, settings] = [needed('plan'), needed('settings')];
    const taken = neededSeeds([plan, sample('product'), settings]);
    expect(taken).toHaveLength(2);
    expect(taken[0]).toBe(plan);
    expect(taken[1]).toBe(settings);
  });

  it('drops a `dependsOn` name that only the sample data seeds, and keeps every other for the loader to judge', () => {
    const settings = needed('settings', ['product', 'plan', 'misspelled']);
    expect(neededSeeds([settings, sample('product'), needed('plan'), sample('plan')])[0].dependsOn).toEqual(['plan', 'misspelled']);
    expect(settings.dependsOn).toEqual(['product', 'plan', 'misspelled']);
  });
});
