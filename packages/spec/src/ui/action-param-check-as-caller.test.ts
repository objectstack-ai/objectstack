// `ActionParamSchema.checkAsCaller` (#40212, ruling 7879706667): the door
// reads a reference param's record ids in the caller's own scope by default;
// `false` is the author's exemption. The key applies only to a reference
// param, field-backed or inline, and is refused on any other.
import { describe, it, expect } from 'vitest';
import { ActionParamSchema } from './action.zod';

describe('ActionParamSchema.checkAsCaller', () => {
  it('is absent by default: parsing adds nothing, so absent reads as on', () => {
    const r = ActionParamSchema.safeParse({ name: 'campaign', type: 'lookup', reference: 'crm_campaign' });
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect('checkAsCaller' in r.data).toBe(false);
  });

  it('accepts both values on an inline reference param of each reference type', () => {
    for (const type of ['lookup', 'master_detail', 'user', 'tree'] as const) {
      for (const checkAsCaller of [true, false]) {
        const r = ActionParamSchema.safeParse({
          name: 'p', type, ...(type === 'lookup' || type === 'master_detail' ? { reference: 'sys_user' } : {}),
          checkAsCaller,
        });
        expect(r.success, `${type}/${checkAsCaller}: ${JSON.stringify((r as { error?: unknown }).error)}`).toBe(true);
        if (r.success) expect(r.data.checkAsCaller).toBe(checkAsCaller);
      }
    }
  });

  it('accepts the key on a field-backed param, whose type the field decides', () => {
    const r = ActionParamSchema.safeParse({ field: 'user_id', checkAsCaller: false });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
  });

  it('refuses the key on a param that carries no record id, naming the key', () => {
    for (const param of [{ name: 'p', type: 'text' }, { name: 'p' }, { field: 'note', type: 'textarea' }]) {
      const r = ActionParamSchema.safeParse({ ...param, checkAsCaller: false });
      expect(r.success, JSON.stringify(param)).toBe(false);
      if (r.success) continue;
      expect(r.error.issues.map((i) => i.path.join('.'))).toContain('checkAsCaller');
    }
  });

  it('refuses a value that is not a boolean', () => {
    expect(ActionParamSchema.safeParse({ name: 'p', type: 'lookup', reference: 'x', checkAsCaller: 'no' }).success).toBe(false);
  });
});

describe('InlineActionSchema params[].checkAsCaller (#40212 L2 S3)', () => {
  it('is refused: an inline action\'s own params never reach the door that reads it', async () => {
    const { InlineActionSchema } = await import('./action.zod');
    const base = { type: 'script', name: 'enroll', params: [{ name: 'campaign', type: 'lookup', reference: 'crm_campaign' }] };
    expect(InlineActionSchema.safeParse(base).success).toBe(true);
    const r = InlineActionSchema.safeParse({ ...base, params: [{ ...base.params[0], checkAsCaller: false }] });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path.join('.'))).toContain('params.0.checkAsCaller');
  });
});
