// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { SEED_NEEDED_ROW_NAMES_SAMPLE, validateSeedNeededLinks } from './validate-seed-needed-links.js';

const OBJECTS = [
  { name: 'nl_rate', fields: { name: { type: 'text' }, code: { type: 'text' } } },
  {
    name: 'nl_settings',
    fields: {
      name: { type: 'text' },
      rate: { type: 'lookup', reference: 'nl_rate' },
      rates: { type: 'lookup', reference: 'nl_rate', multiple: true },
      base: { type: 'master_detail', reference: 'nl_rate' },
    },
  },
];
const rates = (extra: object = {}) => ({ object: 'nl_rate', records: [{ name: 'VAT', code: 'v' }], ...extra });
const settings = (record: object, extra: object = { sample: false }) => ({ object: 'nl_settings', records: [{ name: 'default', ...record }], ...extra });
const judge = (...data: object[]) => validateSeedNeededLinks({ objects: OBJECTS, data });

describe('a seed row the app needs that names a sample row (#48059)', () => {
  it('warns, and says what the load does with the record', () => {
    expect(judge(rates(), settings({ rate: 'VAT' }))).toMatchObject([{
      severity: 'warning', rule: SEED_NEEDED_ROW_NAMES_SAMPLE, path: 'data[1].records[0].rate',
      message: expect.stringContaining('lands without the link'),
    }]);
    expect(judge(rates(), settings({ base: 'VAT' }))).toMatchObject([{ message: expect.stringContaining('refused, because the link is required') }]);
    expect(judge(rates(), settings({ rates: ['other', 'VAT'] }))).toMatchObject([{ path: 'data[1].records[0].rates' }]);
  });

  it('finds the row by the key its dataset declares', () => {
    expect(judge(rates({ externalId: 'code' }), settings({ rate: 'v' }))).toHaveLength(1);
    expect(judge(rates({ externalId: 'code' }), settings({ rate: 'VAT' }))).toEqual([]);
  });

  it.each([
    ['the row it names is needed too', [rates({ sample: false }), settings({ rate: 'VAT' })]],
    ['a needed dataset names that row as well', [rates(), rates({ sample: false }), settings({ rate: 'VAT' })]],
    ['the record is a sample itself', [rates(), settings({ rate: 'VAT' }, {})]],
    ['no dataset names the row', [rates(), settings({ rate: 'imported' })]],
    ['a sample names a needed row', [settings({}), rates({ sample: false }), settings({ rate: 'VAT' }, {})]],
  ])('no finding: %s', (_case, data) => {
    expect(judge(...data)).toEqual([]);
  });

  it('runs in `os validate`, `os build` and `os lint`', () => {
    const stack = { objects: OBJECTS, data: [rates(), settings({ rate: 'VAT' })] };
    for (const command of ['validate', 'build', 'lint'] as const) {
      expect(runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === SEED_NEEDED_ROW_NAMES_SAMPLE)).toHaveLength(1);
    }
  });
});
