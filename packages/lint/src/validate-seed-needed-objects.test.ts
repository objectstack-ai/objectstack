// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { SEED_NEEDED_OBJECT_NOT_OWN, foreignNeededSeeds } from './validate-seed-needed-objects.js';

const seed = (object: string, extra: object = { sample: false }) => ({ object, records: [{ name: 'default' }], ...extra });
const body = (...data: object[]) => ({ objects: [{ name: 'no_settings', fields: {} }], objectExtensions: [{ extend: 'sys_team', fields: {} }], data });

describe('a package marks as needed only data of its own objects (#48059)', () => {
  it('refuses the key on an object the package does not define, one it only extends included', () => {
    const findings = foreignNeededSeeds(body(seed('no_settings'), seed('sys_team'), seed('crm_account')));
    expect(findings).toMatchObject([
      { severity: 'error', rule: SEED_NEEDED_OBJECT_NOT_OWN, path: 'data[1].sample', hint: expect.stringContaining('Leave the key `sample` away') },
      { path: 'data[2].sample', message: expect.stringContaining("does not define 'crm_account'") },
    ]);
  });

  it('says nothing about a dataset without the key, or an object given as a map entry', () => {
    expect(foreignNeededSeeds(body(seed('sys_team', {})))).toEqual([]);
    expect(foreignNeededSeeds({ objects: { no_settings: {} }, data: [seed('no_settings')] })).toEqual([]);
  });

  it('runs in `os validate`, `os build` and `os lint`', () => {
    const stack = body(seed('sys_team'));
    for (const command of ['validate', 'build', 'lint'] as const) {
      expect(runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === SEED_NEEDED_OBJECT_NOT_OWN)).toHaveLength(1);
    }
  });
});
