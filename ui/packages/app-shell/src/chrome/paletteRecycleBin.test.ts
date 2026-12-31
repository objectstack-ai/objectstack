// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The ⌘K palette's recycle-bin row (objectstack#47369): who is offered it, and where it opens. */

import { describe, it, expect } from 'vitest';
import { builtInLocales } from '@object-ui/i18n/locales';
import { paletteRecycleBinRow } from './paletteRecycleBin';

const PAGE = '/apps/setup/component/data/recycle-bin';
const LABEL = (builtInLocales['zh-Hans'] as unknown as { objectActions: { recycleBin: string } }).objectActions.recycleBin;
const MANAGER = {
  systemPermissions: ['setup.access'],
  effectiveObjects: { crm_lead: { allowRead: true, manageRecycleBin: true }, crm_note: { allowRead: true } },
};
const row = (query: string, perms: Parameters<typeof paletteRecycleBinRow>[2] = MANAGER, current?: string) =>
  paletteRecycleBinRow(query, LABEL, perms, current);

describe('paletteRecycleBinRow (objectstack#47369)', () => {
  it('opens the bin of the page\'s object where the member manages it', () => {
    expect(row(LABEL, MANAGER, 'crm_lead')).toEqual({ path: `${PAGE}?object=crm_lead`, objectName: 'crm_lead' });
  });

  it('opens the overview on a page of any other object, a platform one included, and on no object\'s page', () => {
    for (const current of ['crm_note', 'sys_user', undefined]) {
      expect(row(LABEL, MANAGER, current), String(current)).toEqual({ path: PAGE });
    }
  });

  it('is found by its label and its machine name, and not by another word or by nothing typed', () => {
    expect(row(LABEL.slice(0, 2))).toBeDefined();
    expect(row('recycle')).toBeDefined();
    expect(row('invoice')).toBeUndefined();
    expect(row('  ')).toBeUndefined();
  });

  it('is offered to nobody who cannot open Setup or manages no bin', () => {
    expect(row(LABEL, { ...MANAGER, systemPermissions: undefined }, 'crm_lead')).toBeUndefined();
    expect(row(LABEL, { ...MANAGER, effectiveObjects: { crm_note: { allowRead: true } } }, 'crm_note')).toBeUndefined();
    expect(row(LABEL, { ...MANAGER, effectiveObjects: undefined })).toBeUndefined();
  });

  it('a grant on every object counts', () => {
    const all = { systemPermissions: ['setup.access'], effectiveObjects: { '*': { modifyAllRecords: true } } };
    expect(row(LABEL, all, 'crm_note')).toEqual({ path: `${PAGE}?object=crm_note`, objectName: 'crm_note' });
    expect(row(LABEL, all, 'sys_user')).toEqual({ path: PAGE });
  });
});
