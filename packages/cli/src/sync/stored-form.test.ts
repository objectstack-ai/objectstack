// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D5] What an environment writes its own way comes back in the words of the file. */

import { describe, expect, it } from 'vitest';
import { sameValue } from '@objectstack/metadata-core';
import { inWordsOf, readAs } from './stored-form.js';

const action = {
  name: 'close', label: 'Close', objectName: 'ticket', locations: ['record_page'], operation: 'update',
  params: [{ field: 'status' }, { field: 'note', required: true }],
  visible: "record.status == 'open'",
};
const kept = (change: Record<string, unknown> = {}): Record<string, unknown> => ({ ...readAs('action', action), ...change });

describe('an action as an environment keeps it', () => {
  it('has the defaults filled in, and is said back without them', () => {
    expect(kept()).toMatchObject({ type: 'script', refreshAfter: false, params: [{ field: 'status', required: false }, { field: 'note', required: true }] });
    expect(kept().visible).toMatchObject({ dialect: 'cel' });
    expect(readAs('action', kept())).toEqual(kept());
    expect(inWordsOf('action', kept(), action)).toEqual(action);
  });

  it('says a change, and the rest as the file has it', () => {
    expect(inWordsOf('action', kept({ label: 'Close it', refreshAfter: true }), action)).toEqual({ ...action, label: 'Close it', refreshAfter: true });
    const [status, note] = kept().params as Array<Record<string, unknown>>;
    expect(inWordsOf('action', kept({ params: [status, { ...note, required: false }] }), action))
      .toEqual({ ...action, params: [{ field: 'status' }, { field: 'note', required: false }] });
    const { visible: _gone, ...open } = action;
    expect(inWordsOf('action', readAs('action', open), action)).toEqual(open);
  });

  it('keeps a default that the file writes', () => {
    expect(inWordsOf('action', kept(), { ...action, type: 'script', refreshAfter: false })).toEqual({ ...action, type: 'script', refreshAfter: false });
  });

  it('keeps `requiresFeature` as long as the condition it stands for is there', () => {
    const { visible: _none, ...open } = action;
    const gated = { ...open, requiresFeature: 'organization' };
    const there = readAs('action', gated);
    expect(there).not.toHaveProperty('requiresFeature');
    expect(there.visible).toBeDefined();
    expect(inWordsOf('action', there, gated)).toEqual(gated);
    expect(inWordsOf('action', { ...there, label: 'Shut' }, gated)).toEqual({ ...gated, label: 'Shut' });
    const { visible: _dropped, ...ungated } = there;
    expect(inWordsOf('action', ungated, gated)).toEqual(open);
  });

  it('is the same inside an object, whose other keys stay as they are', () => {
    const object = { name: 'ticket', label: 'Ticket', fields: { bb: { type: 'text', label: 'B' }, aa: { type: 'text', label: 'A' } }, actions: [action] };
    const moved = { ...object, fields: { aa: object.fields.aa, bb: object.fields.bb }, actions: [kept()] };
    const back = inWordsOf('object', moved, object);
    expect(back).toEqual(object);
    expect(Object.keys(back.fields as object)).toEqual(['aa', 'bb']);
  });

  it('is no change either when a list view spells an operator another way', () => {
    const view = (operator: string, value = 'open') => ({ object: 'ticket', list: { type: 'grid', data: { provider: 'object', object: 'ticket' }, columns: [{ field: 'name' }], filter: [{ field: 'status', operator, value }] } });
    expect(inWordsOf('view', view('equals'), view('eq'))).toEqual(view('eq'));
    expect(inWordsOf('view', view('equals', 'done'), view('eq'))).toEqual(view('eq', 'done'));
    expect(inWordsOf('view', view('not_equals'), view('eq'))).toEqual(view('not_equals'));
  });

  it('is a change when the schema refuses the body on one side: both are compared as they stand', () => {
    const same = (stored: Record<string, unknown>): boolean => sameValue(readAs('action', action), readAs('action', stored));
    expect(same(kept())).toBe(true);
    for (const odd of [{ refreshAfter: 'sometimes' }, { notAKey: true }]) {
      expect(readAs('action', kept(odd))).toEqual(kept(odd));
      expect(same(kept(odd))).toBe(false);
    }
  });

  it('comes back whole when no file has it yet', () => {
    expect(inWordsOf('action', kept(), undefined)).toEqual(kept());
  });

  it('leaves out the plugins that the environment lists on an HTML page, unless the file lists them', () => {
    const page = { name: 'week', label: 'Week', type: 'home', kind: 'html', source: '<flex />' };
    const listed = { ...page, requires: ['ui'] };
    expect(readAs('page', listed)).toEqual(readAs('page', page));
    expect(inWordsOf('page', listed, page)).toEqual(page);
    expect(inWordsOf('page', listed, undefined)).toEqual(page);
    expect(inWordsOf('page', { ...listed, label: 'This week' }, page)).toEqual({ ...page, label: 'This week' });
    expect(inWordsOf('page', { ...listed, source: '<list-view />', requires: ['plugin-list'] }, listed)).toEqual({ ...page, source: '<list-view />', requires: ['plugin-list'] });
  });
});
