// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#46242 — what this browser remembers of the areas of each app. */

import { beforeEach, describe, expect, it } from 'vitest';
import { pageAddress, pageToRemember, readAreaMemory, recordOfPage, rememberArea } from '../areaPages';

const ada = { userId: 'ada', orgId: 'north' };
beforeEach(() => localStorage.clear());

describe('area memory', () => {
  it('keeps a page for each area, and the area last used, by person, organization and app', () => {
    rememberArea(ada, 'erp', 'sales', '/order');
    rememberArea(ada, 'erp', 'stock', '/item');
    rememberArea(ada, 'crm', 'leads', '/lead');
    expect(readAreaMemory(ada, 'erp')).toEqual({ last: 'stock', pages: { sales: '/order', stock: '/item' } });
    expect(readAreaMemory(ada, 'crm').last).toBe('leads');
    expect(readAreaMemory({ ...ada, userId: 'bo' }, 'erp')).toEqual({});
    expect(readAreaMemory({ ...ada, orgId: 'south' }, 'erp')).toEqual({});
  });

  it('keeps the page an area had when the area is used without one', () => {
    rememberArea(ada, 'erp', 'sales', '/order');
    rememberArea(ada, 'erp', 'stock', '/item');
    rememberArea(ada, 'erp', 'sales', null);
    expect(readAreaMemory(ada, 'erp')).toEqual({ last: 'sales', pages: { sales: '/order', stock: '/item' } });
  });

  it('reads no page of the docs, and keeps the others', () => {
    rememberArea(ada, 'erp', 'sales', '/docs/guide/start?q=1');
    rememberArea(ada, 'erp', 'stock', '/docs');
    rememberArea(ada, 'erp', 'making', '/docs_archive');
    expect(readAreaMemory(ada, 'erp')).toEqual({ last: 'making', pages: { making: '/docs_archive' } });
  });

  it.each(['not json', '[]', '{"erp":3}', '{"erp":{"last":1,"pages":{"a":2}}}'])('reads %s as nothing', (stored) => {
    rememberArea(ada, 'erp', 'sales', '/order');
    const key = localStorage.key(0)!;
    localStorage.setItem(key, stored);
    expect(readAreaMemory(ada, 'erp').last).toBeUndefined();
    expect(readAreaMemory(ada, 'erp').pages ?? {}).toEqual({});
  });
});

describe('the page remembered', () => {
  const at = (pathname: string, search = '') => pageToRemember({ pathname, search }, '/apps/erp');
  it('is relative to the app, keeps its own filters and drops what lay over it', () => {
    expect(at('/apps/erp/order/data', '?filter%5Bstage%5D=open&recordId=7&preview=draft')).toBe('/order/data?filter%5Bstage%5D=open');
    expect(pageAddress({ pathname: '/apps/erp/order', search: '?recordId=7' })).toBe('/apps/erp/order');
  });
  it('is none for the app root, another app, and a form that creates or edits', () => {
    expect(at('/apps/erp')).toBeNull();
    expect(at('/apps/erp2/order')).toBeNull();
    expect(at('/apps/erp/order/new')).toBeNull();
    expect(at('/apps/erp/order/record/7/edit')).toBeNull();
  });
  it('names its record when it is a record page', () => {
    expect(recordOfPage('/order/record/a%2Fb?tab=x')).toEqual({ object: 'order', id: 'a/b' });
    expect(recordOfPage('/order/view/record')).toBeNull();
  });
});
