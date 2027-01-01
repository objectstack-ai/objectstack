// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48061 — `relationship/inline-edit-needs-bulk` and a placed child
 * list that is read-only for everybody, always.
 *
 * Measured through the real `MasterDetailForm`: under a parent whose
 * `uiReadonlyWhen` is `true`, Edit sends nothing, New still sends parent and
 * lines in one batch, and a field with a `uiReadonlyWhen` of its own still
 * sends the object it belongs to. So the rule is silent only where New is
 * closed too and no such field exists.
 */

import { describe, expect, it } from 'vitest';
import { P } from '@objectstack/spec';
import { lintInlineEditBulk, RELATIONSHIP_INLINE_EDIT_NEEDS_BULK } from './data-model-rules.js';
import { runAuthoringRules } from './authoring-rules.js';

const NO_BULK = { apiMethods: ['get', 'list', 'create', 'update', 'delete'] };
const READ_ONLY_API = { apiMethods: ['get', 'list'] };
const LOCKED = { uiReadonlyWhen: P`true` };
const NO_NEW = { userActions: { create: false } };

const report = (extra: object = {}, field: object = {}) => ({
  name: 'report',
  fields: { name: { type: 'text', ...field } },
  fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'expense' }],
  ...extra,
});
const expense = (field: object = {}, extra: object = { enable: NO_BULK }) => ({
  name: 'expense',
  fields: { report: { type: 'lookup', reference: 'report' }, amount: { type: 'number', ...field } },
  ...extra,
});
const at = (objects: object[], stack: object = {}) =>
  lintInlineEditBulk(objects, { stack: { objects, ...stack } }).map((i) => i.path);

const ON_PARENT = 'objects[0].enable.apiMethods';
const ON_CHILD = 'objects[1].enable.apiMethods';

describe('a placed list that never saves needs no bulk (#48061)', () => {
  it.each([
    ['a CEL envelope', P`true`],
    ['a string', ' true '],
  ])('is silent: the lock is the literal true (%s) and New is closed', (_label, uiReadonlyWhen) => {
    expect(at([report({ uiReadonlyWhen, ...NO_NEW }), expense()])).toEqual([]);
  });

  it('is silent about the parent too', () => {
    expect(at([report({ ...LOCKED, ...NO_NEW, enable: NO_BULK }), expense()])).toEqual([]);
  });

  it.each([
    ['the object form, enabled: false', { userActions: { create: { enabled: false } } }],
    ['a managedBy bucket that closes it', { managedBy: 'engine-owned' }],
  ])('reads New as closed by %s', (_label, closed) => {
    expect(at([report({ ...LOCKED, ...closed }), expense()])).toEqual([]);
  });

  it('is silent when a field is locked for good by its own declaration', () => {
    for (const own of [{ uiReadonly: true }, { readonly: true }, { uiReadonlyWhen: 'true' }]) {
      expect(at([report({ ...LOCKED, ...NO_NEW }), expense(own)])).toEqual([]);
    }
  });

  it('is silent when uiReadonly: true holds a field whose own uiReadonlyWhen would open it', () => {
    expect(at([report({ ...LOCKED, ...NO_NEW }), expense({ uiReadonly: true, uiReadonlyWhen: 'false' })])).toEqual([]);
  });

  it('reads New as closed when the parent API grants no create', () => {
    expect(at([report({ ...LOCKED, enable: READ_ONLY_API }), expense()])).toEqual([]);
  });

  it('is silent about a child whose API grants no create: New offers no line', () => {
    expect(at([report(LOCKED), expense({}, { enable: READ_ONLY_API })])).toEqual([]);
  });

  it('is silent through the registry, which os lint, os validate and os build run', () => {
    const run = (parent: object) => {
      const stack = { objects: [parent, expense()] };
      return runAuthoringRules('validate', { normalized: stack, parsed: stack })
        .filter((f) => f.rule === RELATIONSHIP_INLINE_EDIT_NEEDS_BULK);
    };
    expect(run(report({ ...LOCKED, ...NO_NEW }))).toEqual([]);
    expect(run(report(NO_NEW))).toHaveLength(1);
  });
});

describe('every other list still warns (#48061)', () => {
  it.each([
    ['no lock', {}],
    ['a lock that holds only sometimes', { uiReadonlyWhen: P`record.status != 'draft'` }],
    ['a constant that is not the literal', { uiReadonlyWhen: P`1 == 1` }],
    ['a lock that never holds', { uiReadonlyWhen: 'false' }],
  ])('%s, New closed', (_label, lock) => {
    expect(at([report({ ...lock, ...NO_NEW }), expense()])).toEqual([ON_CHILD]);
  });

  it.each([
    ['not declared', {}],
    ['open only for some records', { userActions: { create: { visibleWhen: 'false' } } }],
  ])('New is %s: warns, and says that New still saves the lines', (_label, userActions) => {
    const [issue, ...rest] = lintInlineEditBulk([report({ ...LOCKED, ...userActions }), expense()]);
    expect(rest).toEqual([]);
    expect(issue?.severity).toBe('warning');
    expect(issue?.path).toBe(ON_CHILD);
    expect(issue?.message).toContain('never on New');
    expect(issue?.fix).toContain("add 'bulk' to expense.enable.apiMethods");
    expect(issue?.fix).toContain('userActions: { create: false } on report');
  });

  it('the child API grants create: says that New saves the lines, for parent and child', () => {
    const issues = lintInlineEditBulk([report({ ...LOCKED, enable: NO_BULK }), expense()]);
    expect(issues.map((i) => i.path).sort()).toEqual([ON_PARENT, ON_CHILD]);
    for (const issue of issues) {
      expect(issue.message).toMatch(
        /but never on New, which still saves report together with the expense rows entered there$/,
      );
    }
  });

  it('the child API grants no create: warns on the parent only, and claims no lines on New', () => {
    const issues = lintInlineEditBulk([
      report({ ...LOCKED, enable: NO_BULK }),
      expense({}, { enable: READ_ONLY_API }),
    ]);
    expect(issues.map((i) => i.path)).toEqual([ON_PARENT]);
    expect(issues[0]?.message).toMatch(/but never on New, which still saves report through that batch$/);
    expect(issues[0]?.fix).toContain('userActions: { create: false } on report');
  });

  it('does not offer to close New where that would not end the save', () => {
    const [issue] = lintInlineEditBulk([report(LOCKED), expense({ uiReadonlyWhen: 'false' })]);
    expect(issue?.fix).toBe("add 'bulk' to expense.enable.apiMethods");
  });

  it('a child field with a lock of its own that can open: warns on the child only', () => {
    const objects = [report({ ...LOCKED, ...NO_NEW, enable: NO_BULK }), expense({ uiReadonlyWhen: 'false' })];
    expect(at(objects)).toEqual([ON_CHILD]);
  });

  it('a parent field with a lock of its own that can open: warns on the parent only', () => {
    const objects = [report({ ...LOCKED, ...NO_NEW, enable: NO_BULK }, { uiReadonlyWhen: 'false' }), expense()];
    expect(at(objects)).toEqual([ON_PARENT]);
  });

  it('counts a field an extension adds to the child', () => {
    const objects = [report({ ...LOCKED, ...NO_NEW }), expense()];
    const objectExtensions = [{ extend: 'expense', fields: { note: { type: 'text', uiReadonlyWhen: 'false' } } }];
    expect(at(objects, { objectExtensions })).toEqual([ON_CHILD]);
  });

  it('counts a field an extension adds to the parent', () => {
    const objects = [report({ ...LOCKED, ...NO_NEW, enable: NO_BULK }), expense()];
    const objectExtensions = [{ extend: 'report', fields: { note: { type: 'text', uiReadonlyWhen: 'false' } } }];
    expect(at(objects, { objectExtensions })).toEqual([ON_PARENT]);
  });
});
