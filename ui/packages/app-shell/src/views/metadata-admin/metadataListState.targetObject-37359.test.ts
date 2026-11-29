// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37359 — the list state's object narrowing (`?targetObject=`):
 * its codec, and that it narrows only a reader that names a row's object.
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_LIST_STATE,
  LIST_TARGET_OBJECT_PARAM,
  applyListState,
  decodeListState,
  writeListState,
  type ListRowReader,
} from './metadataListState';

interface Row { name: string; targetObject?: string }
const ROWS: Row[] = [
  { name: 'lead_a', targetObject: 'crm_lead' },
  { name: 'account_a', targetObject: 'crm_account' },
  { name: 'lead_b', targetObject: 'crm_lead' },
];
const base: ListRowReader<Row> = {
  name: (r) => r.name,
  label: () => undefined,
  matches: (r, q) => r.name.includes(q),
  source: () => 'runtime',
};
const withObject: ListRowReader<Row> = { ...base, targetObject: (r) => r.targetObject };

describe('the list state’s object narrowing (objectstack#37359)', () => {
  it('round-trips through the address, and a blank value reads as none', () => {
    const state = decodeListState(new URLSearchParams(`${LIST_TARGET_OBJECT_PARAM}=crm_lead&package=crm`));
    expect(state.targetObject).toBe('crm_lead');
    const written = writeListState(new URLSearchParams('package=crm'), state);
    expect(written.get(LIST_TARGET_OBJECT_PARAM)).toBe('crm_lead');
    expect(written.get('package')).toBe('crm');
    expect(decodeListState(new URLSearchParams(`${LIST_TARGET_OBJECT_PARAM}=%20`))).toEqual(DEFAULT_LIST_STATE);
    expect(writeListState(written, { ...state, targetObject: undefined }).has(LIST_TARGET_OBJECT_PARAM)).toBe(false);
  });

  it('narrows a reader that names the row’s object', () => {
    const state = { ...DEFAULT_LIST_STATE, targetObject: 'crm_lead' };
    expect(applyListState(ROWS, state, withObject, 'en').map((r) => r.name)).toEqual(['lead_a', 'lead_b']);
  });

  it('control: a reader that names no object is not narrowed', () => {
    const state = { ...DEFAULT_LIST_STATE, targetObject: 'crm_lead' };
    expect(applyListState(ROWS, state, base, 'en').map((r) => r.name)).toEqual(['account_a', 'lead_a', 'lead_b']);
  });
});
