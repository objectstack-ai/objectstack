/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46825 — where a settings control's write puts back the stored
 * names it was never handed: one withheld name (`x`) or two (`x`, `y`) among
 * `a` to `d`.
 */
import { describe, expect, it } from 'vitest';
import { keepWithheldEntries } from '../withheldEntries';

const keep = (stored: string, next: string) =>
  keepWithheldEntries([...stored], [...next], (name) => 'xy'.includes(name)).join('');

describe('keepWithheldEntries', () => {
  it.each([
    // stored, written, kept
    ['axbc', 'abc', 'axbc', 'nothing moved'],
    ['axbc', 'abcd', 'axbcd', 'a name added at the end'],
    ['axbc', 'bca', 'xbca', 'the name it stood behind moved away, and none that stayed stood before it'],
    ['axbc', 'cab', 'caxb', 'a later name moved to the front'],
    ['axbc', 'bc', 'xbc', 'the name it stood behind is gone, and none stood before that'],
    ['abxc', 'ac', 'axc', 'the name it stood behind is gone, one stood before that'],
    ['xab', 'ba', 'xba', 'first in the list stays first'],
    ['abx', 'abd', 'abdx', 'last in the list stays last'],
    ['axbyc', 'abc', 'axbyc', 'two apart'],
    ['axybc', 'cab', 'caxyb', 'two together keep their order'],
    ['ax', '', 'x', 'every shown name taken away'],
    ['x', 'ab', 'abx', 'no shown name was stored'],
    ['abc', 'cba', 'cba', 'nothing withheld: the write as it is'],
  ])('%s written as %s is stored as %s: %s', (stored, next, expected) => {
    expect(keep(stored, next)).toBe(expected);
  });
});
