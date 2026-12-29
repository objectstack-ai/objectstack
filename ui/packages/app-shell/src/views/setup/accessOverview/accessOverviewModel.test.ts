// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41795 — the access overview's reading of the default visibility
 * door (ADR-0168 D3.1), pinned without a render:
 *
 *  1. the door's `reason` values map to the copy that says why an object takes
 *     no adjustment, in zh-CN and en, with no API name in zh-CN;
 *  2. the read form and the write answer parse from the envelope, and a row the
 *     door names shows the door's served value;
 *  3. the door's "confirmation required" answer is recognised by its field,
 *     and no other refusal is;
 *  4. which change is a widening, and the consequence sentences each change says.
 */

import { describe, expect, it } from 'vitest';
import type { ObjectDefaultVisibilityUnavailability } from '@objectstack/spec/data';
import { accessOverviewCopy, type AccessOverviewCopyKey } from './accessOverviewCopy.js';
import {
  changeSentenceKeys,
  defaultVisibilityEntriesOf,
  defaultVisibilityEntryOf,
  detailsOf,
  isConfirmationRequired,
  isWidening,
  sharingCopyKey,
  isTightening,
  wideningCopyKind,
  masterOf,
  overviewRows,
  unavailabilityCopyKey,
  type AccessOverviewAnswer,
  type ServedObject,
} from './accessOverviewModel.js';

const ZH = accessOverviewCopy('zh-CN');
const EN = accessOverviewCopy('en');

describe('[#41795] the door\'s reason values map to copy', () => {
  const REASONS: Array<[ObjectDefaultVisibilityUnavailability, AccessOverviewCopyKey]> = [
    ['controlled_by_parent', 'owd.reason.controlled_by_parent'],
    ['no_owner_field', 'owd.reason.no_owner_field'],
    ['platform_object', 'owd.platform'],
  ];

  it.each(REASONS)('%s → %s', (reason, key) => {
    expect(unavailabilityCopyKey(reason)).toBe(key);
  });

  it('each reason reads in the mockup\'s words in zh-CN, and in English in en', () => {
    expect(ZH['owd.reason.controlled_by_parent'].replace('{master}', '商机')).toBe('跟随「商机」');
    expect(ZH['owd.reason.no_owner_field']).toBe('这个对象的记录不按负责人区分，用权限集控制谁能用它');
    expect(ZH['owd.platform']).toBe('平台对象，不能修改');
    for (const [, key] of REASONS) expect(EN[key]).toMatch(/^[\x20-\x7e]+$/);
  });

  it('no zh-CN default-visibility sentence carries an API name or an English word', () => {
    const owd = Object.entries(ZH).filter(([key]) => key.startsWith('owd.'));
    expect(owd.length).toBeGreaterThan(0);
    for (const [key, text] of owd) {
      expect(text.replace(/\{[a-z]+\}/g, ''), key).not.toMatch(/[A-Za-z_]/);
    }
  });
});

describe('[#41795] the door\'s answers parse from the envelope', () => {
  const READ = {
    success: true,
    data: {
      objects: [
        { object: 'crm_opportunity', label: 'Opportunity', effective: 'private', appDefault: 'public_read_write', adjusted: true, adjustable: true, package: 'com.example.crm.custom' },
        { object: 'crm_opportunity_line_item', effective: 'controlled_by_parent', appDefault: 'controlled_by_parent', adjusted: false, adjustable: false, reason: 'controlled_by_parent' },
        { object: 'broken' },
      ],
    },
  };

  it('the read form keys each entry by object; a malformed entry is left out', () => {
    const entries = defaultVisibilityEntriesOf(READ);
    expect([...entries.keys()]).toEqual(['crm_opportunity', 'crm_opportunity_line_item']);
    expect(entries.get('crm_opportunity')).toEqual({
      object: 'crm_opportunity', effective: 'private', appDefault: 'public_read_write', adjusted: true, adjustable: true,
    });
    expect(entries.get('crm_opportunity_line_item')?.reason).toBe('controlled_by_parent');
  });

  it('the write\'s answer is the object\'s entry after the save', () => {
    const entry = defaultVisibilityEntryOf({
      success: true,
      data: { object: 'crm_account', effective: 'public_read', appDefault: 'public_read_write', adjusted: true, adjustable: true, reconciledRules: 0 },
    });
    expect(entry).toEqual({ object: 'crm_account', effective: 'public_read', appDefault: 'public_read_write', adjusted: true, adjustable: true });
    expect(defaultVisibilityEntryOf({ success: false, error: { code: 'X' } })).toBeUndefined();
  });

  it('a row the door names shows the door\'s served value, not the object read\'s declaration', () => {
    const answer: AccessOverviewAnswer = {
      organizationId: 'org_a',
      positions: [],
      objects: [
        { object: 'crm_opportunity', positions: [], exceptionHolderCount: 0 },
        { object: 'crm_case', positions: [], exceptionHolderCount: 0 },
      ],
    };
    const objects: ServedObject[] = [
      { name: 'crm_opportunity', label: '商机', sharingModel: 'public_read_write' },
      { name: 'crm_case', label: '工单', sharingModel: 'public_read' },
    ];
    const rows = overviewRows(answer, objects, defaultVisibilityEntriesOf(READ));
    const opportunity = rows.find((r) => r.object === 'crm_opportunity')!;
    expect(opportunity.sharingModel).toBe('private');
    expect(opportunity.visibility?.adjusted).toBe(true);
    const unnamed = rows.find((r) => r.object === 'crm_case')!;
    expect(unnamed.sharingModel).toBe('public_read');
    expect(unnamed.visibility).toBeUndefined();
  });
});

describe('[#41795] the confirmation the door asks for', () => {
  const asked = {
    success: false,
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Setting object \'crm_case\' to \'public_read\' is wider than the app\'s default visibility.',
      details: { fields: [{ field: 'confirmWidening', code: 'required', message: 'a wider default visibility needs confirmation' }] },
    },
  };

  it('400 VALIDATION_FAILED naming confirmWidening is the confirm step', () => {
    expect(isConfirmationRequired(400, asked)).toBe(true);
  });

  it('any other refusal is not', () => {
    expect(isConfirmationRequired(403, asked)).toBe(false);
    expect(isConfirmationRequired(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'x', reason: 'controlled_by_parent' } })).toBe(false);
    expect(isConfirmationRequired(400, {
      success: false,
      error: { code: 'VALIDATION_FAILED', message: 'x', details: { fields: [{ field: 'sharingModel', code: 'invalid_format' }] } },
    })).toBe(false);
    expect(isConfirmationRequired(400, null)).toBe(false);
  });
});

describe('[#41795] widenings and the dialog\'s sentences', () => {
  it('a value is wider when more members see records', () => {
    expect(isWidening('private', 'public_read')).toBe(true);
    expect(isWidening('public_read', 'public_read_write')).toBe(true);
    expect(isWidening('public_read_write', 'private')).toBe(false);
    expect(isWidening('public_read', 'public_read')).toBe(false);
    expect(isWidening('private', 'controlled_by_parent')).toBe(false);
    // [objectstack#42406] Only read -> read/write widens editing; every other pair is named by seeing.
    expect(wideningCopyKind('public_read', 'public_read_write')).toBe('edit');
    expect(wideningCopyKind('private', 'public_read')).toBe('see');
    expect(wideningCopyKind('private', 'public_read_write')).toBe('see');
    expect(wideningCopyKind('public_read_write', 'public_read')).toBe('see');
    expect(wideningCopyKind('public_read', 'public_read')).toBe('see');
    expect(EN['owd.restoreWidensEdit']).toBe('Restore app default (more members can edit these records)');
    expect(EN['owd.confirmEdit']).toBe('I confirm the widening: more members can edit these records');
    expect(ZH['owd.restoreWidensEdit']).toBe('恢复应用默认（更多成员能修改这些记录）');
    expect(ZH['owd.confirmEdit']).toBe('我确认放宽：更多成员能修改这些记录');
  });

  it('S3 tightens to owner-only, S4 to everyone-can-see; neither says the external sentence', () => {
    expect(changeSentenceKeys('public_read_write', 'private')).toEqual(['owd.change.toPrivate']);
    expect(changeSentenceKeys('public_read_write', 'public_read')).toEqual(['owd.change.toPublicRead']);
  });

  it('S5 widens, and says external members and the guest are not affected', () => {
    expect(changeSentenceKeys('private', 'public_read')).toEqual(['owd.change.widenRead', 'owd.change.external']);
    expect(changeSentenceKeys('private', 'public_read_write')).toEqual(['owd.change.widenEdit', 'owd.change.external']);
    expect(changeSentenceKeys('public_read', 'public_read_write')).toEqual(['owd.change.widenEditFromRead', 'owd.change.external']);
    expect(ZH['owd.change.external']).toBe('外部成员和访客不受这次放宽影响。');
  });

  it('no change says nothing', () => {
    expect(changeSentenceKeys('private', 'private')).toEqual([]);
  });

  it('with "own company" on either side, seeing and editing are said apart, each where it changes', () => {
    expect(isWidening('public_read', 'company_read_write') && isTightening('public_read', 'company_read_write')).toBe(true);
    expect(isTightening('private', 'company_read')).toBe(false);
    expect(changeSentenceKeys('private', 'company_read')).toEqual(['owd.change.seeCompany', 'owd.change.external']);
    expect(changeSentenceKeys('public_read', 'company_read_write')).toEqual(['owd.change.seeCompany', 'owd.change.editCompany', 'owd.change.external']);
    expect(changeSentenceKeys('company_read_write', 'public_read')).toEqual(['owd.change.seeEveryone', 'owd.change.editOwner', 'owd.change.external']);
    expect(changeSentenceKeys('public_read_write', 'public_read_company_write')).toEqual(['owd.change.editCompany']);
    expect(changeSentenceKeys('company_read', 'private')).toEqual(['owd.change.toPrivate']);
    expect(wideningCopyKind('company_read', 'company_read_write')).toBe('edit');
    expect(wideningCopyKind('company_read_write', 'public_read')).toBe('see');
    expect(sharingCopyKey('company_read')).toBe('value.company_read');
    expect(sharingCopyKey('something_new')).toBe('value.private');
  });
});

describe('[#41795] a detail and its master', () => {
  const OBJECTS: ServedObject[] = [
    { name: 'crm_opportunity', label: '商机', sharingModel: 'public_read_write' },
    {
      name: 'crm_opportunity_line_item',
      label: '商机明细',
      sharingModel: 'controlled_by_parent',
      fields: { opportunity: { type: 'master_detail', reference: 'crm_opportunity' } },
    },
  ];

  it('a detail names its master; the master lists the details that follow it', () => {
    expect(masterOf(OBJECTS, 'crm_opportunity_line_item')).toBe('crm_opportunity');
    expect(masterOf(OBJECTS, 'crm_opportunity')).toBeUndefined();
    expect(detailsOf(OBJECTS, 'crm_opportunity').map((o) => o.name)).toEqual(['crm_opportunity_line_item']);
  });
});
