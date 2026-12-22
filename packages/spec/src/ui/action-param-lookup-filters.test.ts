// `ActionParamSchema.lookupFilters` (maintainer ruling 7722908200,
// 「D 服务端给出「不能转给谁」」): an action param narrows its own record picker
// with the key, entry shape and rules of `FieldSchema.lookupFilters`, and a
// `{ $record }` value there reads the row the action's dialog was opened on,
// so a path may name `<block>.<leaf>` of an `attachedOnRead` block.
//
// These pins hold the widening: a reference param declaring the key parses
// and keeps it (field-backed and inline); the entry rules are the field's own
// (one entry schema, so each malformed entry gets the verdict the field gives
// it); a param that draws no picker is refused with the key; and the two
// platform actions that ride the key parse.
import { describe, it, expect } from 'vitest';
import { ActionParamSchema } from './action.zod';
import { FieldSchema } from '../data/field.zod';

const REFUSED_TARGET = [{ field: 'id', operator: 'notIn', value: { $record: 'viewer.reassign_refused_user_ids' } }];

describe('ActionParamSchema.lookupFilters — a param narrows its own picker', () => {
  it('accepts the key on a field-backed param and keeps every entry', () => {
    const r = ActionParamSchema.safeParse({ field: 'submitter_id', name: 'to', lookupFilters: REFUSED_TARGET });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    if (!r.success) return;
    expect(r.data.lookupFilters).toEqual(REFUSED_TARGET);
  });

  it('accepts the key on an inline reference param of each reference type', () => {
    for (const type of ['lookup', 'master_detail', 'user', 'tree'] as const) {
      const r = ActionParamSchema.safeParse({
        name: 'p', type, ...(type === 'lookup' || type === 'master_detail' ? { reference: 'sys_user' } : {}),
        lookupFilters: [{ field: 'id', operator: 'ne', value: { $record: 'id' } }],
      });
      expect(r.success, `${type}: ${JSON.stringify((r as { error?: unknown }).error)}`).toBe(true);
    }
  });

  it('is a declared key, not an unrecognized one', () => {
    const r = ActionParamSchema.safeParse({ name: 'p', type: 'text', lookupFilters: [] });
    const issues = r.success ? [] : r.error.issues;
    expect(issues.filter((i) => i.code === 'unrecognized_keys')).toEqual([]);
  });

  it('refuses the key on a param that draws no picker, at lookupFilters', () => {
    for (const param of [
      { name: 'comment', type: 'textarea', lookupFilters: REFUSED_TARGET },
      { name: 'note', lookupFilters: REFUSED_TARGET },
      { field: 'title', type: 'text', lookupFilters: REFUSED_TARGET },
    ]) {
      const r = ActionParamSchema.safeParse(param);
      expect(r.success, JSON.stringify(param)).toBe(false);
      if (r.success) continue;
      expect(r.error.issues.map((i) => i.path.join('.'))).toContain('lookupFilters');
    }
  });

  describe('the entry rules are the field\'s own', () => {
    const entries: unknown[] = [
      { field: 'id', operator: 'ne', value: { $record: 'id' } },
      { field: 'id', operator: 'ne', value: { $record: 'viewer.reassign_refused_user_id' } },
      { field: 'id', operator: 'notIn', value: { $record: 'viewer.reassign_refused_user_ids' } },
      { field: 'id', operator: 'in', value: { $record: 'viewer.reassign_refused_user_ids' } },
      { field: 'id', operator: 'in', value: [{ $record: 'id' }] },
      { field: 'id', operator: 'contains', value: { $record: 'id' } },
      { field: 'id', operator: 'ne', value: { $record: 'a.b.c' } },
      { field: 'id', operator: 'ne', value: { $record: 'id', addDays: 1 } },
      { field: 'id', operator: 'in', value: ['a'], orEmpty: true },
      { field: 'id', op: 'ne', value: 'x' },
    ];
    for (const entry of entries) {
      it(`gives ${JSON.stringify(entry)} the verdict the field key gives it`, () => {
        const onParam = ActionParamSchema.safeParse({ field: 'owner', lookupFilters: [entry] });
        const onField = FieldSchema.safeParse({ name: 'owner', type: 'user', lookupFilters: [entry] });
        expect(onParam.success).toBe(onField.success);
      });
    }
  });
});
