// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42128 — `recordPagesOf`, the order `readRecordPages` answers in:
 * the page list in hand, then a bundle in hand that holds the object, then a
 * bundle still to answer (waited for, nothing read), then the read of that
 * object's pages alone (objectstack#42692), then the page list.
 */

import { describe, it, expect, vi } from 'vitest';
import type { AppBundleEntry, AppBundleItems } from '@object-ui/data-objectstack';
import { recordPagesOf, type RecordPagesSources } from '../recordPagesRead';

const ACCOUNT_PAGE = { name: 'account_detail', type: 'record', object: 'crm_account' };
const ACCOUNT_LISTED = { name: 'account_listed', type: 'record', object: 'crm_account' };
const LEAD_PAGE = { name: 'lead_detail', type: 'record', object: 'crm_lead' };

function bundle(objects: string[], pages: Array<{ name: string }>): AppBundleItems {
  const items: AppBundleItems = new Map();
  items.set('object', new Map(objects.map((name) => [name, { item: { name }, envelope: { name } }])));
  items.set('page', new Map(pages.map((page) => [page.name, { item: page, envelope: { name: page.name, item: page } }])));
  return items;
}

function sources(over: Partial<RecordPagesSources>): RecordPagesSources & { readList: ReturnType<typeof vi.fn> } {
  const readList = vi.fn(() => ({ pages: [ACCOUNT_LISTED, LEAD_PAGE] as readonly unknown[], settled: false }));
  return {
    bundle: null,
    bundlePending: false,
    listInHand: null,
    bundledDocument: (entry: AppBundleEntry) => entry.item,
    ...over,
    readList,
  };
}

describe('recordPagesOf (objectstack#42128)', () => {
  it('a bundle in hand that holds the object answers its pages, and the page list is not read', () => {
    const s = sources({ bundle: bundle(['crm_account', 'crm_lead'], [ACCOUNT_PAGE, LEAD_PAGE]) });
    expect(recordPagesOf('crm_account', s)).toEqual({ pages: [ACCOUNT_PAGE], settled: true });
    expect(s.readList).not.toHaveBeenCalled();
  });

  it('an object the bundle holds with no page bound to it answers none, settled, without the list', () => {
    const s = sources({ bundle: bundle(['crm_account'], [LEAD_PAGE]) });
    expect(recordPagesOf('crm_account', s)).toEqual({ pages: [], settled: true });
    expect(s.readList).not.toHaveBeenCalled();
  });

  it('a bundle still to answer is waited for, and nothing is read', () => {
    const s = sources({ bundlePending: true });
    expect(recordPagesOf('crm_account', s)).toEqual({ pages: [], settled: false });
    expect(s.readList).not.toHaveBeenCalled();
  });

  it('an object outside the bundle reads the page list, cut to the object', () => {
    const s = sources({ bundle: bundle(['crm_lead'], [LEAD_PAGE]) });
    expect(recordPagesOf('crm_account', s)).toEqual({ pages: [ACCOUNT_LISTED], settled: false });
    expect(s.readList).toHaveBeenCalledTimes(1);
  });

  it('with no bundle, the page list answers', () => {
    const s = sources({});
    expect(recordPagesOf('crm_account', s).pages).toEqual([ACCOUNT_LISTED]);
    expect(s.readList).toHaveBeenCalledTimes(1);
  });

  it('a page list already in hand answers before the bundle, so a drawn page keeps its identity', () => {
    const list = [ACCOUNT_LISTED, LEAD_PAGE];
    const s = sources({ listInHand: list, bundle: bundle(['crm_account'], [ACCOUNT_PAGE]) });
    const first = recordPagesOf('crm_account', s);
    expect(first).toEqual({ pages: [ACCOUNT_LISTED], settled: true });
    expect(recordPagesOf('crm_account', s).pages).toBe(first.pages);
    expect(s.readList).not.toHaveBeenCalled();
  });

  it('answers one array per bundle answer and object, read after read', () => {
    const items = bundle(['crm_account'], [ACCOUNT_PAGE]);
    expect(recordPagesOf('crm_account', sources({ bundle: items })).pages).toBe(
      recordPagesOf('crm_account', sources({ bundle: items })).pages,
    );
  });

  it('an object outside the bundle is read by object where that read can be made, and the list is not (objectstack#42692)', () => {
    const outside = { bundle: bundle(['crm_lead'], [LEAD_PAGE]) };
    const pending = sources({ ...outside, readByObject: () => ({ state: 'pending' }) });
    expect(recordPagesOf('crm_account', pending)).toEqual({ pages: [], settled: false });
    const answered = sources({ ...outside, readByObject: () => ({ state: 'ready', value: [ACCOUNT_PAGE] }) });
    expect(recordPagesOf('crm_account', answered)).toEqual({ pages: [ACCOUNT_PAGE], settled: true });
    expect(pending.readList).not.toHaveBeenCalled();
    expect(answered.readList).not.toHaveBeenCalled();
  });

  it('a by-object read that failed, or cannot be made, reads the page list (objectstack#42692)', () => {
    for (const read of [{ state: 'failed' as const }, null]) {
      const s = sources({ readByObject: () => read });
      expect(recordPagesOf('crm_account', s)).toEqual({ pages: [ACCOUNT_LISTED], settled: false });
      expect(s.readList).toHaveBeenCalledTimes(1);
    }
  });

  it('a bundle that holds the object answers before a by-object read is made (objectstack#42692)', () => {
    const readByObject = vi.fn(() => null);
    recordPagesOf('crm_account', sources({ bundle: bundle(['crm_account'], [ACCOUNT_PAGE]), readByObject }));
    recordPagesOf('crm_account', sources({ bundlePending: true, readByObject }));
    expect(readByObject).not.toHaveBeenCalled();
  });
});
