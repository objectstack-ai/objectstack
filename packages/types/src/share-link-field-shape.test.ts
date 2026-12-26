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
  declaredShareLinkFieldShape, readShareLinkFieldShape, shapeSharedRecord, shareLinkNoFieldShape, shareLinkOwnerOf,
  type ShareLinkShapeSecurity,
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
function service(over: { owner?: string[] | null; ownerReadsObject?: boolean } = {}): ShareLinkShapeSecurity {
  return {
    getReadableFields: async (_o, ctx) =>
      ctx?.isSystem ? ALL : !ctx?.userId ? ['id', 'title', 'phone', 'note', 'score'] : over.owner === null ? undefined : (over.owner ?? ALL),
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

  it('an owner reads the object by a grant or serves no field: a read admitted for particular records is not one', async () => {
    const reads = (granted: boolean): ShareLinkShapeSecurity => ({
      ...service(),
      canReadObject: async (_object, _context, question) => granted || question?.byGrant !== true,
    });
    // The shared record as one under review, and as a detail of one.
    for (const schema of [SCHEMA, { ...SCHEMA, name: 'deal_line', sharingModel: 'controlled_by_parent' }]) {
      const shapeFor = (granted: boolean) =>
        readShareLinkFieldShape({ object: schema.name, schema, security: reads(granted), owner: async () => OWNER });
      expect(shapeSharedRecord(ROW, await shapeFor(false)), schema.name).toEqual({});
      expect(shapeSharedRecord(ROW, await shapeFor(true)), `${schema.name}, by a grant`).toMatchObject({ title: 'SYNTH' });
    }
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

  it('serves no field when the owner is found but may not read the object', async () => {
    const noRead = service({ owner: ['id'], ownerReadsObject: false });
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: noRead, owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
    expect(shapeSharedRecord({ ...ROW, undeclared: 'SYNTH-EXTRA' }, shape)).toEqual({});
  });

  it('serves no field when the owner is found but the service answers no readable fields for them', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service({ owner: null }), owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
  });

  it('serves no field when the owner is no longer a member of the link\'s organization', async () => {
    const read = (owner: Record<string, unknown>) =>
      readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service(), organization: 'o1', owner: async () => owner });
    expect(shapeSharedRecord(ROW, await read({ ...OWNER, tenantId: 'o1' }))).toEqual({
      id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH',
    });
    expect(shapeSharedRecord(ROW, await read(OWNER))).toEqual({});
    expect(shapeSharedRecord(ROW, await read({ ...OWNER, tenantId: 'o2' }))).toEqual({});
  });

  it('applies no owner cap when the owner cannot be found', async () => {
    const noOwner = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service({ owner: ['id'], ownerReadsObject: false }), owner: async () => null });
    expect(shapeSharedRecord(ROW, noOwner)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH' });
  });

  it('the no-field shape serves no field of a record, row by row', () => {
    const shape = shareLinkNoFieldShape();
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
    expect(shapeSharedRecord([ROW, ROW], shape)).toEqual([{}, {}]);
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
