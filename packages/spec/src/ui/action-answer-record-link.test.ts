// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// objectstack#46181 — a value an action shows from its answer can open a
// record: `recordLink: { object, recordId }` on a column of a `format: 'table'`
// field, and on a field outside a table. One row builder serves
// `resultDialog.fields` and `preflight.fields`, so the pins run at both.
//
// Refusals are asserted on the issue envelope (code + path) and on what the
// message tells the author to write, never the full prose.

import { describe, it, expect } from 'vitest';
import { ActionSchema } from './action.zod';

const resultDialogAction = (resultDialog: Record<string, unknown>) => ({
  name: 'create_bills',
  label: 'Create bills',
  type: 'api',
  target: '/api/v1/x/create-bills',
  resultDialog,
});

const preflightAction = (fields: unknown[]) => ({
  name: 'create_bills',
  label: 'Create bills',
  type: 'api',
  target: '/api/v1/x/create-bills',
  params: [{ name: 'supplier_id', type: 'text', required: true }],
  preflight: { read: { url: '/api/v1/x/bill-plan?supplier=${param.supplier_id}' }, path: 'data', fields },
});

/** The two surfaces built from the one row, each with the issue-path prefix of its `fields`. */
const SURFACES = [
  ['resultDialog.fields', (fields: unknown[]) => resultDialogAction({ fields })],
  ['preflight.fields', (fields: unknown[]) => preflightAction(fields)],
] as const;

type Issue = { path: PropertyKey[]; code: string; message: string };
const issuesOf = (value: unknown): Issue[] => {
  const r = ActionSchema.safeParse(value);
  return r.success ? [] : (r.error.issues as Issue[]);
};
/** The one issue of a refused value, as `[path, code, message]`; a second issue fails the pin. */
const onlyIssue = (value: unknown): { path: string; code: string; message: string } => {
  const issues = issuesOf(value);
  expect(issues.map((i) => i.path.join('.')), JSON.stringify(issues)).toHaveLength(1);
  return { path: issues[0].path.join('.'), code: issues[0].code, message: issues[0].message };
};

const recordLink = { object: 'erp_purchase_bill', recordId: 'id' };
const tableOf = (column: Record<string, unknown>) => ({
  path: 'bills',
  format: 'table',
  columns: [{ path: 'number', label: 'Bill', ...column }],
});

describe('`recordLink` — where it is accepted', () => {
  it.each(SURFACES)('%s: a table column takes it, and the row is kept as written', (prefix, build) => {
    const row = tableOf({ recordLink });
    const r = ActionSchema.safeParse(build([row]));
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    const parsed = r.success ? r.data : undefined;
    expect(prefix.startsWith('resultDialog') ? parsed?.resultDialog?.fields : parsed?.preflight?.fields).toEqual([row]);
  });

  it.each(SURFACES)('%s: a `text` and a `datetime` cell or field carry it, and the id path may be nested', (_prefix, build) => {
    const nested = { object: 'erp_purchase_bill', recordId: 'bill.id' };
    for (const format of ['text', 'datetime']) {
      expect(issuesOf(build([tableOf({ format, recordLink: nested })]))).toEqual([]);
      expect(issuesOf(build([{ path: 'number', format, recordLink: nested }]))).toEqual([]);
    }
  });

  it.each(['text', 'datetime'])('a result dialog field without a format takes the dialog\'s `%s` and carries it', (format) => {
    expect(issuesOf(resultDialogAction({ format, fields: [{ path: 'number', recordLink }] }))).toEqual([]);
  });

  it('a column draws `text` without a format, whatever the dialog\'s default is', () => {
    expect(issuesOf(resultDialogAction({ format: 'secret', fields: [tableOf({ recordLink })] }))).toEqual([]);
  });
});

describe('`recordLink` — a format that draws no line of text is refused', () => {
  describe.each(SURFACES)('%s', (prefix, build) => {
    it.each(['secret', 'qrcode', 'code-list', 'json'])('beside `%s`, on a cell and on a field: write `text`', (format) => {
      for (const [row, path] of [
        [tableOf({ format, recordLink }), `${prefix}.0.columns.0.recordLink`],
        [{ path: 'number', format, recordLink }, `${prefix}.0.recordLink`],
      ] as const) {
        const issue = onlyIssue(build([row]));
        expect(issue).toMatchObject({ path, code: 'custom' });
        expect(issue.message).toContain(`\`${format}\``);
        expect(issue.message).toContain("Write `format: 'text'`");
      }
    });

    it('on the `table` field itself: put it on the column', () => {
      const issue = onlyIssue(build([{ ...tableOf({}), recordLink }]));
      expect(issue).toMatchObject({ path: `${prefix}.0.recordLink`, code: 'custom' });
      expect(issue.message).toContain('columns: [{ path, recordLink: { object, recordId } }]');
    });

    it('on a field with no format anywhere, which draws as `json`', () => {
      const issue = onlyIssue(build([{ path: 'number', recordLink }]));
      expect(issue).toMatchObject({ path: `${prefix}.0.recordLink`, code: 'custom' });
      expect(issue.message).toContain('`json`');
      expect(issue.message).toContain("Write `format: 'text'`");
    });
  });

  it('on a result dialog field that takes a default that cannot carry it, named in the message', () => {
    const issue = onlyIssue(resultDialogAction({
      format: 'secret',
      fields: [{ path: 'token' }, { path: 'number', recordLink }],
    }));
    expect(issue).toMatchObject({ path: 'resultDialog.fields.1.recordLink', code: 'custom' });
    expect(issue.message).toContain('`secret`');
  });
});

describe('`recordLink` — its own shape', () => {
  describe.each(SURFACES)('%s', (prefix, build) => {
    const at = `${prefix}.0.columns.0.recordLink`;

    it.each([
      ['object', { recordId: 'id' }, "`object: 'crm_invoice'`"],
      ['recordId', { object: 'erp_purchase_bill' }, "`recordId: 'id'`"],
    ])('needs `%s`, and the message shows what to write', (member, link, example) => {
      const issue = onlyIssue(build([tableOf({ recordLink: link })]));
      expect(issue.path).toBe(`${at}.${member}`);
      expect(issue.message).toContain(example);
    });

    it.each(['', '${row.id}', '{id}', '$.id', 'bills[0].id', 'id.', '/id'])('`recordId: %j` is not a dotted path', (recordId) => {
      const issue = onlyIssue(build([tableOf({ recordLink: { ...recordLink, recordId } })]));
      expect(issue.path).toBe(`${at}.recordId`);
      expect(issue.message).toContain('dotted path');
    });

    it.each(['', '${row.object}', 'Purchase Bill', 'erp.purchase_bill'])('`object: %j` is not an object name', (object) => {
      const issue = onlyIssue(build([tableOf({ recordLink: { ...recordLink, object } })]));
      expect(issue.path).toBe(`${at}.object`);
      expect(issue.message).toContain('snake_case');
    });

    it.each([
      ['reference', 'object'], ['objectName', 'object'], ['targetObject', 'object'],
      ['id', 'recordId'], ['idPath', 'recordId'], ['recordIdPath', 'recordId'],
    ])('`%s` is answered with `%s`', (alias, canonical) => {
      const link: Record<string, unknown> = { ...recordLink, [alias]: 'x' };
      delete link[canonical];
      const issue = issuesOf(build([tableOf({ recordLink: link })])).find((i) => i.code === 'unrecognized_keys');
      expect(issue?.path.join('.')).toBe(at);
      expect(issue?.message).toContain(`\`${canonical}\``);
    });

    it.each(['link', 'href', 'openRecord', 'reference'])('a row that writes `%s` is told `recordLink`', (alias) => {
      for (const [row, path] of [
        [tableOf({ [alias]: recordLink }), `${prefix}.0.columns.0`],
        [{ path: 'number', format: 'text', [alias]: recordLink }, `${prefix}.0`],
      ] as const) {
        const issue = onlyIssue(build([row]));
        expect(issue).toMatchObject({ path, code: 'unrecognized_keys' });
        expect(issue.message).toContain('`recordLink`');
      }
    });
  });
});
