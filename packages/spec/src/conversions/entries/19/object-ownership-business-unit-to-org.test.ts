// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `object-ownership-business-unit-to-org` (ADR-0117 D1): what the fixture pair
 * does not reach. ⛔ The conditions it holds: an object that
 * `isPrivateObjectWithoutReadableOwner` answers yes for, or that declares an
 * `owner_id` field of its own, is never rewritten, and the rewrite changes that answer for no object.
 */

import { describe, expect, it } from 'vitest';

import { isPrivateObjectWithoutReadableOwner } from '../../../data/private-object-owner.js';
import { ALL_CONVERSIONS } from '../../registry.js';
import { applyConversionsToStoredItem } from '../../stored.js';
import type { ConversionApplication, ConversionTodoDetail } from '../../types.js';

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'object-ownership-business-unit-to-org')!;

function run(objects: unknown[]) {
  const notices: ConversionApplication[] = [];
  const todos: ConversionTodoDetail[] = [];
  const stack = { objects };
  const out = conversion().apply(stack, (n) => notices.push(n), { reportTodo: (t) => todos.push(t) });
  return { stack, out: out as { objects: Array<Record<string, unknown>> }, notices, todos };
}

const unitOwned = (extra: Record<string, unknown> = {}) => ({ name: 'crm_asset', ownership: 'business_unit', fields: {}, ...extra });
const OWNER_ID = { type: 'lookup', reference: 'sys_user' };

describe('object-ownership-business-unit-to-org', () => {
  it.each([
    ['public_read', unitOwned({ sharingModel: 'public_read' })],
    ['public_read_write', unitOwned({ sharingModel: 'public_read_write' })],
    ['controlled_by_parent', unitOwned({ sharingModel: 'controlled_by_parent' })],
    ['public_read_company_write', unitOwned({ sharingModel: 'public_read_company_write' })],
    ['public_read, with other fields of its own', unitOwned({ sharingModel: 'public_read', fields: { keeper: OWNER_ID } })],
    ['a platform object that declares no model', unitOwned({ name: 'sys_asset' })],
  ])('rewrites %s, and nothing else of it', (_label, object) => {
    const { out, notices, todos } = run([object]);
    expect(out.objects).toEqual([{ ...object, ownership: 'org' }]);
    expect(notices).toEqual([{ from: 'business_unit', to: 'org', path: 'objects[0].ownership' }]);
    expect(todos).toEqual([]);
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(false);
    expect(isPrivateObjectWithoutReadableOwner(out.objects[0])).toBe(false);
  });

  it.each([
    ['declared private', unitOwned({ sharingModel: 'private' })],
    // Rewritten to 'org', this one would leave the rule: its own field answers for the owner.
    ['private, with an owner_id field of its own', unitOwned({ sharingModel: 'private', fields: { owner_id: OWNER_ID } })],
    ['no model declared', unitOwned()],
    ['a model that is not a known one', unitOwned({ sharingModel: 'full' })],
    ['private with the record\'s company beside the owner', unitOwned({ sharingModel: 'company_read' })],
    ['a platform object declared private', unitOwned({ name: 'sys_asset', sharingModel: 'private' })],
  ])('leaves %s as stored, and asks its author', (_label, object) => {
    const { stack, out, notices, todos } = run([object]);
    expect(out).toBe(stack);
    expect(notices).toEqual([]);
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({ path: 'objects[0].ownership', from: 'business_unit' });
    expect(isPrivateObjectWithoutReadableOwner(out.objects[0])).toBe(true);
  });

  it.each([
    ['public_read', unitOwned({ sharingModel: 'public_read', fields: { owner_id: OWNER_ID } })],
    ['controlled_by_parent', unitOwned({ sharingModel: 'controlled_by_parent', fields: { owner_id: OWNER_ID } })],
    ['public_read, its fields as a list', unitOwned({ sharingModel: 'public_read', fields: [{ name: 'owner_id', ...OWNER_ID }] })],
  ])('leaves an object that declares its own owner_id as stored, and asks its author: %s', (_label, object) => {
    const { stack, out, notices, todos } = run([object]);
    expect(out).toBe(stack);
    expect(notices).toEqual([]);
    expect(todos).toEqual([
      expect.objectContaining({ path: 'objects[0].ownership', from: 'business_unit', reason: expect.stringContaining('declares an `owner_id`') }),
    ]);
  });

  it('a second pass changes nothing', () => {
    const once = run([unitOwned({ sharingModel: 'public_read' }), unitOwned({ sharingModel: 'private' })]).out;
    const twice = run(once.objects);
    expect(twice.out.objects).toEqual(once.objects);
    expect(twice.notices).toEqual([]);
  });

  it('a stored row takes the same two routes', () => {
    expect(applyConversionsToStoredItem('object', unitOwned({ sharingModel: 'public_read' }))).toMatchObject({ ownership: 'org' });
    expect(applyConversionsToStoredItem('object', unitOwned({ sharingModel: 'private' }))).toMatchObject({ ownership: 'business_unit' });
  });
});
