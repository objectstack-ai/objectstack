// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#48183] `sharing.controlledByParent.withinRecordCompany`: what the parse
// keeps, what it refuses and where, and the one reader of the key.

import { describe, expect, it } from 'vitest';
import { controlledByParentWithinRecordCompany, ObjectSchema } from './index';

const PATH = 'sharing.controlledByParent.withinRecordCompany';
const KEY = { sharing: { controlledByParent: { withinRecordCompany: true } } };
const detail = (extra: Record<string, unknown> = {}) => ({
  name: 'dwc_quote', label: 'Quote', sharingModel: 'controlled_by_parent',
  fields: { customer: { type: 'master_detail', label: 'Customer', reference: 'dwc_customer', required: true } },
  ...extra,
});
const issuesOf = (object: Record<string, unknown>) => {
  const parsed = ObjectSchema.safeParse(object);
  return parsed.success ? [] : parsed.error.issues.map(({ code, path, message }) => ({ code, path: path.join('.'), message }));
};

describe('sharing.controlledByParent.withinRecordCompany', () => {
  it('is kept on a detail, beside each of its siblings', () => {
    for (const more of [{}, { ownerMayEdit: true }, { writeRequiresMasterRead: true }]) {
      const parsed = ObjectSchema.parse(detail({ sharing: { controlledByParent: { withinRecordCompany: true, ...more } } }));
      expect(controlledByParentWithinRecordCompany(parsed)).toBe(true);
    }
  });

  it.each(['private', 'public_read', 'public_read_write', undefined])('is refused at the key under sharingModel %s', (sharingModel) => {
    const issues = issuesOf(detail({ ...KEY, sharingModel }));
    expect(issues.map(({ path }) => path)).toEqual([PATH]);
    expect(issues[0]!.message).toContain('`dwc_quote`');
    expect(issues[0]!.message).toContain("sharingModel: 'controlled_by_parent'");
  });

  it.each(['none', 'org'])('is refused at the key where the records name no company: ownership %s', (ownership) => {
    const issues = issuesOf(detail({ ...KEY, ownership }));
    expect(issues.map(({ path }) => path)).toEqual([PATH]);
    expect(issues[0]!.message).toContain("ownership: 'user'");
  });

  it('`false` declares nothing and is refused nowhere', () => {
    const off = { sharing: { controlledByParent: { withinRecordCompany: false } } };
    for (const object of [detail(off), detail({ ...off, ownership: 'none' }), detail({ ...off, sharingModel: 'private' })]) {
      expect(issuesOf(object)).toEqual([]);
      expect(controlledByParentWithinRecordCompany(object)).toBe(false);
    }
  });

  it('written one level too high, it is refused with its place', () => {
    const [issue] = issuesOf(detail({ sharing: { withinRecordCompany: true } }));
    expect(issue).toMatchObject({ code: 'unrecognized_keys', path: 'sharing' });
    expect(issue!.message).toContain('sharing.controlledByParent');
  });

  it('only the boolean declares it', () => {
    expect(issuesOf(detail({ sharing: { controlledByParent: { withinRecordCompany: 'true' } } })).some(({ path }) => path === PATH)).toBe(true);
    for (const shape of [null, undefined, 42, {}, { sharing: null }, { sharing: { controlledByParent: { withinRecordCompany: 1 } } }]) {
      expect(controlledByParentWithinRecordCompany(shape)).toBe(false);
    }
  });
});
