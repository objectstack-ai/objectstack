// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { deriveViewContainerObject } from './view-container-object';
import { expandViewContainer } from './view-container-expansion';

const reads = (object: string) => ({
  type: 'grid',
  columns: ['name'],
  data: { provider: 'object', object },
});

describe('deriveViewContainerObject — the one object every `listViews` entry reads', () => {
  it('binds a container no other key binds, and its views are served as OBJECT.KEY', () => {
    const container = { listViews: { waiting_on_me: reads('sys_approval_request'), mine: reads('sys_approval_request') } };
    const object = deriveViewContainerObject(container);
    expect(object).toBe('sys_approval_request');
    expect(expandViewContainer(object!, container).map((view) => view.name)).toEqual([
      'sys_approval_request.waiting_on_me',
      'sys_approval_request.mine',
    ]);
  });

  it.each([
    ['two entries read different objects', { listViews: { a: reads('lead'), b: reads('deal') } }],
    ['one entry has no `data`', { listViews: { a: reads('lead'), b: { type: 'grid', columns: ['name'] } } }],
    ['one entry reads static rows', { listViews: { a: reads('lead'), b: { ...reads('lead'), data: { provider: 'value', items: [] } } } }],
    ['one entry names an empty object', { listViews: { a: reads('') } }],
    ['`listViews` is empty', { listViews: {} }],
    ['there is no `listViews`', { list: { type: 'grid', columns: ['name'] } }],
  ])('guesses nothing when %s', (_case, container) => {
    expect(deriveViewContainerObject(container)).toBeUndefined();
  });

  it.each([
    ['its own `object`', { object: 'deal' }],
    ['`list.data.object`', { list: reads('deal') }],
    ['`form.data.object`', { form: { data: { provider: 'object', object: 'deal' } } }],
    ['its `name`', { name: 'deal' }],
  ])('is asked last: a container bound by %s binds as it did', (_case, bound) => {
    expect(deriveViewContainerObject({ ...bound, listViews: { a: reads('lead') } })).toBe('deal');
  });
});
