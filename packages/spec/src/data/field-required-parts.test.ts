// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** `requiredParts`: which declarations the schema takes, and what it says about the rest. */

import { describe, it, expect } from 'vitest';
import { AddressSchema, Field, FieldSchema } from './field.zod';

const ADDRESS = { name: 'ship_to', type: 'address' as const };
const issuesOf = (field: Record<string, unknown>) =>
  (FieldSchema.safeParse(field).error?.issues ?? []).map(({ path, message }) => ({ path: path.join('.'), message }));

describe('requiredParts on an address field', () => {
  it('takes every part the address form has an input for, required or not', () => {
    const requiredParts = ['street', 'city', 'state', 'postalCode', 'country'];
    for (const required of [undefined, true, false]) {
      expect(FieldSchema.parse({ ...ADDRESS, required, requiredParts }).requiredParts).toEqual(requiredParts);
    }
    expect(Field.address({ requiredParts: ['city'] })).toMatchObject({ type: 'address', requiredParts: ['city'] });
    expect(FieldSchema.parse(ADDRESS).requiredParts).toBeUndefined();
  });

  it('answers for every part AddressSchema declares: taken, or refused with the reason', () => {
    const refused = Object.keys(AddressSchema.shape).filter((part) => issuesOf({ ...ADDRESS, requiredParts: [part] }).length > 0);
    expect(refused).toEqual(['countryCode', 'formatted']);
    for (const part of refused) {
      expect(issuesOf({ ...ADDRESS, requiredParts: [part] })).toEqual([
        { path: 'requiredParts.0', message: expect.stringContaining(`\`${part}\` cannot be a required part: the address form has no input for it`) },
      ]);
    }
  });

  it.each([
    ['a name that is no part', ['zip'], 'requiredParts.0', '"zip" is not a part of an address'],
    ['an empty list', [], 'requiredParts', 'lists no part'],
    ['a part listed twice', ['city', 'street', 'city'], 'requiredParts.2', 'lists `city` twice'],
  ])('refuses %s', (_label, requiredParts, path, message) => {
    expect(issuesOf({ ...ADDRESS, requiredParts })).toEqual([{ path, message: expect.stringContaining(message) }]);
  });
});

describe('requiredParts on any other type', () => {
  it.each(['text', 'location', 'json', 'composite'])('is refused on %s', (type) => {
    expect(issuesOf({ name: 'f', type, requiredParts: ['city'] })).toContainEqual({
      path: 'requiredParts', message: expect.stringContaining(`only valid on \`type: 'address'\` (this field is \`${type}\`)`),
    });
  });
});
