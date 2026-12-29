/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The client twin of the server's `missingRequiredParts` (`@objectstack/core`). */
import { describe, it, expect } from 'vitest';
import { missingRequiredParts } from './required-presence';

const PARTS = ['street', 'city'];

describe('missingRequiredParts', () => {
  it.each<[string, unknown, string[]]>([
    ['a listed part absent', { street: '1 Main St' }, ['city']],
    ['a listed part blank', { street: '1 Main St', city: '  ' }, ['city']],
    ['only an unlisted part filled', { country: 'NO' }, ['street', 'city']],
    ['every listed part filled', { street: '1 Main St', city: 'Oslo' }, []],
    ['null, which `required` answers for', null, []],
    ['{}, likewise', {}, []],
    ['blank parts, likewise', { street: '', city: ' ' }, []],
    ['a value that is no address', 'Oslo', []],
  ])('%s', (_label, value, missing) => {
    expect(missingRequiredParts(PARTS, value)).toEqual(missing);
  });

  it('answers nothing for a field that lists no part', () => {
    expect(missingRequiredParts(undefined, { country: 'NO' })).toEqual([]);
  });
});
