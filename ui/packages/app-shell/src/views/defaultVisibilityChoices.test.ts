// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { CUSTOM_SHARING_MODELS } from '@objectstack/spec/data';
import { describe, expect, it } from 'vitest';

import {
  VISIBILITY_AUDIENCES,
  audiencesFor,
  mayEditBeside,
  visibilityPairOf,
  visibilityValueOf,
} from './defaultVisibilityChoices.js';

describe('a default visibility as two questions', () => {
  it('there is one stored value for each pair in which nobody edits what they cannot see', () => {
    const pairs = VISIBILITY_AUDIENCES.flatMap((see) =>
      VISIBILITY_AUDIENCES.filter((edit) => mayEditBeside(edit, see)).map((edit) => ({ see, edit })));
    const values = pairs.map(visibilityValueOf);
    expect([...values].sort()).toEqual([...CUSTOM_SHARING_MODELS].sort());
    expect(values.map(visibilityPairOf)).toEqual(pairs);
  });

  it('who can edit comes down to who can see, and never up', () => {
    expect(visibilityValueOf({ see: 'owner', edit: 'everyone' })).toBe('private');
    expect(visibilityValueOf({ see: 'company', edit: 'everyone' })).toBe('company_read_write');
    expect(visibilityValueOf({ see: 'everyone', edit: 'owner' })).toBe('public_read');
  });

  it('a value that answers neither question has no pair', () => {
    for (const value of [undefined, '', 'controlled_by_parent', 'read_write']) expect(visibilityPairOf(value)).toBeUndefined();
  });

  it('"own company" is offered where records name one, or where the value in force already says it', () => {
    const fields = { name: { type: 'text' } };
    expect(audiencesFor({ name: 'crm_deal', fields })).toEqual(['owner', 'company', 'everyone']);
    const org = { name: 'crm_rate', ownership: 'org', fields };
    expect(audiencesFor(org, 'private')).toEqual(['owner', 'everyone']);
    expect(audiencesFor(org, 'private', 'public_read_company_write')).toEqual(['owner', 'company', 'everyone']);
  });
});
