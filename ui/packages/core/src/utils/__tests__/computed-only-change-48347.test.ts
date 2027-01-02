/**
 * A save refused only because a roll-up total moved (objectstack#48347).
 */
import { describe, expect, it, vi } from 'vitest';
import { onlyTotalsMoved, versionPastMovedTotals, writePastMovedTotals } from '../computed-only-change';

const FIELDS = {
  id: { type: 'text' },
  name: { type: 'text' },
  account: { type: 'lookup', reference: 'account' },
  brief: { type: 'file' },
  extra: { type: 'json' },
  owner_id: { type: 'lookup', reference: 'sys_user' },
  hours: { type: 'summary' },
  left: { type: 'formula' },
  cost: { type: 'currency', expression: { dialect: 'cel', source: 'record.hours * 2' } },
  updated_by: { type: 'lookup', reference: 'sys_user' },
};
const READ = {
  id: 'p1', name: 'Site', account: 'a1', brief: 'f1', extra: { id: 1, on: true }, owner_id: 'u1',
  hours: 3, left: 7, cost: 6, updated_by: 'u1', updated_at: 'v1',
};
const NOW = { ...READ, hours: 5, left: 5, cost: 10, updated_by: null, updated_at: 'v2' };
const { name: _name, ...NOW_WITHOUT_NAME } = NOW;

describe('onlyTotalsMoved', () => {
  it.each<[string, unknown, unknown]>([
    ['a total, with the formula and the stored expression over it', READ, NOW],
    ['a reference or a file read expanded on one side', { ...READ, account: { id: 'a1', name: 'Acme' }, brief: { id: 'f1', url: '/x' } }, NOW],
    ['a blank in another spelling', { ...READ, name: '' }, { ...NOW, name: null }],
    ['a formula only one record carries', READ, { ...NOW, left: undefined }],
  ])('yes: %s', (_what, read, now) => {
    expect(onlyTotalsMoved(read, now, FIELDS)).toBe(true);
  });

  it.each<[string, unknown, unknown, unknown?]>([
    ['another field changed too', READ, { ...NOW, name: 'Yard' }],
    ['the owner changed too', READ, { ...NOW, owner_id: 'u2' }],
    ['a reference changed too', { ...READ, account: { id: 'a1' } }, { ...NOW, account: { id: 'a2' } }],
    ['a value inside a JSON field changed', READ, { ...NOW, extra: { id: 1, on: false } }],
    ['a field the reader did not read', READ, { ...NOW, status: 'closed' }],
    ['a field no longer served', READ, NOW_WITHOUT_NAME],
    ['a person wrote last', READ, { ...NOW, updated_by: 'u2' }],
    ['no total moved', READ, { ...NOW, hours: 3 }],
    ['nothing visible changed', READ, { ...READ, updated_by: null, updated_at: 'v2' }],
    ['the fields are not known', READ, NOW, undefined],
    ['no record to compare', READ, null],
  ])('no: %s', (_what, read, now, ...fields) => {
    expect(onlyTotalsMoved(read, now, fields.length ? fields[0] : FIELDS)).toBe(false);
  });
});

const refusal = (currentRecord: Record<string, unknown> = NOW, more: object = {}) =>
  Object.assign(new Error('stale'), { code: 'CONCURRENT_UPDATE', currentVersion: currentRecord.updated_at, currentRecord, ...more });
const loadFields = () => FIELDS;

describe('a stored home amount', () => {
  const homeAmount = { field: 'due_home', rateDate: 'day', rateField: 'due_rate' };
  const fieldsWith = (readonly: boolean) => ({
    ...FIELDS,
    due: { type: 'currency', expression: 'record.hours * 10', currencyConfig: { currencyMode: 'record', homeAmount } },
    due_home: { type: 'currency', readonly },
    due_rate: { type: 'number', readonly },
  });
  const read = { ...READ, due: 30, due_home: 3, due_rate: 0.1 };
  const now = { ...NOW, due: 50, due_home: 10, due_rate: 0.2 };

  it('follows its amount, with the rate it took', () => {
    expect(onlyTotalsMoved(read, now, fieldsWith(true))).toBe(true);
  });
  it('is a change like any other where a person may write it', () => {
    expect(onlyTotalsMoved(read, now, fieldsWith(false))).toBe(false);
  });
});

describe('versionPastMovedTotals', () => {
  it('reads the version and the record on the error, or in the details of a refused batch', async () => {
    expect(await versionPastMovedTotals(refusal(), READ, loadFields)).toBe('v2');
    const batch = { code: 'CONCURRENT_UPDATE', details: { currentVersion: 'v2', currentRecord: NOW } };
    expect(await versionPastMovedTotals(batch, READ, loadFields)).toBe('v2');
  });

  it.each<[string, unknown, () => unknown]>([
    ['another refusal', refusal(NOW, { code: 'VALIDATION_FAILED' }), loadFields],
    ['a message its author marked for the person', refusal(NOW, { userMessage: 'Taken by the day shift.' }), loadFields],
    ['no version named', refusal(NOW, { currentVersion: undefined }), loadFields],
    ['fields that do not load', refusal(), () => Promise.reject(new Error('offline'))],
  ])('answers none for %s', async (_what, error, load) => {
    expect(await versionPastMovedTotals(error, READ, load)).toBeUndefined();
  });
});

describe('writePastMovedTotals', () => {
  const later = { ...NOW, hours: 8, updated_at: 'v3' };

  it('follows a total that moves twice, and is guarded each time', async () => {
    const write = vi.fn<(version: string | undefined) => Promise<string>>()
      .mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal(later)).mockResolvedValueOnce('saved');
    expect(await writePastMovedTotals({ write, version: 'v1', read: READ, loadFields })).toBe('saved');
    expect(write.mock.calls.map(([version]) => version)).toEqual(['v1', 'v2', 'v3']);
  });

  it('throws the refusal of a real change made after the total moved', async () => {
    const real = refusal({ ...later, name: 'Yard' });
    const write = vi.fn().mockRejectedValueOnce(refusal()).mockRejectedValueOnce(real);
    await expect(writePastMovedTotals({ write, version: 'v1', read: READ, loadFields })).rejects.toBe(real);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('gives up on a total that does not stand still', async () => {
    const write = vi.fn().mockRejectedValue(refusal());
    await expect(writePastMovedTotals({ write, version: 'v1', read: READ, loadFields })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
    expect(write).toHaveBeenCalledTimes(4);
  });

  it('does not judge by a record read at another version than the one sent', async () => {
    const write = vi.fn().mockRejectedValue(refusal());
    await expect(writePastMovedTotals({ write, version: 'v0', read: READ, loadFields })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
    expect(write).toHaveBeenCalledTimes(1);
  });
});
