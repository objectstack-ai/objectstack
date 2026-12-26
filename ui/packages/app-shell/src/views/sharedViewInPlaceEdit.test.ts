// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — what is stored for a changed shared view: the view as
 * its author wrote it, with the parts the edit changed. The view on screen is
 * the served one (translated, its columns drawn), and nothing of that is
 * stored unless the edit changed it.
 */

import '@objectstack/spec/kernel'; // paid here, not inside the first case that saves
import { describe, it, expect } from 'vitest';
import { sameStoredView, sharedViewBody } from './sharedViewInPlaceEdit';

const OBJECT = 'crm_lead';
const BODY = {
  name: 'crm_lead.open', object: OBJECT, viewKind: 'list', label: 'Open leads', description: 'Not closed yet',
  config: { type: 'grid', columns: ['name'], sort: [{ field: 'name', order: 'asc' }], data: { provider: 'object', object: OBJECT } },
};
const SHOWN = { id: 'crm_lead.open', name: 'crm_lead.open', label: '未关闭', description: '还没关闭', type: 'grid', columns: ['name'], sort: BODY.config.sort };

describe('sharedViewBody', () => {
  it('takes the changed part alone; the translated name stays off the stored view', () => {
    expect(sharedViewBody(OBJECT, BODY, SHOWN, { ...SHOWN, columns: ['name', 'level__c'] })).toEqual({
      ...BODY, config: { ...BODY.config, columns: ['name', 'level__c'] },
    });
  });

  it('nothing changed: the stored view itself', () => {
    expect(sharedViewBody(OBJECT, BODY, SHOWN, { ...SHOWN, filter: [], grouping: undefined })).toBe(BODY);
  });

  it('a part the edit removed is removed', () => {
    expect(sharedViewBody(OBJECT, BODY, SHOWN, { ...SHOWN, sort: undefined })).toEqual({
      ...BODY, config: { type: 'grid', columns: ['name'], data: BODY.config.data },
    });
  });

  it('a name and a description are changed where the stored view holds them', () => {
    const next = sharedViewBody(OBJECT, BODY, SHOWN, { ...SHOWN, label: 'Hot leads', description: 'Call today' });
    expect(next).toEqual({ ...BODY, label: 'Hot leads', description: 'Call today' });
  });

  it('several edits add up over the body of the one before', () => {
    const first = { ...SHOWN, columns: ['name', 'amount'] };
    const second = { ...first, sort: [{ field: 'amount', order: 'desc' }] };
    const body = sharedViewBody(OBJECT, sharedViewBody(OBJECT, BODY, SHOWN, first), first, second);
    expect(body).toEqual({ ...BODY, config: { ...BODY.config, columns: ['name', 'amount'], sort: second.sort } });
  });

  it('a view stored flat is written as an envelope; its name, its place and the version it was customized at are kept', () => {
    const own = { overrides: { package: 'com.example.crm', basedOn: '1.2.0' }, order: 3, scope: 'org' };
    const flat = { name: 'crm_lead.open', object: OBJECT, label: 'Open leads', type: 'grid', columns: ['name'], ...own };
    expect(sharedViewBody(OBJECT, flat, SHOWN, { ...SHOWN, columns: ['amount'] })).toEqual({
      name: 'crm_lead.open', object: OBJECT, viewKind: 'list', label: 'Open leads',
      config: { type: 'grid', columns: ['amount'], data: { provider: 'object', object: OBJECT } },
      ...own,
    });
  });

  it('an edit taken back declares the stored view again, an empty list left behind included', () => {
    const bare = { ...BODY, config: { type: 'grid', data: BODY.config.data } };
    const edited = { ...SHOWN, columns: undefined, sort: [{ field: 'name', order: 'asc' }] };
    const back = { ...edited, sort: [] };
    const body = sharedViewBody(OBJECT, sharedViewBody(OBJECT, bare, { ...edited, sort: undefined }, edited), edited, back);
    expect(sameStoredView(body, bare)).toBe(true);
    expect(sameStoredView({ ...body, label: 'Other' }, bare)).toBe(false);
  });
});
