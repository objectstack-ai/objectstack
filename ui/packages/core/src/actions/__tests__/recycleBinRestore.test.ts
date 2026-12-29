/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#30239 (ADR-0148 D2) — every code the restore door answers reads
 * as its own sentence. The translator echoes the key and its variables, so
 * each case pins WHICH key a code reaches and what it names; the packs'
 * wording is pinned in `@object-ui/i18n` (`recycle-bin-refusals-30239`).
 */

import { describe, it, expect, vi } from 'vitest';
import { RECYCLE_BIN_RESTORE_REFUSAL_CODES } from '@objectstack/spec/data';
import {
  canRestoreOwnDeletes,
  recycleBinRestoreOf,
  recycleBinRestoreRefusalText,
  RECYCLE_BIN_RESTORE_REFUSAL_KEYS,
} from '../recycleBinRestore';

const t = (key: string, options?: Record<string, unknown>) => `${key} ${JSON.stringify(options ?? {})}`;
const labels = {
  objectLabel: (name: string) => ({ crm_lead: 'Lead', crm_account: 'Account' } as Record<string, string>)[name],
  fieldLabel: (object: string, field: string) => (object === 'crm_lead' && field === 'email' ? 'Email' : undefined),
};
const refusal = (code: string, details?: Record<string, unknown>) =>
  Object.assign(new Error('server text'), { code, ...(details ? { details } : {}) });

describe('recycleBinRestoreRefusalText (objectstack#30239)', () => {
  it('covers every restore refusal code the spec names, plus the door\'s 404, 403 and 501', () => {
    for (const code of Object.values(RECYCLE_BIN_RESTORE_REFUSAL_CODES)) {
      expect(RECYCLE_BIN_RESTORE_REFUSAL_KEYS[code], code).toBeDefined();
    }
    expect(Object.keys(RECYCLE_BIN_RESTORE_REFUSAL_KEYS).sort()).toEqual([
      'NOT_IMPLEMENTED',
      'PERMISSION_DENIED',
      'RECORD_NOT_FOUND',
      'RESTORE_APPROVAL_CANCELLED',
      'RESTORE_PACKAGE_UNINSTALLED',
      'RESTORE_PARENT_IN_RECYCLE_BIN',
      'RESTORE_PARENT_PURGED',
      'RESTORE_UNIQUE_VALUE_TAKEN',
    ]);
    // One distinct sentence per code.
    expect(new Set(Object.values(RECYCLE_BIN_RESTORE_REFUSAL_KEYS)).size).toBe(Object.keys(RECYCLE_BIN_RESTORE_REFUSAL_KEYS).length);
  });

  it.each([
    ['RESTORE_UNIQUE_VALUE_TAKEN', { object: 'crm_lead', recordId: 'l1', field: 'email' },
      'recycleBin.refusal.uniqueValueTaken {"object":"Lead","parent":"","field":"Email"}'],
    ['RESTORE_PARENT_PURGED', { object: 'crm_lead', parentObject: 'crm_account', parentId: 'a1' },
      'recycleBin.refusal.parentPurged {"object":"Lead","parent":"Account","field":""}'],
    ['RESTORE_PACKAGE_UNINSTALLED', { object: 'pkg_gone' },
      'recycleBin.refusal.packageUninstalled {"object":"pkg_gone","parent":"","field":""}'],
    ['RESTORE_PARENT_IN_RECYCLE_BIN', { object: 'crm_lead', parentObject: 'crm_account', parentEntryId: 'rb0' },
      'recycleBin.refusal.parentInRecycleBin {"object":"Lead","parent":"Account","field":""}'],
    // The status field it names is the approval's machinery, not the user's remedy: the sentence names the object.
    ['RESTORE_APPROVAL_CANCELLED', { object: 'crm_lead', recordId: 'l1', field: 'approval_status', entryId: 'rb1' },
      'recycleBin.refusal.approvalCancelled {"object":"Lead","parent":"","field":"approval_status"}'],
    ['RECORD_NOT_FOUND', { object: 'crm_lead', entryId: 'rb9' },
      'recycleBin.refusal.notFound {"object":"Lead","parent":"","field":""}'],
    ['PERMISSION_DENIED', undefined, 'recycleBin.refusal.permissionDenied {"object":"","parent":"","field":""}'],
    ['NOT_IMPLEMENTED', undefined, 'recycleBin.refusal.notAvailable {"object":"","parent":"","field":""}'],
  ])('%s reads as its own sentence, naming the rows it refers to', (code, details, expected) => {
    const sentence = recycleBinRestoreRefusalText(t, refusal(code, details), labels);
    expect(sentence).toBe(expected);
    expect(sentence).not.toContain('server text');
  });

  it('a field of another object, or with no label, reads by its machine name', () => {
    expect(recycleBinRestoreRefusalText(t, refusal('RESTORE_UNIQUE_VALUE_TAKEN', { object: 'crm_contact', field: 'email' }), labels))
      .toBe('recycleBin.refusal.uniqueValueTaken {"object":"crm_contact","parent":"","field":"email"}');
  });

  it('control: a code it does not know, no code, or no error answers undefined (the caller keeps its generic copy)', () => {
    expect(recycleBinRestoreRefusalText(t, refusal('VALIDATION_FAILED'), labels)).toBeUndefined();
    expect(recycleBinRestoreRefusalText(t, new Error('boom'), labels)).toBeUndefined();
    expect(recycleBinRestoreRefusalText(t, undefined, labels)).toBeUndefined();
  });
});

describe('canRestoreOwnDeletes (objectstack#30239)', () => {
  it.each([
    ['allowRestoreOwnDeleted', { crm_lead: { allowRead: true, allowRestoreOwnDeleted: true } }, true],
    ['manageRecycleBin implies it', { crm_lead: { allowRead: true, manageRecycleBin: true } }, true],
    ["the '*' row's modifyAllRecords implies it", { '*': { modifyAllRecords: true } }, true],
    ['control: a row without the grant', { crm_lead: { allowRead: true, allowDelete: true } }, false],
    ['control: the grant without read (the fold needs read)', { crm_lead: { allowRestoreOwnDeleted: true } }, false],
    ['control: no row and no wildcard', { crm_account: { allowRead: true, allowRestoreOwnDeleted: true } }, false],
  ])('%s', (_label, map, expected) => {
    expect(canRestoreOwnDeletes(map, 'crm_lead')).toBe(expected);
  });

  it('reads the lowercase key for a name given in another case', () => {
    expect(canRestoreOwnDeletes({ crm_lead: { allowRead: true, allowRestoreOwnDeleted: true } }, 'CRM_Lead')).toBe(true);
  });

  it('control: permissions not loaded is no', () => {
    expect(canRestoreOwnDeletes(undefined, 'crm_lead')).toBe(false);
  });
});

describe('recycleBinRestoreOf (objectstack#30239)', () => {
  const granted = { crm_lead: { allowRead: true, allowRestoreOwnDeleted: true } };

  it('binds the data source restore to the object', async () => {
    const dataSource = { restoreRecycleBinEntry: vi.fn().mockResolvedValue({ restored: 1 }) };
    const restore = recycleBinRestoreOf(dataSource, 'crm_lead', granted);
    await restore!('rb_1');
    expect(dataSource.restoreRecycleBinEntry).toHaveBeenCalledWith('crm_lead', 'rb_1');
  });

  it('control: a data source with no recycle bin offers no restore', () => {
    expect(recycleBinRestoreOf({}, 'crm_lead', granted)).toBeUndefined();
  });

  it('control: a caller without the grant gets no restore', () => {
    const dataSource = { restoreRecycleBinEntry: vi.fn() };
    expect(recycleBinRestoreOf(dataSource, 'crm_lead', { crm_lead: {} })).toBeUndefined();
  });
});

/**
 * objectstack#45208 — an object's `requiredPermissions` can refuse a restore to
 * a caller whose grant still reads yes; the entry's `apiOperations` says so.
 */
describe('the served operations decide with the grant (objectstack#45208)', () => {
  const MANAGER = { allowRead: true, manageRecycleBin: true };
  const OWN = { allowRead: true, allowRestoreOwnDeleted: true };
  it.each([
    ['a bin manager, restore not served', { crm_lead: { ...MANAGER, apiOperations: ['get', 'list', 'delete', 'purge'] } }, false],
    ['its own deletes, restore not served', { crm_lead: { ...OWN, apiOperations: ['get', 'list', 'delete', 'purge'] } }, false],
    ['no operation served', { crm_lead: { ...MANAGER, apiOperations: [] } }, false],
    ['control: restore served', { crm_lead: { ...MANAGER, apiOperations: ['get', 'list', 'restore'] } }, true],
    ['control: an entry without apiOperations is served every operation', { crm_lead: MANAGER }, true],
    ['control: restore served, no grant', { crm_lead: { allowRead: true, apiOperations: ['get', 'restore'] } }, false],
  ])('%s', (_label, map, expected) => {
    expect(canRestoreOwnDeletes(map, 'crm_lead')).toBe(expected);
    expect(recycleBinRestoreOf({ restoreRecycleBinEntry: vi.fn() }, 'crm_lead', map) !== undefined).toBe(expected);
  });
});
