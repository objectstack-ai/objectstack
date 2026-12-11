// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The public share-link answer's field shape, read off a security service
 * double whose answers are given per context, and off the object's own
 * declarations where no service answers. The end-to-end pins over the real
 * security plugin live beside each mount
 * (`plugin-security/src/share-link-public-answer-field-security.test.ts`,
 * `runtime/src/domains/share-links-public-answer-field-shape.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import {
  declaredShareLinkFieldShape, readShareLinkFieldShape, shapeSharedRecord, shareLinkOwnerOf,
  SHARE_LINK_HOLDER_CONTEXT, type ShareLinkShapeSecurity,
} from './share-link-field-shape.js';

const SCHEMA = {
  name: 'deal',
  fields: {
    id: { type: 'text' },
    title: { type: 'text' },
    phone: { type: 'text', maskingRule: 'phone' },
    ssn: { type: 'text', requiredPermissions: ['view_ssn'] },
    note: { type: 'text' },
    score: { type: 'formula', expression: 'record.title' },
  },
};
const ALL = ['id', 'title', 'phone', 'ssn', 'note', 'score'];
const ROW = { id: 'd1', title: 'SYNTH', phone: '13812345678', ssn: 'SYNTH-SSN', note: 'SYNTH-NOTE', score: 'SYNTH' };
const OWNER = { userId: 'u1', permissions: ['owner_set'] };

/** A service answering readable/whole fields per context: system, the holder, the owner. */
function service(over: { owner?: string[]; ownerReadsObject?: boolean } = {}): ShareLinkShapeSecurity {
  return {
    getReadableFields: async (_o, ctx) =>
      ctx?.isSystem ? ALL : ctx === SHARE_LINK_HOLDER_CONTEXT ? ['id', 'title', 'phone', 'note', 'score'] : (over.owner ?? ALL),
    getQueryableFields: async () => ['id', 'title', 'note', 'score'],
    canReadObject: async () => over.ownerReadsObject ?? true,
  };
}

describe('the share-link field shape', () => {
  it('from the declarations alone: a rule masks, a capability gate withholds, and a computed field is withheld while any is', () => {
    const shape = declaredShareLinkFieldShape(SCHEMA);
    expect(shape.masked).toEqual({ phone: 'phone' });
    expect([...shape.withheld].sort()).toEqual(['score', 'ssn']);
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE' });
  });

  it('with no security service the declarations\' shape is the answer', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: undefined, owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual(shapeSharedRecord(ROW, declaredShareLinkFieldShape(SCHEMA)));
  });

  it('with a security service, the holder\'s answer decides and a computed field it serves is served', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service(), owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH' });
  });

  it('is capped to the owner\'s readable fields', async () => {
    const shape = await readShareLinkFieldShape({
      object: 'deal', schema: SCHEMA, security: service({ owner: ['id', 'title', 'phone', 'ssn'] }), owner: async () => OWNER,
    });
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678' });
  });

  it('applies no owner cap when the owner cannot be resolved or may not read the object', async () => {
    const capped = service({ owner: ['id'], ownerReadsObject: false });
    const noRead = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: capped, owner: async () => OWNER });
    const noOwner = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service({ owner: ['id'] }), owner: async () => null });
    const holderOnly = { id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH' };
    expect(shapeSharedRecord(ROW, noRead)).toEqual(holderOnly);
    expect(shapeSharedRecord(ROW, noOwner)).toEqual(holderOnly);
  });

  it('withholds a field served masked whose rule it cannot read', async () => {
    const security: ShareLinkShapeSecurity = { ...service(), getQueryableFields: async () => ['id', 'title', 'score'] };
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security, owner: async () => null });
    expect('note' in (shapeSharedRecord(ROW, shape) as object)).toBe(false);
  });

  it('lets a service fault propagate rather than serve a wider shape', async () => {
    const security: ShareLinkShapeSecurity = { getReadableFields: async () => { throw new Error('store down'); } };
    await expect(readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security, owner: async () => null })).rejects.toThrow('store down');
  });

  it('names the link owner and the organization it is resolved in', () => {
    expect(shareLinkOwnerOf({ created_by: 'u1', organization_id: 'o1' })).toEqual({ userId: 'u1', tenantId: 'o1' });
    expect(shareLinkOwnerOf({ created_by: 'u1' })).toEqual({ userId: 'u1' });
    expect(shareLinkOwnerOf({ created_by: null })).toBeNull();
  });
});
