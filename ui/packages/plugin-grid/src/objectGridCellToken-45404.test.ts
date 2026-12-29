/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What a copied reference cell carries, and where it can be pasted (objectstack#45404). */
import { describe, expect, it } from 'vitest';
import { cellTokenReader, cellTokenWriter } from './objectGridCellToken';

const account = { type: 'lookup', reference: 'account' };

describe('a copied reference', () => {
  it('names its record, expanded or not, and is read back as its id', () => {
    const token = cellTokenWriter(account)!({ id: 'a1', name: 'Acme' })!;
    expect(cellTokenReader(account)!(token)).toBe('a1');
    expect(cellTokenWriter(account)!('a1')).toBe(token);
    expect(cellTokenWriter({ type: 'text' })).toBeNull();
  });
  it('goes into any field of the same object, people included', () => {
    const person = cellTokenWriter({ type: 'user' })!('u1')!;
    expect(cellTokenReader({ type: 'lookup', reference: 'sys_user' })!(person)).toBe('u1');
    expect(cellTokenReader(account)!(person)).toBeUndefined();
  });
  it('carries several records only into a field that holds several', () => {
    const team = { type: 'lookup', reference: 'sys_user', multiple: true };
    const both = cellTokenWriter(team)!([{ id: 'u1' }, { id: 'u2' }])!;
    expect(cellTokenReader(team)!(both)).toEqual(['u1', 'u2']);
    expect(cellTokenReader({ type: 'user' })!(both)).toBeUndefined();
    expect(cellTokenReader(team)!(cellTokenWriter({ type: 'user' })!('u1')!)).toEqual(['u1']);
  });
  it('is not read from something else', () => {
    expect(cellTokenReader(account)!('not json')).toBeUndefined();
    expect(cellTokenReader(account)!('{"object":"account","ids":[]}')).toBeUndefined();
  });
});
