// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48059] Which datasets the install refuses, by artifact shape. The door's
 * own answer is pinned in `install-local-needed-seeds-48059.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { neededSeedInstallRefusalError, neededSeedInstallRefusals } from './marketplace-install-needed-seeds.js';

const seed = (object: string, extra: object = { sample: false }) => ({ object, records: [{ name: 'default' }], ...extra });
const body = (id: string, own: string, ...data: object[]) => ({ id, objects: [{ name: own }], data });

describe('the install takes as needed only data of the package\'s own objects', () => {
  it.each([
    ['a flat body', body('a', 'a_set', seed('a_set'), seed('sys_team')), 'data[1].sample'],
    ['a nested manifest', { manifest: body('a', 'a_set', seed('sys_team')) }, 'manifest.data[0].sample'],
    ['collections beside the manifest', { manifest: { id: 'a' }, objects: [{ name: 'a_set' }], data: [seed('sys_team')] }, 'data[0].sample'],
  ])('%s', (_case, artifact, path) => {
    expect(neededSeedInstallRefusals(artifact)).toMatchObject([{ path }]);
  });

  it('each package of an artifact answers for its own objects, not a sibling\'s', () => {
    const [a, b] = [body('a', 'a_set', seed('a_set')), body('b', 'b_set', seed('a_set'))];
    const artifact = { packages: [{ manifest: a }, { manifest: b }], objects: [...a.objects, ...b.objects], data: [...a.data, ...b.data] };
    expect(neededSeedInstallRefusals(artifact)).toMatchObject([{ path: 'packages[1].manifest.data[0].sample', packageId: 'b' }]);
  });

  it('a dataset without the key, and one on an own object, pass', () => {
    expect(neededSeedInstallRefusals(body('a', 'a_set', seed('a_set'), seed('sys_team', {})))).toEqual([]);
    expect(neededSeedInstallRefusalError('a', [])).toBeUndefined();
  });

  it('the answer names the first and says what to do', () => {
    const error = neededSeedInstallRefusalError('a', neededSeedInstallRefusals(body('a', 'a_set', seed('sys_team'), seed('sys_user'))))!;
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', details: { refusals: [{}, {}] } });
    expect(error.message).toContain("does not define 'sys_team'. A package marks as needed only data of its own objects. Leave the key `sample` away");
    expect(error.message).toContain('(1 more in `details.refusals`.) Nothing was installed or written.');
  });
});
