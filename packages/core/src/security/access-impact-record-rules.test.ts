// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168] Where the answer says `*`, for every object, and where it names
 * the object (objectstack#43018): an object with a rule of its own, or a
 * default row scope of its own, never disappears into `*`, whichever way the
 * change goes. `access-impact.test.ts` holds the rest of the row-level half.
 */

import { describe, expect, it } from 'vitest';
import { compareRecordRules } from './access-impact-record-rules.js';

const rule = (object: string, using: string) => ({ object, operation: 'select', using });
const EVERY = { name: 'every', rowLevelSecurity: [rule('*', 'owner == current_user.id')] };
const EVERY_TOO = { name: 'every_too', rowLevelSecurity: [rule('*', "team == 'a'")] };
const TASK_RULE = { name: 'task_rule', rowLevelSecurity: [rule('app_task', "team == 'a'")] };

const SCOPED = ['app_visit', 'sys_session', 'sys_two_factor'];
const OBJECTS = ['app_note', 'app_task', ...SCOPED];
const schemaOf = (object: string) => ({
  name: object, ...(SCOPED.includes(object) ? { defaultRowScope: { operation: 'all', using: 'user_id == current_user.id' } } : {}),
});

const said = (before: Record<string, unknown>[], after: Record<string, unknown>[]) => {
  const answer = compareRecordRules({
    before, after, positions: [], objects: OBJECTS, schemaOf, readsBefore: () => true, readsAfter: () => true,
  });
  return Object.fromEntries(Object.entries(answer).map(([kind, changes]) => [
    kind, changes.map((change: { object: string; permissionSets: string[] }) => `${change.object} ${change.permissionSets.join()}`),
  ]));
};
const own = (set: string) => SCOPED.map((object) => `${object} ${set}`);

describe('compareRecordRules: a rule written for every object, and an object with a rule of its own', () => {
  it('names every object whose default row scope the rule replaces, and every one whose scope comes back', () => {
    expect(said([], [EVERY])).toEqual({ limited: ['* every'], lifted: [], reduced: own('every'), widened: own('every') });
    expect(said([EVERY], [])).toEqual({ limited: [], lifted: ['* every'], reduced: own('every'), widened: own('every') });
  });

  it('names an object that keeps a rule of its own beside it', () => {
    expect(said([TASK_RULE], [TASK_RULE, EVERY])).toEqual({
      limited: ['* every'], lifted: [], reduced: own('every'), widened: ['app_task every', ...own('every')],
    });
    // The one object of the app where fewer records may show is said, not only "every object".
    expect(said([TASK_RULE, EVERY], [TASK_RULE])).toEqual({
      limited: [], lifted: ['* every'], reduced: ['app_task every', ...own('every')], widened: own('every'),
    });
  });

  it('says every object where nothing else limits any of them', () => {
    expect(said([EVERY], [EVERY, EVERY_TOO])).toEqual({ limited: [], lifted: [], reduced: [], widened: ['* every_too'] });
    expect(said([EVERY, EVERY_TOO], [EVERY])).toEqual({ limited: [], lifted: [], reduced: ['* every_too'], widened: [] });
    expect(said([EVERY], [EVERY_TOO])).toEqual({ limited: [], lifted: [], reduced: ['* every'], widened: ['* every_too'] });
  });
});
